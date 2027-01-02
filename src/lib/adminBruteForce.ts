import { redisClient, isConnected } from "./redis";

export const ADMIN_MAX_FAILED_ATTEMPTS = 5;
export const ADMIN_LOCKOUT_SECONDS = 30 * 60; // 30 minutes (1800s)

interface MemoryCounter {
  value: number;
  expiresAt: number;
}

const MAX_MEM_KEYS = 500;
const memoryStore = new Map<string, MemoryCounter>();

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeIp(ip: string): string {
  return (ip || "unknown").trim();
}

function keyFailIp(ip: string): string {
  return `admin:fail:ip:${normalizeIp(ip)}`;
}

function keyFailEmail(email: string): string {
  return `admin:fail:email:${normalizeEmail(email)}`;
}

function keyLockIp(ip: string): string {
  return `admin:lock:ip:${normalizeIp(ip)}`;
}

function keyLockEmail(email: string): string {
  return `admin:lock:email:${normalizeEmail(email)}`;
}

function memGet(key: string): MemoryCounter | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  return entry;
}

function memSet(key: string, value: number, ttlSeconds: number): void {
  if (!memoryStore.has(key) && memoryStore.size >= MAX_MEM_KEYS) {
    const oldestKey = memoryStore.keys().next().value;
    if (oldestKey !== undefined) {
      memoryStore.delete(oldestKey);
    }
  }
  memoryStore.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

function memIncr(key: string, ttlSeconds: number): number {
  const existing = memGet(key);
  const nextVal = existing ? existing.value + 1 : 1;
  memSet(key, nextVal, ttlSeconds);
  return nextVal;
}

function memTtl(key: string): number {
  const entry = memGet(key);
  if (!entry) return 0;
  return Math.max(1, Math.ceil((entry.expiresAt - Date.now()) / 1000));
}

function memDel(...keys: string[]): void {
  for (const k of keys) {
    memoryStore.delete(k);
  }
}

async function getLockTtl(lockKey: string): Promise<number> {
  if (redisClient && isConnected) {
    try {
      const ttl = await redisClient.ttl(lockKey);
      if (ttl > 0) return ttl;
    } catch {
      // Fall back to memory
    }
  }
  return memTtl(lockKey);
}

async function incrementFailKey(failKey: string, lockKey: string): Promise<number> {
  let count = 0;

  if (redisClient && isConnected) {
    try {
      count = await redisClient.incr(failKey);
      await redisClient.expire(failKey, ADMIN_LOCKOUT_SECONDS);
      if (count >= ADMIN_MAX_FAILED_ATTEMPTS) {
        await redisClient.set(lockKey, "1", "EX", ADMIN_LOCKOUT_SECONDS);
      }
      // Keep memory mirror aligned in case Redis drops mid-window
      memSet(failKey, count, ADMIN_LOCKOUT_SECONDS);
      if (count >= ADMIN_MAX_FAILED_ATTEMPTS) {
        memSet(lockKey, 1, ADMIN_LOCKOUT_SECONDS);
      }
      return count;
    } catch {
      // Fall through to memory fallback
    }
  }

  count = memIncr(failKey, ADMIN_LOCKOUT_SECONDS);
  if (count >= ADMIN_MAX_FAILED_ATTEMPTS) {
    memSet(lockKey, 1, ADMIN_LOCKOUT_SECONDS);
  }
  return count;
}

export async function checkAdminLockout(
  ip: string,
  email?: string
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const lockKeys = [keyLockIp(ip)];
  if (email && email.trim()) {
    lockKeys.push(keyLockEmail(email));
  }

  let maxTtl = 0;
  for (const lockKey of lockKeys) {
    const ttl = await getLockTtl(lockKey);
    if (ttl > maxTtl) maxTtl = ttl;
  }

  return {
    locked: maxTtl > 0,
    retryAfterSeconds: maxTtl,
  };
}

export async function recordAdminLoginFailure(
  ip: string,
  email?: string
): Promise<{ ipAttempts: number; emailAttempts: number; locked: boolean }> {
  const ipAttempts = await incrementFailKey(keyFailIp(ip), keyLockIp(ip));
  let emailAttempts = 0;

  if (email && email.trim()) {
    emailAttempts = await incrementFailKey(keyFailEmail(email), keyLockEmail(email));
  }

  return {
    ipAttempts,
    emailAttempts,
    locked:
      ipAttempts >= ADMIN_MAX_FAILED_ATTEMPTS ||
      emailAttempts >= ADMIN_MAX_FAILED_ATTEMPTS,
  };
}

export async function clearAdminLoginFailures(ip: string, email?: string): Promise<void> {
  const keys = [keyFailIp(ip), keyLockIp(ip)];
  if (email && email.trim()) {
    keys.push(keyFailEmail(email), keyLockEmail(email));
  }

  memDel(...keys);

  if (redisClient && isConnected) {
    try {
      await redisClient.del(...keys);
    } catch {
      // ignore transient Redis cleanup errors
    }
  }
}

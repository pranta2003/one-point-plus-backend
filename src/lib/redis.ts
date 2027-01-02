import Redis from "ioredis";

const KEY_PREFIX = "opp:";
const redisUrl = process.env.REDIS_URL;

let redisClient: Redis | null = null;
let isConnected = false;

interface MemoryEntry {
  value: any;
  expiresAt: number;
}

const MAX_MEMORY_ENTRIES = 200;
const memoryCache = new Map<string, MemoryEntry>();

function memoryGet(key: string): any | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value;
}

function memorySet(key: string, value: any, ttlSeconds: number): void {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey !== undefined) {
      memoryCache.delete(firstKey);
    }
  }
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

function memoryDelPattern(pattern: string): void {
  const regex = new RegExp(
    "^" +
      pattern
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*") +
      "$"
  );
  for (const key of memoryCache.keys()) {
    if (regex.test(key)) {
      memoryCache.delete(key);
    }
  }
}

if (redisUrl) {
  try {
    redisClient = new Redis(redisUrl, {
      keyPrefix: KEY_PREFIX,
      maxRetriesPerRequest: 1,
      connectTimeout: 2500,
      commandTimeout: 1200,
      enableOfflineQueue: false,
      retryStrategy(times) {
        if (times > 3) {
          return null;
        }
        return Math.min(times * 150, 1500);
      },
    });

    redisClient.on("ready", () => {
      isConnected = true;
      console.log("Connected to Redis successfully");
    });

    redisClient.on("close", () => {
      isConnected = false;
    });

    redisClient.on("end", () => {
      isConnected = false;
    });

    redisClient.on("error", (err) => {
      isConnected = false;
      console.warn("Redis connection error (falling back to memory mode):", err.message);
    });
  } catch (err: any) {
    console.warn("Failed to initialize Redis client:", err?.message);
  }
}

export { redisClient, isConnected };

export async function getCacheWithMeta(
  key: string
): Promise<{ value: any | null; hit: boolean; source: "redis" | "memory" | "miss" }> {
  if (redisClient && isConnected) {
    try {
      const data = await redisClient.get(key);
      if (data) {
        return { value: JSON.parse(data), hit: true, source: "redis" };
      }
    } catch {
      // Fall through to memory cache on transient Redis error/timeout
    }
  }

  const mem = memoryGet(key);
  if (mem !== null) {
    return { value: mem, hit: true, source: "memory" };
  }

  return { value: null, hit: false, source: "miss" };
}

export async function getCache(key: string): Promise<any | null> {
  const res = await getCacheWithMeta(key);
  return res.value;
}

export async function setCache(key: string, value: any, ttlSeconds = 60): Promise<void> {
  memorySet(key, value, ttlSeconds);
  if (!redisClient || !isConnected) return;
  try {
    await redisClient.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    // ignore cache write errors
  }
}

export async function delCache(key: string): Promise<void> {
  memoryCache.delete(key);
  if (!redisClient || !isConnected) return;
  try {
    await redisClient.del(key);
  } catch {
    // ignore
  }
}

export async function clearCachePattern(pattern: string): Promise<void> {
  memoryDelPattern(pattern);
  if (!redisClient || !isConnected) return;
  try {
    const keys = await redisClient.keys(pattern);
    if (keys.length > 0) {
      // ioredis returns full keys with keyPrefix, but del() prepends keyPrefix again.
      const unprefixed = keys.map((k) =>
        k.startsWith(KEY_PREFIX) ? k.slice(KEY_PREFIX.length) : k
      );
      await redisClient.del(...unprefixed);
    }
  } catch {
    // ignore
  }
}

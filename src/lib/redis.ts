import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL;

let redisClient: Redis | null = null;
let isConnected = false;

if (redisUrl) {
  try {
    redisClient = new Redis(redisUrl, {
      keyPrefix: "opp:",
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
      retryStrategy(times) {
        if (times > 3) {
          return null;
        }
        return Math.min(times * 100, 2000);
      },
    });

    redisClient.on("connect", () => {
      isConnected = true;
      console.log("Connected to Redis successfully");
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

export async function getCache(key: string): Promise<any | null> {
  if (!redisClient || !isConnected) return null;
  try {
    const data = await redisClient.get(key);
    if (!data) return null;
    return JSON.parse(data);
  } catch (err) {
    return null;
  }
}

export async function setCache(key: string, value: any, ttlSeconds = 60): Promise<void> {
  if (!redisClient || !isConnected) return;
  try {
    await redisClient.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch (err) {
    // ignore cache write errors
  }
}

export async function delCache(key: string): Promise<void> {
  if (!redisClient || !isConnected) return;
  try {
    await redisClient.del(key);
  } catch (err) {
    // ignore
  }
}

export async function clearCachePattern(pattern: string): Promise<void> {
  if (!redisClient || !isConnected) return;
  try {
    const keys = await redisClient.keys(pattern);
    if (keys.length > 0) {
      await redisClient.del(...keys);
    }
  } catch (err) {
    // ignore
  }
}

import rateLimit from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { redisClient, isConnected } from "../lib/redis";
import { Request, Response, NextFunction } from "express";

function createStore(prefix: string) {
  if (redisClient && isConnected) {
    return new RedisStore({
      // @ts-expect-error - ioredis type compatibility with rate-limit-redis
      sendCommand: (...args: string[]) => redisClient.call(...args),
      prefix: `rl:${prefix}:`,
    });
  }
  return undefined; // defaults to MemoryStore
}

export const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore("general"),
  message: { error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many requests, please try again later." } },
});

export const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore("write"),
  message: { error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many write requests, please try again later." } },
});

export const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore("admin"),
  message: { error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many admin requests, please try again later." } },
});

// Soft IP rate-limit for customer email/password auth (forgiving so typos never lock out real buyers)
export const customerAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore("customer-auth"),
  message: {
    code: "RATE_LIMIT_EXCEEDED",
    error: "Too many login attempts. Please wait a few minutes or continue with Google.",
  },
});

// Bad bot filter
const badBots = ["sqlmap", "nikto", "masscan", "zgrab", "dirbuster", "gobuster", "wpscan"];
export function badBotFilter(req: Request, res: Response, next: NextFunction) {
  const ua = (req.headers["user-agent"] || "").toLowerCase();
  if (badBots.some((bot) => ua.includes(bot))) {
    return res.status(403).json({ error: { code: "FORBIDDEN", message: "Access denied." } });
  }
  next();
}

// Request sanitizer against SQLi / XSS injection patterns
const sqlIQueryPatterns = /(\b(select|union|insert|update|delete|drop|alter|exec|execute|truncate|cast|declare)\b.*(\bfrom|into|table|database|where|set|values\b))|(['\"][;\s]*(or|and)\s+['\"0-9])/i;

function sanitizeValue(val: any): boolean {
  if (typeof val === "string") {
    if (sqlIQueryPatterns.test(val)) {
      return true;
    }
  } else if (val && typeof val === "object") {
    for (const k of Object.keys(val)) {
      if (sanitizeValue(val[k])) return true;
    }
  }
  return false;
}

export function requestSanitizer(req: Request, res: Response, next: NextFunction) {
  if (req.query && sanitizeValue(req.query)) {
    return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Potential SQL injection or malicious pattern detected in query." } });
  }
  if (req.body && sanitizeValue(req.body)) {
    return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Potential SQL injection or malicious pattern detected in body." } });
  }
  next();
}

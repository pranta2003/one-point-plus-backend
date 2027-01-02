import crypto from "crypto";
import jwt from "jsonwebtoken";
import { Request, Response, NextFunction } from "express";
import { AdminRole, Prisma } from "@prisma/client";
import { prisma } from "../db";

export interface AdminPrincipal {
  id: string | null;
  username: string;
  display_name: string;
  role: AdminRole;
}

export interface AdminAuthenticatedRequest extends Request {
  admin?: AdminPrincipal;
}

export function getAdminJwtSecret(): string {
  if (process.env.ADMIN_JWT_SECRET && process.env.ADMIN_JWT_SECRET.trim().length > 0) {
    return process.env.ADMIN_JWT_SECRET.trim();
  }
  const baseSecret = process.env.JWT_SECRET || "fallback-jwt-secret-key-opp";
  return crypto.createHash("sha256").update(`${baseSecret}:opp-admin-v1`).digest("hex");
}

export function signAdminToken(admin: {
  id: string;
  username: string;
  role: AdminRole;
}): string {
  return jwt.sign(
    {
      scope: "opp_admin",
      sub: admin.id,
      username: admin.username,
      role: admin.role,
    },
    getAdminJwtSecret(),
    { expiresIn: "12h" }
  );
}

export function signAdminMfaToken(admin: {
  id: string;
  username: string;
}): string {
  return jwt.sign(
    {
      scope: "admin_mfa",
      sub: admin.id,
      username: admin.username,
    },
    getAdminJwtSecret(),
    { expiresIn: "5m" }
  );
}

export function verifyAdminMfaToken(
  token: string
): { sub: string; username: string } | null {
  try {
    const decoded = jwt.verify(token, getAdminJwtSecret()) as any;
    if (!decoded || decoded.scope !== "admin_mfa" || !decoded.sub) {
      return null;
    }
    return {
      sub: String(decoded.sub),
      username: String(decoded.username || ""),
    };
  } catch {
    return null;
  }
}

export function getClientIp(req: Request): string {
  // With app.set("trust proxy", 1), req.ip safely extracts the real client IP
  // from the trusted reverse proxy hop rather than trusting spoofable leftmost X-Forwarded-For values.
  if (req.ip && req.ip.trim()) {
    return req.ip.trim();
  }
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    const parts = forwarded.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return req.socket?.remoteAddress || "unknown";
}

export async function logAdminAudit(params: {
  admin_user_id?: string | null;
  admin_username: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  summary: string;
  before_json?: Prisma.InputJsonValue | null;
  after_json?: Prisma.InputJsonValue | null;
  ip_address?: string | null;
}) {
  try {
    await prisma.adminAuditLog.create({
      data: {
        admin_user_id: params.admin_user_id ?? null,
        admin_username: params.admin_username,
        action: params.action,
        entity_type: params.entity_type,
        entity_id: params.entity_id ?? null,
        summary: params.summary,
        before_json: params.before_json ?? Prisma.JsonNull,
        after_json: params.after_json ?? Prisma.JsonNull,
        ip_address: params.ip_address ?? null,
      },
    });
  } catch (err) {
    console.error("Failed to write AdminAuditLog:", err);
  }
}

export async function requireAdmin(
  req: AdminAuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  try {
    // Optional legacy x-admin-key ONLY when explicitly enabled
    if (process.env.ALLOW_LEGACY_ADMIN_KEY === "true") {
      const adminKeyHeader = req.headers["x-admin-key"];
      const expectedKey = process.env.ADMIN_API_KEY;
      if (
        expectedKey &&
        typeof adminKeyHeader === "string" &&
        adminKeyHeader.length > 0 &&
        adminKeyHeader === expectedKey
      ) {
        req.admin = {
          id: null,
          username: "legacy-admin-key",
          display_name: "Legacy Admin Key",
          role: "OWNER",
        };
        return next();
      }
    }

    const authHeader = req.headers["authorization"];
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Admin authentication required",
        },
      });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({
        error: {
          code: "UNAUTHORIZED",
          message: "Admin token missing",
        },
      });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, getAdminJwtSecret());
    } catch {
      // Distinguish valid customer JWT (403 Forbidden) from invalid/expired tokens (401 Unauthorized)
      const customerSecret = process.env.JWT_SECRET || "fallback-jwt-secret-key-opp";
      try {
        const customerDecoded = jwt.verify(token, customerSecret) as any;
        if (customerDecoded && (customerDecoded.id || customerDecoded.userId)) {
          return res.status(403).json({
            error: {
              code: "FORBIDDEN",
              message: "Admin privileges required",
            },
          });
        }
      } catch {
        // Not a valid customer token either -> fall through to 401
      }
      return res.status(401).json({
        error: {
          code: "INVALID_ADMIN_TOKEN",
          message: "Invalid or expired admin token",
        },
      });
    }

    if (!decoded || decoded.scope === "admin_mfa") {
      return res.status(403).json({
        error: {
          code: "MFA_REQUIRED",
          message: "Two-factor authentication verification required",
        },
      });
    }

    if (decoded.scope !== "opp_admin" || !decoded.sub) {
      return res.status(403).json({
        error: {
          code: "INVALID_ADMIN_SCOPE",
          message: "Admin privileges required",
        },
      });
    }

    const adminUser = await prisma.adminUser.findUnique({
      where: { id: String(decoded.sub) },
      select: {
        id: true,
        username: true,
        display_name: true,
        role: true,
        is_active: true,
      },
    });

    if (!adminUser || !adminUser.is_active) {
      return res.status(401).json({
        error: {
          code: "ADMIN_DISABLED",
          message: "Admin account is inactive or not found",
        },
      });
    }

    if (adminUser.role !== "OWNER" && adminUser.role !== "MANAGER") {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "Admin operational role required",
        },
      });
    }

    req.admin = {
      id: adminUser.id,
      username: adminUser.username,
      display_name: adminUser.display_name,
      role: adminUser.role,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireOwner(
  req: AdminAuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.admin) {
    return res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "Admin authentication required",
      },
    });
  }

  if (req.admin.role !== "OWNER") {
    return res.status(403).json({
      error: {
        code: "OWNER_REQUIRED",
        message: "Owner permission required",
      },
    });
  }

  return next();
}

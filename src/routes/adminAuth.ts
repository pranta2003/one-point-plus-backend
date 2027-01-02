import { Router } from "express";
import bcryptjs from "bcryptjs";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../db";
import {
  requireAdmin,
  AdminAuthenticatedRequest,
  signAdminToken,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";

const router = Router();

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many login attempts. Please try again in 15 minutes.",
    },
  },
});

const loginSchema = z
  .object({
    username: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    password: z.string().min(1, "Password is required"),
  })
  .refine((data) => Boolean(data.username?.trim() || data.email?.trim()), {
    message: "Username or email is required",
    path: ["username"],
  });

const changePasswordSchema = z.object({
  current_password: z.string().min(1, "Current password is required"),
  new_password: z.string().min(12, "New password must be at least 12 characters"),
});

router.post(
  ["/admin/auth/login", "/admin/login"],
  adminLoginLimiter,
  async (req, res, next) => {
  try {
    const payload = loginSchema.parse(req.body);
    const username = (payload.username || payload.email || "").trim();
    const ip = getClientIp(req);

    const admin = await prisma.adminUser.findUnique({
      where: { username },
    });

    if (!admin) {
      await logAdminAudit({
        admin_username: username,
        action: "ADMIN_LOGIN_FAILED",
        entity_type: "AdminUser",
        summary: `Failed login attempt for unknown username "${username}"`,
        ip_address: ip,
      });
      return res.status(401).json({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid username or password",
        },
      });
    }

    if (!admin.is_active) {
      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_LOGIN_FAILED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Blocked login attempt for inactive admin "${admin.username}"`,
        ip_address: ip,
      });
      return res.status(403).json({
        error: {
          code: "ACCOUNT_DISABLED",
          message: "This admin account has been disabled",
        },
      });
    }

    const now = new Date();
    if (admin.locked_until && admin.locked_until > now) {
      const minutesLeft = Math.ceil((admin.locked_until.getTime() - now.getTime()) / 60000);
      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_LOGIN_FAILED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Login blocked due to active lockout (${minutesLeft}m remaining)`,
        ip_address: ip,
      });
      return res.status(429).json({
        error: {
          code: "ACCOUNT_LOCKED",
          message: `Account locked due to too many failed attempts. Try again in ${minutesLeft} minute(s).`,
        },
      });
    }

    const passwordValid = await bcryptjs.compare(payload.password, admin.password_hash);
    if (!passwordValid) {
      const nextFailures = (admin.failed_attempts || 0) + 1;
      const shouldLock = nextFailures >= 5;
      const lockedUntil = shouldLock ? new Date(Date.now() + 15 * 60 * 1000) : null;

      await prisma.adminUser.update({
        where: { id: admin.id },
        data: {
          failed_attempts: nextFailures,
          locked_until: lockedUntil,
        },
      });

      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_LOGIN_FAILED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: shouldLock
          ? `Failed password attempt #${nextFailures}; account locked for 15 minutes`
          : `Failed password attempt #${nextFailures}`,
        ip_address: ip,
      });

      return res.status(401).json({
        error: {
          code: "INVALID_CREDENTIALS",
          message: shouldLock
            ? "Too many failed attempts. Account locked for 15 minutes."
            : "Invalid username or password",
        },
      });
    }

    const updatedAdmin = await prisma.adminUser.update({
      where: { id: admin.id },
      data: {
        failed_attempts: 0,
        locked_until: null,
        last_login_at: now,
        last_login_ip: ip,
      },
      select: {
        id: true,
        username: true,
        display_name: true,
        role: true,
        last_login_at: true,
      },
    });

    const token = signAdminToken({
      id: updatedAdmin.id,
      username: updatedAdmin.username,
      role: updatedAdmin.role,
    });

    await logAdminAudit({
      admin_user_id: updatedAdmin.id,
      admin_username: updatedAdmin.username,
      action: "ADMIN_LOGIN",
      entity_type: "AdminUser",
      entity_id: updatedAdmin.id,
      summary: `Admin "${updatedAdmin.username}" signed in`,
      ip_address: ip,
    });

    return res.json({
      token,
      admin: updatedAdmin,
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/admin/auth/me", requireAdmin, async (req: AdminAuthenticatedRequest, res, next) => {
  try {
    if (!req.admin?.id) {
      return res.json({
        admin: {
          id: null,
          username: req.admin?.username || "legacy-admin-key",
          display_name: req.admin?.display_name || "Legacy Admin Key",
          role: req.admin?.role || "OWNER",
          last_login_at: null,
        },
      });
    }

    const admin = await prisma.adminUser.findUnique({
      where: { id: req.admin.id },
      select: {
        id: true,
        username: true,
        display_name: true,
        role: true,
        is_active: true,
        last_login_at: true,
        last_login_ip: true,
        created_at: true,
      },
    });

    if (!admin) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Admin user not found" },
      });
    }

    return res.json({ admin });
  } catch (err) {
    return next(err);
  }
});

router.post(
  "/admin/auth/change-password",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      if (!req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "PASSWORD_CHANGE_UNSUPPORTED",
            message: "Password change requires a database admin user session",
          },
        });
      }

      const payload = changePasswordSchema.parse(req.body);
      const admin = await prisma.adminUser.findUnique({
        where: { id: req.admin.id },
      });

      if (!admin) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Admin user not found" },
        });
      }

      const validCurrent = await bcryptjs.compare(
        payload.current_password,
        admin.password_hash
      );
      if (!validCurrent) {
        return res.status(400).json({
          error: {
            code: "INVALID_CURRENT_PASSWORD",
            message: "Current password is incorrect",
          },
        });
      }

      const newHash = await bcryptjs.hash(payload.new_password, 12);
      await prisma.adminUser.update({
        where: { id: admin.id },
        data: { password_hash: newHash },
      });

      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_PASSWORD_CHANGED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Admin "${admin.username}" changed password`,
        ip_address: getClientIp(req),
      });

      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  }
);

router.post("/admin/auth/logout", requireAdmin, async (req: AdminAuthenticatedRequest, res, next) => {
  try {
    await logAdminAudit({
      admin_user_id: req.admin?.id ?? null,
      admin_username: req.admin?.username || "unknown",
      action: "ADMIN_LOGOUT",
      entity_type: "AdminUser",
      entity_id: req.admin?.id ?? null,
      summary: `Admin "${req.admin?.username || "unknown"}" signed out`,
      ip_address: getClientIp(req),
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;

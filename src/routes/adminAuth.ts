import { Router } from "express";
import axios from "axios";
import bcryptjs from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db";
import {
  requireAdmin,
  AdminAuthenticatedRequest,
  signAdminToken,
  signAdminMfaToken,
  verifyAdminMfaToken,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";
import {
  ADMIN_LOCKOUT_SECONDS,
  checkAdminLockout,
  recordAdminLoginFailure,
  clearAdminLoginFailures,
} from "../lib/adminBruteForce";
import {
  generateTotpSetup,
  verifyTotpCode,
  generateBackupCodes,
  hashBackupCode,
  consumeBackupCode,
} from "../lib/adminTotp";

const router = Router();

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const LOCKOUT_ERROR_MESSAGE = "Too many failed attempts. Locked for 30 minutes.";

function isTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY && process.env.TURNSTILE_SECRET_KEY.trim().length > 0);
}

async function verifyTurnstileToken(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  try {
    const params = new URLSearchParams();
    params.append("secret", secret);
    params.append("response", token);
    if (ip && ip !== "unknown") {
      params.append("remoteip", ip);
    }
    const response = await axios.post(TURNSTILE_VERIFY_URL, params.toString(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      timeout: 5000,
    });
    return Boolean(response.data?.success);
  } catch (err) {
    console.error("Turnstile verification request failed:", err instanceof Error ? err.message : err);
    return false;
  }
}

const loginSchema = z
  .object({
    username: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    password: z.string().min(1, "Password is required"),
    turnstileToken: z.string().optional(),
    turnstile_token: z.string().optional(),
  })
  .refine((data) => Boolean(data.username?.trim() || data.email?.trim()), {
    message: "Username or email is required",
    path: ["username"],
  });

const verify2faSchema = z.object({
  mfaToken: z.string().min(1, "MFA token is required"),
  code: z.string().min(6, "Verification code is required").max(20),
});

const enable2faSchema = z.object({
  code: z.string().min(6, "6-digit authenticator code is required").max(12),
});

const disable2faSchema = z.object({
  password: z.string().min(1, "Current password is required"),
  code: z.string().min(6, "6-digit authenticator code is required").max(20),
});

const changePasswordSchema = z
  .object({
    current_password: z.string().min(1).optional(),
    currentPassword: z.string().min(1).optional(),
    new_password: z.string().min(12, "New password must be at least 12 characters").optional(),
    newPassword: z.string().min(12, "New password must be at least 12 characters").optional(),
  })
  .refine((d) => Boolean(d.current_password || d.currentPassword), {
    message: "Current password is required",
    path: ["current_password"],
  })
  .refine((d) => Boolean(d.new_password || d.newPassword), {
    message: "New password must be at least 12 characters",
    path: ["new_password"],
  });

// Layer 3 public non-sensitive security configuration status
router.get("/admin/auth/security-config", (_req, res) => {
  return res.json({
    turnstileEnabled: isTurnstileConfigured(),
  });
});

// Layer 2 + 3 + 4 hardened admin login
router.post(["/admin/auth/login", "/admin/login"], async (req, res, next) => {
  try {
    const payload = loginSchema.parse(req.body);
    const identifier = (payload.username || payload.email || "").trim();
    const normalizedIdentifier = identifier.toLowerCase();
    const ip = getClientIp(req);

    // Layer 2: Redis-backed brute-force lockout (IP + email)
    const lockState = await checkAdminLockout(ip, normalizedIdentifier);
    if (lockState.locked) {
      res.setHeader("Retry-After", String(lockState.retryAfterSeconds));
      return res.status(429).json({
        error: LOCKOUT_ERROR_MESSAGE,
        retryAfterSeconds: lockState.retryAfterSeconds,
      });
    }

    // Layer 3: Cloudflare Turnstile server-side verification when configured
    if (isTurnstileConfigured()) {
      const token = (payload.turnstileToken || payload.turnstile_token || "").trim();
      if (!token) {
        return res.status(403).json({
          error: {
            code: "TURNSTILE_REQUIRED",
            message: "Security verification is required",
          },
        });
      }
      const turnstileValid = await verifyTurnstileToken(token, ip);
      if (!turnstileValid) {
        return res.status(403).json({
          error: {
            code: "TURNSTILE_FAILED",
            message: "Security verification failed. Please try again.",
          },
        });
      }
    }

    const admin = await prisma.adminUser.findFirst({
      where: {
        username: {
          equals: identifier,
          mode: "insensitive",
        },
      },
    });

    if (!admin) {
      await recordAdminLoginFailure(ip, normalizedIdentifier);
      await logAdminAudit({
        admin_username: normalizedIdentifier,
        action: "ADMIN_LOGIN_FAILED",
        entity_type: "AdminUser",
        summary: `Failed login attempt for unknown admin "${normalizedIdentifier}"`,
        ip_address: ip,
      });
      return res.status(401).json({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password",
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
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((admin.locked_until.getTime() - now.getTime()) / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_LOGIN_FAILED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Login blocked due to active DB lockout (${retryAfterSeconds}s remaining)`,
        ip_address: ip,
      });
      return res.status(429).json({
        error: LOCKOUT_ERROR_MESSAGE,
        retryAfterSeconds,
      });
    }

    const passwordValid = await bcryptjs.compare(payload.password, admin.password_hash);
    if (!passwordValid) {
      const failure = await recordAdminLoginFailure(ip, admin.username);
      const nextFailures = (admin.failed_attempts || 0) + 1;
      const shouldLock = failure.locked || nextFailures >= 5;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + ADMIN_LOCKOUT_SECONDS * 1000)
        : null;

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
          ? `Failed password attempt #${nextFailures}; locked for 30 minutes`
          : `Failed password attempt #${nextFailures}`,
        ip_address: ip,
      });

      return res.status(401).json({
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password",
        },
      });
    }

    // Layer 4: If TOTP 2FA is enabled, issue a short-lived 5-minute mfaToken instead of full JWT
    if (admin.two_factor_enabled && admin.two_factor_secret) {
      const mfaToken = signAdminMfaToken({
        id: admin.id,
        username: admin.username,
      });

      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_LOGIN_MFA_CHALLENGE",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Password verified for "${admin.username}"; awaiting TOTP 2FA`,
        ip_address: ip,
      });

      return res.json({
        requiresTwoFactor: true,
        mfaToken,
      });
    }

    // Password valid and 2FA not yet enabled -> clear lockout and issue full Admin JWT
    await clearAdminLoginFailures(ip, admin.username);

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
        two_factor_enabled: true,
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
      requiresTwoFactor: false,
      admin: updatedAdmin,
    });
  } catch (err) {
    return next(err);
  }
});

// Layer 4 Step 2: Verify 6-digit TOTP or single-use backup code
router.post("/admin/auth/verify-2fa", async (req, res, next) => {
  try {
    const payload = verify2faSchema.parse(req.body);
    const ip = getClientIp(req);

    const mfaClaims = verifyAdminMfaToken(payload.mfaToken);
    if (!mfaClaims) {
      return res.status(401).json({
        error: {
          code: "INVALID_MFA_TOKEN",
          message: "MFA session expired or invalid. Please sign in again.",
        },
      });
    }

    // Enforce Layer 2 brute-force lockout on 2FA verification as well
    const lockState = await checkAdminLockout(ip, mfaClaims.username);
    if (lockState.locked) {
      res.setHeader("Retry-After", String(lockState.retryAfterSeconds));
      return res.status(429).json({
        error: LOCKOUT_ERROR_MESSAGE,
        retryAfterSeconds: lockState.retryAfterSeconds,
      });
    }

    const admin = await prisma.adminUser.findUnique({
      where: { id: mfaClaims.sub },
    });

    if (!admin || !admin.is_active || !admin.two_factor_enabled || !admin.two_factor_secret) {
      return res.status(401).json({
        error: {
          code: "MFA_NOT_AVAILABLE",
          message: "Two-factor authentication is not active for this account",
        },
      });
    }

    let verified = verifyTotpCode(admin.username, admin.two_factor_secret, payload.code);
    let usedBackupCode = false;
    let remainingBackupCodes = admin.two_factor_backup_codes;

    if (!verified) {
      const backupCheck = consumeBackupCode(
        admin.id,
        admin.two_factor_backup_codes,
        payload.code
      );
      if (backupCheck.matched) {
        verified = true;
        usedBackupCode = true;
        remainingBackupCodes = backupCheck.remainingHashes;
      }
    }

    if (!verified) {
      await recordAdminLoginFailure(ip, admin.username);
      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_2FA_FAILED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Invalid 2FA verification code for "${admin.username}"`,
        ip_address: ip,
      });
      return res.status(401).json({
        error: {
          code: "INVALID_2FA_CODE",
          message: "Invalid authenticator or backup code",
        },
      });
    }

    await clearAdminLoginFailures(ip, admin.username);

    const now = new Date();
    const updatedAdmin = await prisma.adminUser.update({
      where: { id: admin.id },
      data: {
        failed_attempts: 0,
        locked_until: null,
        last_login_at: now,
        last_login_ip: ip,
        ...(usedBackupCode ? { two_factor_backup_codes: remainingBackupCodes } : {}),
      },
      select: {
        id: true,
        username: true,
        display_name: true,
        role: true,
        two_factor_enabled: true,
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
      summary: usedBackupCode
        ? `Admin "${updatedAdmin.username}" signed in with single-use backup code (${remainingBackupCodes.length} remaining)`
        : `Admin "${updatedAdmin.username}" signed in with TOTP 2FA`,
      ip_address: ip,
    });

    return res.json({
      token,
      admin: updatedAdmin,
      usedBackupCode,
      remainingBackupCodesCount: remainingBackupCodes.length,
    });
  } catch (err) {
    return next(err);
  }
});

// Authenticated admin profile (never returns password_hash, two_factor_secret, or raw backup codes)
router.get("/admin/auth/me", requireAdmin, async (req: AdminAuthenticatedRequest, res, next) => {
  try {
    if (!req.admin?.id) {
      return res.json({
        admin: {
          id: null,
          username: req.admin?.username || "legacy-admin-key",
          display_name: req.admin?.display_name || "Legacy Admin Key",
          role: req.admin?.role || "OWNER",
          two_factor_enabled: false,
          backup_codes_remaining: 0,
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
        two_factor_enabled: true,
        two_factor_backup_codes: true,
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

    const { two_factor_backup_codes, ...safeAdmin } = admin;
    return res.json({
      admin: {
        ...safeAdmin,
        backup_codes_remaining: two_factor_backup_codes.length,
      },
    });
  } catch (err) {
    return next(err);
  }
});

// Layer 4: Generate TOTP secret + QR Data URL (keeps two_factor_enabled = false until verified)
router.post(
  "/admin/auth/2fa/setup",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      if (!req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "TWO_FACTOR_UNSUPPORTED",
            message: "2FA setup requires a database admin session",
          },
        });
      }

      const admin = await prisma.adminUser.findUnique({
        where: { id: req.admin.id },
        select: { id: true, username: true, two_factor_enabled: true },
      });

      if (!admin) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Admin user not found" },
        });
      }

      if (admin.two_factor_enabled) {
        return res.status(409).json({
          error: {
            code: "TWO_FACTOR_ALREADY_ENABLED",
            message: "Two-factor authentication is already enabled. Disable it first to reconfigure.",
          },
        });
      }

      const setup = await generateTotpSetup(admin.username);

      await prisma.adminUser.update({
        where: { id: admin.id },
        data: {
          two_factor_secret: setup.encryptedSecret,
          two_factor_enabled: false,
        },
      });

      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_2FA_SETUP_INITIATED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Generated pending Google Authenticator TOTP secret for "${admin.username}"`,
        ip_address: getClientIp(req),
      });

      return res.json({
        issuer: "One Point Plus Admin",
        account: admin.username,
        otpauthUrl: setup.otpauthUrl,
        qrCodeDataUrl: setup.qrCodeDataUrl,
        manualEntryKey: setup.secret,
        two_factor_enabled: false,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Layer 4: Verify live 6-digit TOTP code, enable 2FA, and return 8 single-use recovery codes ONCE
router.post(
  "/admin/auth/2fa/enable",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      if (!req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "TWO_FACTOR_UNSUPPORTED",
            message: "2FA requires a database admin session",
          },
        });
      }

      const payload = enable2faSchema.parse(req.body);
      const admin = await prisma.adminUser.findUnique({
        where: { id: req.admin.id },
      });

      if (!admin) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Admin user not found" },
        });
      }

      if (!admin.two_factor_secret) {
        return res.status(400).json({
          error: {
            code: "TWO_FACTOR_SETUP_REQUIRED",
            message: "Please run 2FA setup first before enabling",
          },
        });
      }

      const codeValid = verifyTotpCode(admin.username, admin.two_factor_secret, payload.code);
      if (!codeValid) {
        return res.status(400).json({
          error: {
            code: "INVALID_2FA_CODE",
            message: "Invalid 6-digit authenticator code. Please check your device clock and try again.",
          },
        });
      }

      const plaintextBackupCodes = generateBackupCodes(8);
      const hashedBackupCodes = plaintextBackupCodes.map((code) =>
        hashBackupCode(admin.id, code)
      );

      await prisma.adminUser.update({
        where: { id: admin.id },
        data: {
          two_factor_enabled: true,
          two_factor_backup_codes: hashedBackupCodes,
        },
      });

      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_2FA_ENABLED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Enabled Google Authenticator TOTP 2FA with 8 single-use recovery codes for "${admin.username}"`,
        ip_address: getClientIp(req),
      });

      return res.json({
        ok: true,
        two_factor_enabled: true,
        backupCodes: plaintextBackupCodes,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Layer 4: Disable 2FA (requires current password + valid live 6-digit TOTP or backup code)
router.post(
  "/admin/auth/2fa/disable",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      if (!req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "TWO_FACTOR_UNSUPPORTED",
            message: "2FA requires a database admin session",
          },
        });
      }

      const payload = disable2faSchema.parse(req.body);
      const admin = await prisma.adminUser.findUnique({
        where: { id: req.admin.id },
      });

      if (!admin) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Admin user not found" },
        });
      }

      if (!admin.two_factor_enabled || !admin.two_factor_secret) {
        return res.status(400).json({
          error: {
            code: "TWO_FACTOR_NOT_ENABLED",
            message: "Two-factor authentication is not currently enabled",
          },
        });
      }

      const passwordValid = await bcryptjs.compare(payload.password, admin.password_hash);
      if (!passwordValid) {
        return res.status(400).json({
          error: {
            code: "INVALID_CURRENT_PASSWORD",
            message: "Current password is incorrect",
          },
        });
      }

      const totpValid = verifyTotpCode(admin.username, admin.two_factor_secret, payload.code);
      const backupValid = totpValid
        ? false
        : consumeBackupCode(admin.id, admin.two_factor_backup_codes, payload.code).matched;

      if (!totpValid && !backupValid) {
        return res.status(400).json({
          error: {
            code: "INVALID_2FA_CODE",
            message: "Invalid authenticator code",
          },
        });
      }

      await prisma.adminUser.update({
        where: { id: admin.id },
        data: {
          two_factor_enabled: false,
          two_factor_secret: null,
          two_factor_backup_codes: [],
        },
      });

      await logAdminAudit({
        admin_user_id: admin.id,
        admin_username: admin.username,
        action: "ADMIN_2FA_DISABLED",
        entity_type: "AdminUser",
        entity_id: admin.id,
        summary: `Disabled TOTP 2FA for "${admin.username}"`,
        ip_address: getClientIp(req),
      });

      return res.json({
        ok: true,
        two_factor_enabled: false,
      });
    } catch (err) {
      return next(err);
    }
  }
);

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
      const currentPassword = payload.current_password || payload.currentPassword || "";
      const newPassword = payload.new_password || payload.newPassword || "";

      const admin = await prisma.adminUser.findUnique({
        where: { id: req.admin.id },
      });

      if (!admin) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Admin user not found" },
        });
      }

      const validCurrent = await bcryptjs.compare(currentPassword, admin.password_hash);
      if (!validCurrent) {
        return res.status(400).json({
          error: {
            code: "INVALID_CURRENT_PASSWORD",
            message: "Current password is incorrect",
          },
        });
      }

      const newHash = await bcryptjs.hash(newPassword, 12);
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

const clearLockoutSchema = z.object({
  email: z.string().trim().max(200).optional(),
  ip: z.string().trim().max(100).optional(),
  clearCurrentIp: z.boolean().optional(),
});

router.post(
  "/admin/auth/lockout/clear",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      if (req.admin?.role !== "OWNER") {
        return res.status(403).json({
          error: {
            code: "FORBIDDEN",
            message: "Only OWNER admins can clear brute-force lockouts",
          },
        });
      }

      const payload = clearLockoutSchema.parse(req.body || {});
      const targetIp = payload.clearCurrentIp ? getClientIp(req) : payload.ip || "";
      const targetEmail = payload.email?.trim().toLowerCase() || undefined;

      if (!targetIp && !targetEmail) {
        return res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            message: "Provide email, ip, or clearCurrentIp: true",
          },
        });
      }

      await clearAdminLoginFailures(targetIp || "none", targetEmail);

      if (targetEmail) {
        await prisma.adminUser.updateMany({
          where: { username: { equals: targetEmail, mode: "insensitive" } },
          data: { failed_attempts: 0, locked_until: null },
        });
      }

      await logAdminAudit({
        admin_user_id: req.admin.id ?? null,
        admin_username: req.admin.username,
        action: "ADMIN_LOCKOUT_CLEARED",
        entity_type: "AdminUser",
        summary: `Cleared admin login lockout (email=${targetEmail || "-"}, ip=${targetIp ? "specified" : "-"})`,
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

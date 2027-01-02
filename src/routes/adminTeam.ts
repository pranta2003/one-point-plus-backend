import { Router } from "express";
import bcryptjs from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db";
import {
  requireAdmin,
  requireOwner,
  AdminAuthenticatedRequest,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";
import { clearAdminLoginFailures } from "../lib/adminBruteForce";

const router = Router();

const TEAM_MEMBER_SELECT = {
  id: true,
  username: true,
  display_name: true,
  role: true,
  is_active: true,
  two_factor_enabled: true,
  last_login_at: true,
  created_at: true,
} as const;

type SafeTeamRow = {
  id: string;
  username: string;
  display_name: string;
  role: string;
  is_active: boolean;
  two_factor_enabled: boolean;
  last_login_at: Date | null;
  created_at: Date;
};

function serializeTeamMember(row: SafeTeamRow) {
  return {
    id: row.id,
    full_name: row.display_name,
    display_name: row.display_name,
    email: row.username,
    username: row.username,
    role: row.role,
    is_active: row.is_active,
    two_factor_enabled: row.two_factor_enabled,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
  };
}

const createManagerSchema = z
  .object({
    full_name: z.string().trim().min(2, "Full name must be at least 2 characters").max(120).optional(),
    display_name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email("Valid email address is required").max(200).optional(),
    username: z.string().trim().email("Valid email address is required").max(200).optional(),
    password: z
      .string()
      .min(12, "Password must be at least 12 characters")
      .max(128, "Password must be at most 128 characters"),
  })
  .refine((d) => Boolean(d.full_name || d.display_name), {
    message: "Full name is required",
    path: ["full_name"],
  })
  .refine((d) => Boolean(d.email || d.username), {
    message: "Valid email address is required",
    path: ["email"],
  });

const updateStatusSchema = z.object({
  is_active: z.boolean(),
});

const resetPasswordSchema = z
  .object({
    password: z.string().min(12, "Password must be at least 12 characters").max(128).optional(),
    new_password: z.string().min(12, "Password must be at least 12 characters").max(128).optional(),
    newPassword: z.string().min(12, "Password must be at least 12 characters").max(128).optional(),
    disable_2fa: z.boolean().optional(),
    reset_2fa: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.password || d.new_password || d.newPassword), {
    message: "New password (min 12 characters) is required",
    path: ["password"],
  });

// OWNER-only: List all team accounts (never returns password_hash or two_factor_secret)
router.get(
  "/admin/team",
  requireAdmin,
  requireOwner,
  async (_req: AdminAuthenticatedRequest, res, next) => {
    try {
      const rows = await prisma.adminUser.findMany({
        select: TEAM_MEMBER_SELECT,
        orderBy: [{ created_at: "asc" }],
      });

      const sorted = [...rows].sort((a, b) => {
        if (a.role === "OWNER" && b.role !== "OWNER") return -1;
        if (a.role !== "OWNER" && b.role === "OWNER") return 1;
        return a.created_at.getTime() - b.created_at.getTime();
      });

      const items = sorted.map(serializeTeamMember);
      return res.json({
        items,
        total: items.length,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// OWNER-only: Create a MANAGER account (strictly forces role: "MANAGER")
router.post(
  "/admin/team",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const payload = createManagerSchema.parse(req.body);
      const fullName = (payload.full_name || payload.display_name || "").trim();
      const normalizedEmail = (payload.email || payload.username || "").trim().toLowerCase();

      const existing = await prisma.adminUser.findFirst({
        where: {
          username: {
            equals: normalizedEmail,
            mode: "insensitive",
          },
        },
        select: { id: true },
      });

      if (existing) {
        return res.status(409).json({
          error: {
            code: "EMAIL_EXISTS",
            message: "An admin account with this email already exists",
          },
        });
      }

      const passwordHash = await bcryptjs.hash(payload.password, 12);

      const created = await prisma.adminUser.create({
        data: {
          username: normalizedEmail,
          display_name: fullName,
          password_hash: passwordHash,
          role: "MANAGER",
          is_active: true,
          two_factor_enabled: false,
        },
        select: TEAM_MEMBER_SELECT,
      });

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "TEAM_MANAGER_CREATED",
        entity_type: "AdminUser",
        entity_id: created.id,
        summary: `Created MANAGER account "${created.username}" (${created.display_name})`,
        after_json: {
          id: created.id,
          email: created.username,
          full_name: created.display_name,
          role: created.role,
          is_active: created.is_active,
        },
        ip_address: getClientIp(req),
      });

      return res.status(201).json(serializeTeamMember(created));
    } catch (err) {
      return next(err);
    }
  }
);

// OWNER-only: Immediately suspend or reactivate a MANAGER account
router.patch(
  "/admin/team/:id/status",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = updateStatusSchema.parse(req.body);

      const target = await prisma.adminUser.findUnique({
        where: { id },
        select: TEAM_MEMBER_SELECT,
      });

      if (!target) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Team member not found" },
        });
      }

      if (target.role === "OWNER" || target.id === req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "OWNER_PROTECTED",
            message: "Owner account cannot be suspended or modified via team management",
          },
        });
      }

      const updated = await prisma.adminUser.update({
        where: { id },
        data: {
          is_active: payload.is_active,
          ...(payload.is_active ? { failed_attempts: 0, locked_until: null } : {}),
        },
        select: TEAM_MEMBER_SELECT,
      });

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: payload.is_active ? "TEAM_MANAGER_ACTIVATED" : "TEAM_MANAGER_SUSPENDED",
        entity_type: "AdminUser",
        entity_id: updated.id,
        summary: payload.is_active
          ? `Reactivated MANAGER "${updated.username}"`
          : `Suspended MANAGER "${updated.username}"`,
        before_json: { is_active: target.is_active },
        after_json: { is_active: updated.is_active },
        ip_address: getClientIp(req),
      });

      return res.json(serializeTeamMember(updated));
    } catch (err) {
      return next(err);
    }
  }
);

// OWNER-only: Reset a MANAGER's password and optionally disable their 2FA
router.post(
  "/admin/team/:id/reset-password",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = resetPasswordSchema.parse(req.body);
      const nextPassword = payload.password || payload.new_password || payload.newPassword || "";
      const disable2fa = Boolean(payload.disable_2fa || payload.reset_2fa);

      const target = await prisma.adminUser.findUnique({
        where: { id },
        select: TEAM_MEMBER_SELECT,
      });

      if (!target) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Team member not found" },
        });
      }

      if (target.role === "OWNER" || target.id === req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "OWNER_PROTECTED",
            message: "Owner password cannot be reset via team management",
          },
        });
      }

      const passwordHash = await bcryptjs.hash(nextPassword, 12);

      const updated = await prisma.adminUser.update({
        where: { id },
        data: {
          password_hash: passwordHash,
          failed_attempts: 0,
          locked_until: null,
          ...(disable2fa
            ? {
                two_factor_enabled: false,
                two_factor_secret: null,
                two_factor_backup_codes: [],
              }
            : {}),
        },
        select: TEAM_MEMBER_SELECT,
      });

      await clearAdminLoginFailures("none", target.username);

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "TEAM_MANAGER_PASSWORD_RESET",
        entity_type: "AdminUser",
        entity_id: updated.id,
        summary: disable2fa
          ? `Reset password and disabled 2FA for MANAGER "${updated.username}"`
          : `Reset password for MANAGER "${updated.username}"`,
        after_json: {
          two_factor_enabled: updated.two_factor_enabled,
        },
        ip_address: getClientIp(req),
      });

      return res.json({
        ok: true,
        member: serializeTeamMember(updated),
      });
    } catch (err) {
      return next(err);
    }
  }
);

// OWNER-only: Permanently delete a MANAGER account
router.delete(
  "/admin/team/:id",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;

      const target = await prisma.adminUser.findUnique({
        where: { id },
        select: TEAM_MEMBER_SELECT,
      });

      if (!target) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Team member not found" },
        });
      }

      if (target.role === "OWNER" || target.id === req.admin?.id) {
        return res.status(400).json({
          error: {
            code: "OWNER_PROTECTED",
            message: "Owner account cannot be deleted",
          },
        });
      }

      await prisma.adminUser.delete({ where: { id } });

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "TEAM_MANAGER_DELETED",
        entity_type: "AdminUser",
        entity_id: target.id,
        summary: `Deleted MANAGER account "${target.username}" (${target.display_name})`,
        before_json: {
          id: target.id,
          email: target.username,
          full_name: target.display_name,
          role: target.role,
        },
        ip_address: getClientIp(req),
      });

      return res.json({ deleted: true, id: target.id });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;

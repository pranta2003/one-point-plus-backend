import { Router } from "express";
import { SupportStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import {
  requireAdmin,
  AdminAuthenticatedRequest,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";

const router = Router();

const replySchema = z.object({
  admin_reply: z.string().min(1, "Reply cannot be empty"),
  status: z.enum(["open", "replied", "closed"]).optional(),
});

const statusSchema = z.object({
  status: z.enum(["open", "replied", "closed"]),
});

function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

function buildCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(sanitizeCsvCell).join(",");
  const dataLines = rows.map((row) => row.map(sanitizeCsvCell).join(","));
  return [headerLine, ...dataLines].join("\r\n");
}

// Messages
router.get("/admin/messages", requireAdmin, async (req, res, next) => {
  try {
    const { status } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (status && typeof status === "string") {
      where.status = status as SupportStatus;
    }

    const [items, total, openCount] = await Promise.all([
      prisma.supportMessage.findMany({
        where,
        include: {
          user: {
            select: { id: true, full_name: true, email: true, mobile: true },
          },
        },
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.supportMessage.count({ where }),
      prisma.supportMessage.count({ where: { status: "open" } }),
    ]);

    return res.json({
      items,
      total,
      open_count: openCount,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    });
  } catch (err) {
    return next(err);
  }
});

router.patch(
  "/admin/messages/:id/reply",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = replySchema.parse(req.body);

      const before = await prisma.supportMessage.findUnique({ where: { id } });
      if (!before) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Message not found" },
        });
      }

      const updated = await prisma.supportMessage.update({
        where: { id },
        data: {
          admin_reply: payload.admin_reply,
          status: (payload.status as SupportStatus) || "replied",
        },
      });

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "MESSAGE_REPLIED",
        entity_type: "SupportMessage",
        entity_id: updated.id,
        summary: `Replied to support message from ${updated.sender_name} (${updated.sender_contact})`,
        before_json: { status: before.status, admin_reply: before.admin_reply },
        after_json: { status: updated.status, admin_reply: updated.admin_reply },
        ip_address: getClientIp(req),
      });

      return res.json(updated);
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  "/admin/messages/:id/status",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = statusSchema.parse(req.body);

      const before = await prisma.supportMessage.findUnique({ where: { id } });
      if (!before) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Message not found" },
        });
      }

      const updated = await prisma.supportMessage.update({
        where: { id },
        data: { status: payload.status as SupportStatus },
      });

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "MESSAGE_STATUS_UPDATED",
        entity_type: "SupportMessage",
        entity_id: updated.id,
        summary: `Changed support message status ${before.status} -> ${updated.status}`,
        before_json: { status: before.status },
        after_json: { status: updated.status },
        ip_address: getClientIp(req),
      });

      return res.json(updated);
    } catch (err) {
      return next(err);
    }
  }
);

// Chat Logs
router.get("/admin/chat-logs", requireAdmin, async (req, res, next) => {
  try {
    const { blocked_only, q } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (blocked_only === "true") {
      where.blocked_by_guardrail = true;
    }
    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { session_id: { contains: term, mode: "insensitive" } },
        { content: { contains: term, mode: "insensitive" } },
      ];
    }

    const [items, total, blockedCount] = await Promise.all([
      prisma.chatLog.findMany({
        where,
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.chatLog.count({ where }),
      prisma.chatLog.count({ where: { blocked_by_guardrail: true } }),
    ]);

    return res.json({
      items,
      total,
      blocked_count: blockedCount,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    });
  } catch (err) {
    return next(err);
  }
});

// Subscribers
router.get("/admin/subscribers", requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const skip = (page - 1) * limit;

    const [items, total, emailCount, whatsappCount] = await Promise.all([
      prisma.subscriber.findMany({
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.subscriber.count(),
      prisma.subscriber.count({ where: { channel: "email" } }),
      prisma.subscriber.count({ where: { channel: "whatsapp" } }),
    ]);

    return res.json({
      items,
      total,
      summary: {
        total,
        email: emailCount,
        whatsapp: whatsappCount,
      },
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    });
  } catch (err) {
    return next(err);
  }
});

// Consent Logs
router.get("/admin/consent-logs", requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const skip = (page - 1) * limit;

    const [items, total, analyticsCount, marketingCount] = await Promise.all([
      prisma.consentLog.findMany({
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.consentLog.count(),
      prisma.consentLog.count({ where: { analytics: true } }),
      prisma.consentLog.count({ where: { marketing: true } }),
    ]);

    return res.json({
      items,
      total,
      summary: {
        total_consents: total,
        analytics_opted_in: analyticsCount,
        marketing_opted_in: marketingCount,
      },
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    });
  } catch (err) {
    return next(err);
  }
});

// Audit Logs
router.get("/admin/audit-logs", requireAdmin, async (req, res, next) => {
  try {
    const { action, entity_type, q } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (action && typeof action === "string" && action.trim()) {
      where.action = action.trim();
    }
    if (entity_type && typeof entity_type === "string" && entity_type.trim()) {
      where.entity_type = entity_type.trim();
    }
    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { admin_username: { contains: term, mode: "insensitive" } },
        { summary: { contains: term, mode: "insensitive" } },
        { entity_id: { contains: term, mode: "insensitive" } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.adminAuditLog.findMany({
        where,
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.adminAuditLog.count({ where }),
    ]);

    return res.json({
      items,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    });
  } catch (err) {
    return next(err);
  }
});

// CSV Exports
router.get(
  "/admin/export/orders.csv",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const orders = await prisma.order.findMany({
        include: { items: true },
        orderBy: { created_at: "desc" },
      });

      const headers = [
        "order_code",
        "created_at",
        "customer_name",
        "mobile",
        "district",
        "delivery_zone",
        "address",
        "status",
        "payment_method",
        "payment_status",
        "subtotal_tk",
        "delivery_charge_tk",
        "total_tk",
        "courier_name",
        "tracking_code",
        "items_summary",
      ];

      const rows = orders.map((o) => [
        o.order_code,
        o.created_at.toISOString(),
        o.customer_name,
        o.mobile,
        o.district,
        o.delivery_zone,
        o.address,
        o.status,
        o.payment_method,
        o.payment_status,
        o.subtotal_tk,
        o.delivery_charge_tk,
        o.total_tk,
        o.courier_name || "",
        o.tracking_code || "",
        o.items
          .map((i) => `${i.product_name_en || i.product_id} (${i.size}) x${i.qty}`)
          .join("; "),
      ]);

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "EXPORT_ORDERS_CSV",
        entity_type: "Order",
        summary: `Exported ${orders.length} orders to CSV`,
        ip_address: getClientIp(req),
      });

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="orders.csv"');
      return res.send(buildCsv(headers, rows));
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  "/admin/export/customers.csv",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const users = await prisma.user.findMany({
        select: {
          id: true,
          full_name: true,
          email: true,
          mobile: true,
          district: true,
          address: true,
          auth_provider: true,
          created_at: true,
        },
        orderBy: { created_at: "desc" },
      });

      const headers = [
        "id",
        "full_name",
        "email",
        "mobile",
        "district",
        "address",
        "auth_provider",
        "created_at",
      ];

      const rows = users.map((u) => [
        u.id,
        u.full_name,
        u.email || "",
        u.mobile || "",
        u.district || "",
        u.address || "",
        u.auth_provider,
        u.created_at.toISOString(),
      ]);

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "EXPORT_CUSTOMERS_CSV",
        entity_type: "User",
        summary: `Exported ${users.length} customers to CSV`,
        ip_address: getClientIp(req),
      });

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="customers.csv"');
      return res.send(buildCsv(headers, rows));
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  "/admin/export/subscribers.csv",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const subs = await prisma.subscriber.findMany({
        orderBy: { created_at: "desc" },
      });

      const headers = ["id", "contact", "channel", "source", "created_at"];
      const rows = subs.map((s) => [
        s.id,
        s.contact,
        s.channel,
        s.source,
        s.created_at.toISOString(),
      ]);

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "EXPORT_SUBSCRIBERS_CSV",
        entity_type: "Subscriber",
        summary: `Exported ${subs.length} subscribers to CSV`,
        ip_address: getClientIp(req),
      });

      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="subscribers.csv"');
      return res.send(buildCsv(headers, rows));
    } catch (err) {
      return next(err);
    }
  }
);

export default router;

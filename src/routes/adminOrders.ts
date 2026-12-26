import { Router } from "express";
import { OrderStatus, PaymentMethod, PaymentStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db";
import {
  requireAdmin,
  AdminAuthenticatedRequest,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";

const router = Router();

const updateOrderSchema = z.object({
  status: z
    .enum([
      "new",
      "pending",
      "confirmed",
      "packed",
      "shipped",
      "delivered",
      "cancelled",
      "returned",
    ])
    .optional(),
  payment_status: z
    .enum([
      "unpaid",
      "pending",
      "paid",
      "partial",
      "refunded",
      "failed",
      "cancelled",
      "verification_pending",
    ])
    .optional(),
  payment_method: z
    .enum(["cod", "sslcommerz", "bkash", "nagad", "rocket", "bank"])
    .optional(),
  courier_name: z.string().max(100).nullable().optional(),
  tracking_code: z.string().max(120).nullable().optional(),
  quoted_subtotal: z.number().int().min(0).nullable().optional(),
  quote_note: z.string().max(500).nullable().optional(),
  internal_note: z.string().max(1000).nullable().optional(),
});

router.get("/admin/orders", requireAdmin, async (req, res, next) => {
  try {
    const { status, payment_status, area, q, from, to } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (status && typeof status === "string") {
      where.status = status as OrderStatus;
    }
    if (payment_status && typeof payment_status === "string") {
      where.payment_status = payment_status as PaymentStatus;
    }
    if (area && typeof area === "string") {
      where.delivery_zone = area;
    }
    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { order_code: { contains: term, mode: "insensitive" } },
        { customer_name: { contains: term, mode: "insensitive" } },
        { mobile: { contains: term, mode: "insensitive" } },
        { tracking_code: { contains: term, mode: "insensitive" } },
      ];
    }
    if (from || to) {
      where.created_at = {};
      if (from && typeof from === "string") {
        const d = new Date(from);
        if (!Number.isNaN(d.getTime())) where.created_at.gte = d;
      }
      if (to && typeof to === "string") {
        const d = new Date(to);
        if (!Number.isNaN(d.getTime())) where.created_at.lte = d;
      }
    }

    const [items, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: { items: true },
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.order.count({ where }),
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

router.get("/admin/orders/:id", requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            product: {
              select: { id: true, slug: true, name_en: true, name_bn: true },
            },
          },
        },
      },
    });

    if (!order) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Order not found" },
      });
    }

    const [customer, auditTimeline] = await Promise.all([
      prisma.user.findFirst({
        where: { mobile: order.mobile },
        select: {
          id: true,
          full_name: true,
          email: true,
          mobile: true,
          address: true,
          district: true,
          created_at: true,
        },
      }),
      prisma.adminAuditLog.findMany({
        where: {
          entity_type: "Order",
          entity_id: order.id,
        },
        orderBy: { created_at: "desc" },
      }),
    ]);

    return res.json({
      order,
      customer,
      audit_timeline: auditTimeline,
    });
  } catch (err) {
    return next(err);
  }
});

async function handleOrderUpdate(req: AdminAuthenticatedRequest, res: any, next: any) {
  try {
    const { id } = req.params;
    const payload = updateOrderSchema.parse(req.body);

    const result = await prisma.$transaction(async (tx) => {
      const before = await tx.order.findUnique({
        where: { id },
        include: { items: true },
      });

      if (!before) {
        return null;
      }

      const updateData: any = {};
      if (payload.status !== undefined) {
        updateData.status = payload.status as OrderStatus;
        if (payload.status !== before.status) {
          updateData.status_updated_at = new Date();
        }
      }
      if (payload.payment_status !== undefined) {
        updateData.payment_status = payload.payment_status as PaymentStatus;
      }
      if (payload.payment_method !== undefined) {
        updateData.payment_method = payload.payment_method as PaymentMethod;
      }
      if (payload.courier_name !== undefined) {
        updateData.courier_name = payload.courier_name;
      }
      if (payload.tracking_code !== undefined) {
        updateData.tracking_code = payload.tracking_code;
      }
      if (payload.quote_note !== undefined) {
        updateData.quote_note = payload.quote_note;
      }
      if (payload.internal_note !== undefined) {
        updateData.internal_note = payload.internal_note;
      }
      if (payload.quoted_subtotal !== undefined && payload.quoted_subtotal !== null) {
        updateData.quoted_subtotal = payload.quoted_subtotal;
        updateData.subtotal_tk = payload.quoted_subtotal;
        updateData.total_tk = payload.quoted_subtotal + before.delivery_charge_tk;
      }

      // Atomically restore variant stock when transitioning into cancelled/returned
      // from a non-cancelled/non-returned state
      const isRestoringStatus =
        payload.status === "cancelled" || payload.status === "returned";
      const wasRestoredAlready =
        before.status === "cancelled" || before.status === "returned";

      if (isRestoringStatus && !wasRestoredAlready) {
        for (const item of before.items) {
          await tx.productVariant.updateMany({
            where: {
              product_id: item.product_id,
              size: item.size,
            },
            data: {
              stock_qty: { increment: item.qty },
            },
          });
        }
      }

      const updated = await tx.order.update({
        where: { id },
        data: updateData,
        include: { items: true },
      });

      return { before, updated };
    });

    if (!result) {
      return res.status(404).json({
        error: { code: "NOT_FOUND", message: "Order not found" },
      });
    }

    await logAdminAudit({
      admin_user_id: req.admin?.id ?? null,
      admin_username: req.admin?.username || "unknown",
      action: "ORDER_UPDATED",
      entity_type: "Order",
      entity_id: result.updated.id,
      summary: `Updated order ${result.updated.order_code} (status: ${result.before.status} -> ${result.updated.status}, payment: ${result.before.payment_status} -> ${result.updated.payment_status})`,
      before_json: {
        status: result.before.status,
        payment_status: result.before.payment_status,
        payment_method: result.before.payment_method,
        courier_name: result.before.courier_name,
        tracking_code: result.before.tracking_code,
        quoted_subtotal: result.before.quoted_subtotal,
        total_tk: result.before.total_tk,
      },
      after_json: {
        status: result.updated.status,
        payment_status: result.updated.payment_status,
        payment_method: result.updated.payment_method,
        courier_name: result.updated.courier_name,
        tracking_code: result.updated.tracking_code,
        quoted_subtotal: result.updated.quoted_subtotal,
        total_tk: result.updated.total_tk,
      },
      ip_address: getClientIp(req),
    });

    return res.json(result.updated);
  } catch (err) {
    return next(err);
  }
}

router.patch("/admin/orders/:id", requireAdmin, handleOrderUpdate);
router.patch("/admin/orders/:id/status", requireAdmin, handleOrderUpdate);

export default router;

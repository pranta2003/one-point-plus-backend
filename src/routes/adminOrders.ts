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

const ALLOWED_ORDER_STATUS_MAP: Record<string, OrderStatus> = {
  new: "new",
  pending: "pending",
  confirmed: "confirmed",
  packed: "packed",
  shipped: "shipped",
  delivered: "delivered",
  cancelled: "cancelled",
  returned: "returned",
  PENDING: "pending",
  CONFIRMED: "confirmed",
  SHIPPED: "shipped",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
};

const orderStatusInputSchema = z
  .string()
  .refine((val) => Object.prototype.hasOwnProperty.call(ALLOWED_ORDER_STATUS_MAP, val), {
    message:
      "Invalid order status. Allowed: PENDING, CONFIRMED, SHIPPED, DELIVERED, CANCELLED (or legacy lowercase enum).",
  })
  .transform((val) => ALLOWED_ORDER_STATUS_MAP[val]);

const updateOrderSchema = z.object({
  status: orderStatusInputSchema.optional(),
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
  courier_name: z.string().trim().max(100).nullable().optional(),
  tracking_code: z.string().trim().max(120).nullable().optional(),
  consignment_id: z.string().trim().max(120).nullable().optional(),
  courier_status: z.string().trim().max(64).nullable().optional(),
  parcel_weight_kg: z.number().min(0.1).max(50).optional(),
  pathao_city_id: z.number().int().positive().nullable().optional(),
  pathao_zone_id: z.number().int().positive().nullable().optional(),
  pathao_area_id: z.number().int().positive().nullable().optional(),
  quoted_subtotal: z.number().int().min(0).nullable().optional(),
  quote_note: z.string().max(500).nullable().optional(),
  internal_note: z.string().max(1000).nullable().optional(),
});

const updateCourierSchema = z
  .object({
    courier_name: z.string().trim().max(100).nullable().optional(),
    tracking_code: z.string().trim().max(120).nullable().optional(),
    consignment_id: z.string().trim().max(120).nullable().optional(),
    courier_status: z.string().trim().max(64).nullable().optional(),
    parcel_weight_kg: z.number().min(0.1).max(50).optional(),
    pathao_city_id: z.number().int().positive().nullable().optional(),
    pathao_zone_id: z.number().int().positive().nullable().optional(),
    pathao_area_id: z.number().int().positive().nullable().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.courier_name !== undefined ||
      data.tracking_code !== undefined ||
      data.consignment_id !== undefined ||
      data.courier_status !== undefined ||
      data.parcel_weight_kg !== undefined ||
      data.pathao_city_id !== undefined ||
      data.pathao_zone_id !== undefined ||
      data.pathao_area_id !== undefined,
    { message: "At least one courier or Pathao field must be provided" }
  );

function buildStatusFilter(rawStatus: string): any | null {
  const trimmed = rawStatus.trim();
  const upper = trimmed.toUpperCase();

  // Canonical 5-status grouped filters for streamlined Admin UI
  if (trimmed === "PENDING") return { in: ["new", "pending"] };
  if (trimmed === "CONFIRMED") return { in: ["confirmed", "packed"] };
  if (trimmed === "SHIPPED") return "shipped";
  if (trimmed === "DELIVERED") return "delivered";
  if (trimmed === "CANCELLED") return { in: ["cancelled", "returned"] };

  // Legacy lowercase direct filters
  const lower = trimmed.toLowerCase();
  if (
    ["new", "pending", "confirmed", "packed", "shipped", "delivered", "cancelled", "returned"].includes(
      lower
    )
  ) {
    return lower as OrderStatus;
  }

  if (["PENDING", "CONFIRMED", "SHIPPED", "DELIVERED", "CANCELLED"].includes(upper)) {
    return buildStatusFilter(upper);
  }

  return null;
}

router.get("/admin/orders", requireAdmin, async (req, res, next) => {
  try {
    const { status, payment_status, area, q, from, to } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (status && typeof status === "string" && status.trim() && status !== "all") {
      const parsedStatus = buildStatusFilter(status);
      if (!parsedStatus) {
        return res.status(400).json({
          error: {
            code: "INVALID_STATUS_FILTER",
            message: `Invalid status filter: ${status}`,
          },
        });
      }
      where.status = parsedStatus;
    }
    if (payment_status && typeof payment_status === "string" && payment_status !== "all") {
      where.payment_status = payment_status as PaymentStatus;
    }
    if (area && typeof area === "string" && area !== "all") {
      where.delivery_zone = area;
    }
    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { order_code: { contains: term, mode: "insensitive" } },
        { customer_name: { contains: term, mode: "insensitive" } },
        { mobile: { contains: term, mode: "insensitive" } },
        { tracking_code: { contains: term, mode: "insensitive" } },
        { consignment_id: { contains: term, mode: "insensitive" } },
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
        include: {
          items: true,
          user: {
            select: {
              id: true,
              full_name: true,
              email: true,
              mobile: true,
            },
          },
        },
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

    const customerWhere: any = order.user_id
      ? { id: order.user_id }
      : { mobile: order.mobile };

    const [customer, auditTimeline] = await Promise.all([
      prisma.user.findFirst({
        where: customerWhere,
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
        updateData.status = payload.status;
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
      if (payload.consignment_id !== undefined) {
        updateData.consignment_id = payload.consignment_id;
      }
      if (payload.courier_status !== undefined) {
        updateData.courier_status = payload.courier_status;
      }
      if (payload.parcel_weight_kg !== undefined) {
        updateData.parcel_weight_kg = payload.parcel_weight_kg;
      }
      if (payload.pathao_city_id !== undefined) {
        updateData.pathao_city_id = payload.pathao_city_id;
      }
      if (payload.pathao_zone_id !== undefined) {
        updateData.pathao_zone_id = payload.pathao_zone_id;
      }
      if (payload.pathao_area_id !== undefined) {
        updateData.pathao_area_id = payload.pathao_area_id;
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
        consignment_id: result.before.consignment_id,
        courier_status: result.before.courier_status,
        quoted_subtotal: result.before.quoted_subtotal,
        total_tk: result.before.total_tk,
      },
      after_json: {
        status: result.updated.status,
        payment_status: result.updated.payment_status,
        payment_method: result.updated.payment_method,
        courier_name: result.updated.courier_name,
        tracking_code: result.updated.tracking_code,
        consignment_id: result.updated.consignment_id,
        courier_status: result.updated.courier_status,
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

router.patch(
  "/admin/orders/:id/courier",
  requireAdmin,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = updateCourierSchema.parse(req.body);

      const before = await prisma.order.findUnique({ where: { id } });
      if (!before) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Order not found" },
        });
      }

      const updated = await prisma.order.update({
        where: { id },
        data: {
          ...(payload.courier_name !== undefined ? { courier_name: payload.courier_name } : {}),
          ...(payload.tracking_code !== undefined ? { tracking_code: payload.tracking_code } : {}),
          ...(payload.consignment_id !== undefined
            ? { consignment_id: payload.consignment_id }
            : {}),
          ...(payload.courier_status !== undefined
            ? { courier_status: payload.courier_status }
            : {}),
          ...(payload.parcel_weight_kg !== undefined
            ? { parcel_weight_kg: payload.parcel_weight_kg }
            : {}),
          ...(payload.pathao_city_id !== undefined
            ? { pathao_city_id: payload.pathao_city_id }
            : {}),
          ...(payload.pathao_zone_id !== undefined
            ? { pathao_zone_id: payload.pathao_zone_id }
            : {}),
          ...(payload.pathao_area_id !== undefined
            ? { pathao_area_id: payload.pathao_area_id }
            : {}),
        },
        include: { items: true },
      });

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "ORDER_COURIER_UPDATED",
        entity_type: "Order",
        entity_id: updated.id,
        summary: `Updated courier metadata for ${updated.order_code} (consignment: ${updated.consignment_id || "-"}, status: ${updated.courier_status || "-"})`,
        before_json: {
          courier_name: before.courier_name,
          tracking_code: before.tracking_code,
          consignment_id: before.consignment_id,
          courier_status: before.courier_status,
          parcel_weight_kg: before.parcel_weight_kg,
          pathao_city_id: before.pathao_city_id,
          pathao_zone_id: before.pathao_zone_id,
          pathao_area_id: before.pathao_area_id,
        },
        after_json: {
          courier_name: updated.courier_name,
          tracking_code: updated.tracking_code,
          consignment_id: updated.consignment_id,
          courier_status: updated.courier_status,
          parcel_weight_kg: updated.parcel_weight_kg,
          pathao_city_id: updated.pathao_city_id,
          pathao_zone_id: updated.pathao_zone_id,
          pathao_area_id: updated.pathao_area_id,
        },
        ip_address: getClientIp(req),
      });

      return res.json(updated);
    } catch (err) {
      return next(err);
    }
  }
);

export default router;

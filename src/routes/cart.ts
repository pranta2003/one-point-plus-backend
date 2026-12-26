import { Router } from "express";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../db";

const router = Router();

const cartSyncLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many cart sync requests. Please try again later.",
    },
  },
});

const cartItemSchema = z.object({
  product_id: z.string().min(1),
  size: z.string().optional().nullable(),
  colour: z.string().optional().nullable(),
  qty: z.number().int().min(1).max(99),
});

const syncCartSchema = z.object({
  session_id: z.string().min(1).max(128),
  items: z.array(cartItemSchema).max(50),
  customer_name: z.string().max(120).optional().nullable(),
  customer_contact: z.string().max(120).optional().nullable(),
});

function extractOptionalUserId(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const secret = process.env.JWT_SECRET || "fallback-jwt-secret-key-opp";
  try {
    const decoded = jwt.verify(token, secret) as any;
    if (decoded && decoded.scope !== "opp_admin" && (decoded.id || decoded.userId)) {
      return String(decoded.id || decoded.userId);
    }
  } catch {
    // Ignore invalid/expired customer token on cart sync
  }
  return null;
}

router.post("/cart/sync", cartSyncLimiter, async (req, res, next) => {
  try {
    const payload = syncCartSchema.parse(req.body);
    const userId = extractOptionalUserId(req.headers.authorization);

    const productIds = Array.from(new Set(payload.items.map((i) => i.product_id)));
    const products =
      productIds.length > 0
        ? await prisma.product.findMany({
            where: { id: { in: productIds }, is_active: true },
            select: {
              id: true,
              slug: true,
              name_en: true,
              name_bn: true,
              price_tk: true,
            },
          })
        : [];

    const productMap = new Map(products.map((p) => [p.id, p]));

    let itemCount = 0;
    let subtotal = 0;
    const sanitizedItems: Array<{
      product_id: string;
      slug: string;
      name_en: string;
      name_bn: string;
      size: string | null;
      colour: string | null;
      qty: number;
      unit_price_tk: number | null;
    }> = [];

    for (const item of payload.items) {
      const prod = productMap.get(item.product_id);
      if (!prod) continue;

      const unitPrice =
        typeof prod.price_tk === "number" && Number.isFinite(prod.price_tk)
          ? prod.price_tk
          : null;

      itemCount += item.qty;
      if (unitPrice !== null) {
        subtotal += unitPrice * item.qty;
      }

      sanitizedItems.push({
        product_id: prod.id,
        slug: prod.slug,
        name_en: prod.name_en,
        name_bn: prod.name_bn,
        size: item.size || null,
        colour: item.colour || null,
        qty: item.qty,
        unit_price_tk: unitPrice,
      });
    }

    const cart = await prisma.cartSession.upsert({
      where: { session_id: payload.session_id },
      update: {
        ...(userId ? { user_id: userId } : {}),
        ...(payload.customer_name !== undefined
          ? { customer_name: payload.customer_name || null }
          : {}),
        ...(payload.customer_contact !== undefined
          ? { customer_contact: payload.customer_contact || null }
          : {}),
        items_json: sanitizedItems,
        item_count: itemCount,
        subtotal,
        last_active_at: new Date(),
      },
      create: {
        session_id: payload.session_id,
        user_id: userId,
        customer_name: payload.customer_name || null,
        customer_contact: payload.customer_contact || null,
        items_json: sanitizedItems,
        item_count: itemCount,
        subtotal,
        last_active_at: new Date(),
      },
    });

    return res.json({
      session_id: cart.session_id,
      item_count: cart.item_count,
      subtotal: cart.subtotal,
      items: cart.items_json,
      last_active_at: cart.last_active_at,
    });
  } catch (err) {
    return next(err);
  }
});

router.delete("/cart/sync/:sessionId", cartSyncLimiter, async (req, res, next) => {
  try {
    const sessionId = req.params.sessionId || req.body?.session_id;
    const convertedOrderId =
      typeof req.query.converted_order_id === "string"
        ? req.query.converted_order_id
        : typeof req.body?.converted_order_id === "string"
        ? req.body.converted_order_id
        : null;

    if (!sessionId) {
      return res.status(400).json({
        error: { code: "MISSING_SESSION_ID", message: "session_id is required" },
      });
    }

    const existing = await prisma.cartSession.findUnique({
      where: { session_id: sessionId },
    });

    if (!existing) {
      return res.json({ ok: true });
    }

    await prisma.cartSession.update({
      where: { session_id: sessionId },
      data: convertedOrderId
        ? {
            converted_order_id: convertedOrderId,
            last_active_at: new Date(),
          }
        : {
            items_json: [],
            item_count: 0,
            subtotal: 0,
            last_active_at: new Date(),
          },
    });

    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

export default router;

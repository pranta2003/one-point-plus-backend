import { Router, Request, Response, NextFunction } from "express";
import { PaymentStatus } from "@prisma/client";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../db";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import { normalizeBdPhone, isValidBdPhone } from "../lib/phone";

const router = Router();

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Authentication required to place an order",
    });
  }
  const token = authHeader.substring(7);
  const secret = process.env.JWT_SECRET || "fallback-jwt-secret-key-opp";
  try {
    const decoded = jwt.verify(token, secret) as any;
    const userId = decoded.id || decoded.userId;
    if (!userId) {
      return res.status(401).json({
        error: "Authentication required to place an order",
      });
    }
    req.user = {
      id: userId,
      email: decoded.email,
      mobile: decoded.mobile,
    };
    return next();
  } catch {
    return res.status(401).json({
      error: "Authentication required to place an order",
    });
  }
}

const orderItemSchema = z.object({
  product_id: z.string().min(1),
  colour: z.string().default("Default"),
  size: z.string().min(1),
  qty: z.number().int().min(1).max(99),
});

const bdPhoneSchema = z
  .string()
  .transform((val) => normalizeBdPhone(val))
  .refine((val) => isValidBdPhone(val), {
    message: "সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01712345678)",
  });

const optionalSenderMobileSchema = z
  .string()
  .transform((val) => (val.trim() ? normalizeBdPhone(val) : ""))
  .refine((val) => val === "" || isValidBdPhone(val), {
    message: "সঠিক ১১ ডিজিটের সেন্ডার মোবাইল নম্বর দিন",
  })
  .transform((val) => (val === "" ? null : val))
  .nullable()
  .optional();

const createOrderSchema = z.object({
  customer_name: z.string().min(2, "নাম লিখুন"),
  mobile: bdPhoneSchema,
  address: z.string().min(3, "সঠিক ঠিকানা দিন"),
  district: z.string().min(2, "জেলা সিলেক্ট করুন"),
  delivery_zone: z.enum(["inside_dhaka", "outside_dhaka"]),
  payment_method: z.enum(["cod", "sslcommerz", "bkash", "nagad", "rocket", "bank"]),
  mfs_sender_number: optionalSenderMobileSchema,
  mfs_trx_id: z.string().nullable().optional(),
  tran_id: z.string().nullable().optional(),
  items: z.array(orderItemSchema).min(1, "কার্টে কোনো পণ্য নেই"),
  note: z.string().optional(),
  cart_session_id: z.string().optional().nullable(),
});

class OrderTransactionError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

router.post("/orders", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        error: "Authentication required to place an order",
      });
    }
    const payload = createOrderSchema.parse(req.body);

    const order = await prisma.$transaction(async (tx) => {
      // 1. Fetch live StoreSetting inside transaction
      const storeSetting = await tx.storeSetting.findUnique({
        where: { id: "default" },
      });

      if (payload.payment_method === "cod" && storeSetting && !storeSetting.cod_enabled) {
        throw new OrderTransactionError(
          400,
          "COD_DISABLED",
          "Cash on Delivery is currently disabled"
        );
      }

      const insideDhakaCharge = storeSetting?.delivery_inside_dhaka ?? 80;
      const outsideDhakaCharge = storeSetting?.delivery_outside_dhaka ?? 120;
      const standardDeliveryCharge =
        payload.delivery_zone === "inside_dhaka" ? insideDhakaCharge : outsideDhakaCharge;

      // 2. Validate products, compute subtotal server-side, and decrement ProductVariant stock
      let subtotal_tk = 0;
      let has_inbox_priced_items = false;
      let has_panjabi_item = false;

      const validatedItemsData: Array<{
        product_id: string;
        product_name_bn: string;
        product_name_en: string;
        colour: string;
        size: string;
        qty: number;
        unit_price_tk: number | null;
      }> = [];

      for (const item of payload.items) {
        const product = await tx.product.findUnique({
          where: { id: item.product_id },
          include: { category: true },
        });

        if (!product || !product.is_active) {
          throw new OrderTransactionError(
            400,
            "PRODUCT_NOT_FOUND",
            `পণ্য পাওয়া যায়নি: ${item.product_id}`
          );
        }

        if (
          product.category_id === "cat-panjabi" ||
          product.category?.slug === "panjabi" ||
          product.slug.toLowerCase().includes("panjabi")
        ) {
          has_panjabi_item = true;
        }

        const variant = await tx.productVariant.findUnique({
          where: {
            product_id_size: {
              product_id: product.id,
              size: item.size,
            },
          },
        });

        if (variant) {
          if (variant.stock_qty < item.qty) {
            throw new OrderTransactionError(
              400,
              "INSUFFICIENT_STOCK",
              `${product.name_en} (${item.size}) স্টকে পর্যাপ্ত নেই (অবশিষ্ট: ${variant.stock_qty})`
            );
          }

          await tx.productVariant.update({
            where: { id: variant.id },
            data: { stock_qty: { decrement: item.qty } },
          });
        }

        const unitPrice =
          typeof product.price_tk === "number" && Number.isFinite(product.price_tk)
            ? product.price_tk
            : null;

        if (unitPrice === null) {
          has_inbox_priced_items = true;
        } else {
          subtotal_tk += unitPrice * item.qty;
        }

        validatedItemsData.push({
          product_id: product.id,
          product_name_bn: product.name_bn,
          product_name_en: product.name_en,
          colour: item.colour,
          size: item.size,
          qty: item.qty,
          unit_price_tk: unitPrice,
        });
      }

      const delivery_charge_tk = has_panjabi_item ? 0 : standardDeliveryCharge;
      const total_tk = subtotal_tk + delivery_charge_tk;

      // 3. Generate unique monotonic order code (safe against deletions & concurrency)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(1001001)`;
      const existingCodes = await tx.order.findMany({
        select: { order_code: true },
      });
      let maxNum = 1000;
      for (const row of existingCodes) {
        const match = /^OPP-(\d+)$/.exec(row.order_code);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }
      let nextNum = maxNum + 1;
      let order_code = `OPP-${nextNum}`;
      while (await tx.order.findUnique({ where: { order_code } })) {
        nextNum += 1;
        order_code = `OPP-${nextNum}`;
      }

      // 4. Determine initial payment status
      let payment_status: PaymentStatus = "unpaid";
      if (payload.payment_method === "sslcommerz") {
        payment_status = "pending";
      } else if (
        payload.payment_method === "bkash" ||
        payload.payment_method === "nagad" ||
        payload.payment_method === "rocket" ||
        payload.payment_method === "bank"
      ) {
        payment_status = "verification_pending";
      }

      // 5. Create order
      const newOrder = await tx.order.create({
        data: {
          order_code,
          user_id: userId,
          customer_name: payload.customer_name,
          mobile: payload.mobile,
          address: payload.address,
          district: payload.district,
          delivery_zone: payload.delivery_zone,
          subtotal_tk,
          delivery_charge_tk,
          total_tk,
          has_inbox_priced_items,
          payment_method: payload.payment_method,
          payment_status,
          transaction_id: payload.tran_id || null,
          sender_mobile: payload.mfs_sender_number || null,
          mfs_trx_id: payload.mfs_trx_id || null,
          status: "new",
          status_updated_at: new Date(),
          notes: payload.note || null,
          items: {
            create: validatedItemsData.map((vi) => ({
              product_id: vi.product_id,
              product_name_bn: vi.product_name_bn,
              product_name_en: vi.product_name_en,
              colour: vi.colour,
              size: vi.size,
              qty: vi.qty,
              unit_price_tk: vi.unit_price_tk,
            })),
          },
        },
        include: {
          items: true,
        },
      });

      // 6. Auto-sync blank profile delivery fields (phone/district/address) onto customer User row
      const existingUser = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, mobile: true, address: true, district: true },
      });
      if (existingUser) {
        const profilePatch: Record<string, string> = {};
        if (!existingUser.address && payload.address) {
          profilePatch.address = payload.address;
        }
        if (!existingUser.district && payload.district) {
          profilePatch.district = payload.district;
        }
        if (!existingUser.mobile && payload.mobile) {
          const mobileOwner = await tx.user.findUnique({
            where: { mobile: payload.mobile },
            select: { id: true },
          });
          if (!mobileOwner) {
            profilePatch.mobile = payload.mobile;
          }
        }
        if (Object.keys(profilePatch).length > 0) {
          await tx.user.update({
            where: { id: userId },
            data: profilePatch,
          });
        }
      }

      // 7. Link CartSession if cart_session_id supplied
      if (payload.cart_session_id) {
        await tx.cartSession.updateMany({
          where: { session_id: payload.cart_session_id },
          data: {
            converted_order_id: newOrder.id,
            last_active_at: new Date(),
          },
        });
      }

      return newOrder;
    });

    return res.status(201).json(order);
  } catch (err: any) {
    if (err instanceof OrderTransactionError) {
      return res.status(err.statusCode).json({
        error: { code: err.code, message: err.message },
      });
    }
    return next(err);
  }
});

router.get("/orders/my", authMiddleware, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        error: { code: "UNAUTHORIZED", message: "Authentication required" },
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { mobile: true },
    });

    const orClauses: any[] = [{ user_id: userId }];
    if (user?.mobile) {
      orClauses.push({ mobile: user.mobile });
    }

    const orders = await prisma.order.findMany({
      where: { OR: orClauses },
      include: { items: true },
      orderBy: { created_at: "desc" },
    });

    return res.json(orders);
  } catch (err) {
    return next(err);
  }
});

router.get("/orders/:id", authMiddleware, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({
        error: { code: "UNAUTHORIZED", message: "Authentication required" },
      });
    }

    const { id } = req.params;
    const order = await prisma.order.findFirst({
      where: {
        OR: [{ id }, { order_code: id }],
      },
      include: { items: true },
    });

    if (!order) {
      return res.status(404).json({
        error: {
          code: "NOT_FOUND",
          message: "অর্ডারটি পাওয়া যায়নি (Order not found)",
        },
      });
    }

    if (!order.user_id || order.user_id !== userId) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "You do not have permission to access this order",
        },
      });
    }

    return res.json(order);
  } catch (err) {
    return next(err);
  }
});

export default router;

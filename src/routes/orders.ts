import { Router } from "express";
import { prisma } from "../db";
import { adminAuthMiddleware } from "../middleware/admin";
import { z } from "zod";

const router = Router();

const orderItemSchema = z.object({
  product_id: z.string(),
  colour: z.string(),
  size: z.string(),
  qty: z.number().int().min(1),
});

const createOrderSchema = z.object({
  customer_name: z.string().min(2, "নাম লিখুন"),
  mobile: z.string().regex(/^01[3-9]\d{8}$/, "সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01712345678)"),
  address: z.string().min(3, "সঠিক ঠিকানা দিন"),
  district: z.string().min(2, "জেলা সিলেক্ট করুন"),
  delivery_zone: z.enum(["inside_dhaka", "outside_dhaka"]),
  payment_method: z.enum(["cod", "sslcommerz", "bkash", "nagad", "rocket"]),
  mfs_sender_number: z.string().nullable().optional(),
  mfs_trx_id: z.string().nullable().optional(),
  tran_id: z.string().nullable().optional(),
  items: z.array(orderItemSchema).min(1, "কার্টে কোনো পণ্য নেই"),
  note: z.string().optional(),
});

router.post("/orders", async (req, res, next) => {
  try {
    const payload = createOrderSchema.parse(req.body);

    // 1. Fetch delivery charges from settings
    const settingsRows = await prisma.siteSetting.findMany();
    const settingsMap: Record<string, string> = {};
    settingsRows.forEach((r) => {
      settingsMap[r.key] = r.value;
    });

    const insideDhakaCharge = Number(settingsMap["delivery_inside_dhaka_tk"] || 80);
    const outsideDhakaCharge = Number(settingsMap["delivery_outside_dhaka_tk"] || 120);

    const delivery_charge_tk = payload.delivery_zone === "inside_dhaka" ? insideDhakaCharge : outsideDhakaCharge;

    // 2. Validate products and compute subtotal server-side (never trust client)
    let subtotal_tk = 0;
    let has_inbox_priced_items = false;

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
      const product = await prisma.product.findUnique({
        where: { id: item.product_id },
      });

      if (!product) {
        return res.status(400).json({
          error: {
            code: "PRODUCT_NOT_FOUND",
            message: `পণ্য পাওয়া যায়নি: ${item.product_id}`,
          },
        });
      }

      const unitPrice = product.price_tk;
      if (unitPrice === null || unitPrice === undefined) {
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

    const total_tk = subtotal_tk + delivery_charge_tk;

    // 3. Generate unique order code (e.g. OPP-2026-XXXX or OPP-100X)
    const count = await prisma.order.count();
    const order_code = `OPP-${1001 + count}`;

    // 4. Determine initial payment status
    let payment_status: any = "pending";
    if (payload.payment_method === "sslcommerz") {
      payment_status = "pending";
    } else if (payload.payment_method === "bkash" || payload.payment_method === "nagad" || payload.payment_method === "rocket") {
      payment_status = "verification_pending";
    }

    // 5. Execute transaction
    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          order_code,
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

      return newOrder;
    });

    return res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

router.get("/orders/:code", async (req, res, next) => {
  try {
    const { code } = req.params;
    const { mobile } = req.query;

    const where: any = { order_code: code };
    if (mobile) {
      where.mobile = String(mobile);
    }

    const order = await prisma.order.findFirst({
      where,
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

    return res.json(order);
  } catch (err) {
    next(err);
  }
});

// Admin Order Routes
router.get("/admin/orders", adminAuthMiddleware, async (req, res, next) => {
  try {
    const { status } = req.query;
    const where: any = {};
    if (status) {
      where.status = String(status);
    }

    const orders = await prisma.order.findMany({
      where,
      include: { items: true },
      orderBy: { created_at: "desc" },
    });

    return res.json(orders);
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/orders/:id/status", adminAuthMiddleware, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, payment_status } = req.body;

    const updated = await prisma.order.update({
      where: { id },
      data: {
        status: status ? status : undefined,
        payment_status: payment_status ? payment_status : undefined,
      },
      include: { items: true },
    });

    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;

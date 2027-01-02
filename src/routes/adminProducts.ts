import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { clearCachePattern } from "../lib/redis";
import {
  requireAdmin,
  requireOwner,
  AdminAuthenticatedRequest,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";

const router = Router();

const createProductSchema = z.object({
  slug: z.string().min(1),
  name_bn: z.string().min(1),
  name_en: z.string().min(1),
  category_id: z.string().min(1),
  fabric: z.string().min(1),
  price_tk: z.number().int().nullable().optional(),
  original_price_tk: z.number().int().nullable().optional(),
  discount_percent: z.number().int().nullable().optional(),
  description_bn: z.string().min(1),
  description_en: z.string().nullable().optional(),
  is_featured: z.boolean().optional(),
  is_winter: z.boolean().optional(),
  is_active: z.boolean().optional(),
  images: z
    .array(
      z.object({
        url: z.string().min(1),
        alt_text: z.string().default(""),
        sort_order: z.number().int().optional(),
        crop_position: z.string().nullable().optional(),
        zoom_scale: z.number().nullable().optional(),
      })
    )
    .optional(),
  variants: z
    .array(
      z.object({
        colour: z.string(),
        colour_hex: z.string().nullable().optional(),
        size: z.string(),
        stock: z.number().int().nullable().optional(),
      })
    )
    .optional(),
  product_variants: z
    .array(
      z.object({
        size: z.string().min(1),
        sku: z.string().nullable().optional(),
        stock_qty: z.number().int().min(0).default(20),
        low_stock_threshold: z.number().int().min(0).default(5),
      })
    )
    .optional(),
});

const updateProductSchema = createProductSchema.partial();

const createVariantSchema = z.object({
  size: z.string().min(1),
  sku: z.string().max(64).nullable().optional(),
  stock_qty: z.number().int().min(0).default(20),
  low_stock_threshold: z.number().int().min(0).default(5),
});

const updateVariantSchema = z.object({
  size: z.string().min(1).optional(),
  sku: z.string().max(64).nullable().optional(),
  stock_qty: z.number().int().min(0).optional(),
  low_stock_threshold: z.number().int().min(0).optional(),
});

async function invalidateProductCaches() {
  await clearCachePattern("products:*");
  await clearCachePattern("product:*");
  await clearCachePattern("rag_store_context");
}

router.get("/admin/products", requireAdmin, async (req, res, next) => {
  try {
    const { q, category, is_active } = req.query;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (is_active === "true") where.is_active = true;
    if (is_active === "false") where.is_active = false;
    if (category && typeof category === "string") {
      where.category = { slug: category };
    }
    if (q && typeof q === "string" && q.trim()) {
      const term = q.trim();
      where.OR = [
        { name_en: { contains: term, mode: "insensitive" } },
        { name_bn: { contains: term, mode: "insensitive" } },
        { slug: { contains: term, mode: "insensitive" } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: {
          category: true,
          images: { orderBy: { sort_order: "asc" } },
          variants: true,
          product_variants: { orderBy: { size: "asc" } },
        },
        orderBy: { created_at: "desc" },
        skip,
        take: limit,
      }),
      prisma.product.count({ where }),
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

router.post(
  "/admin/products",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const data = createProductSchema.parse(req.body);

      const product = await prisma.product.create({
        data: {
          slug: data.slug,
          name_bn: data.name_bn,
          name_en: data.name_en,
          category_id: data.category_id,
          fabric: data.fabric,
          price_tk: data.price_tk ?? null,
          original_price_tk: data.original_price_tk ?? null,
          discount_percent: data.discount_percent ?? null,
          description_bn: data.description_bn,
          description_en: data.description_en ?? null,
          is_featured: data.is_featured ?? false,
          is_winter: data.is_winter ?? false,
          is_active: data.is_active ?? true,
          images: data.images
            ? {
                create: data.images.map((img, idx) => ({
                  url: img.url,
                  alt_text: img.alt_text,
                  sort_order: img.sort_order ?? idx + 1,
                  crop_position: img.crop_position ?? null,
                  zoom_scale: img.zoom_scale ?? null,
                })),
              }
            : undefined,
          variants: data.variants
            ? {
                create: data.variants.map((v) => ({
                  colour: v.colour,
                  colour_hex: v.colour_hex ?? null,
                  size: v.size,
                  stock: v.stock ?? null,
                })),
              }
            : undefined,
          product_variants: data.product_variants
            ? {
                create: data.product_variants.map((pv) => ({
                  size: pv.size,
                  sku: pv.sku ?? null,
                  stock_qty: pv.stock_qty,
                  low_stock_threshold: pv.low_stock_threshold,
                })),
              }
            : undefined,
        },
        include: {
          category: true,
          images: { orderBy: { sort_order: "asc" } },
          variants: true,
          product_variants: { orderBy: { size: "asc" } },
        },
      });

      await invalidateProductCaches();

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "PRODUCT_CREATED",
        entity_type: "Product",
        entity_id: product.id,
        summary: `Created product "${product.name_en}" (${product.slug})`,
        after_json: { id: product.id, slug: product.slug, price_tk: product.price_tk },
        ip_address: getClientIp(req),
      });

      return res.status(201).json(product);
    } catch (err) {
      return next(err);
    }
  }
);

async function handleUpdateProduct(
  req: AdminAuthenticatedRequest,
  res: any,
  next: any
) {
    try {
      const { id } = req.params;
      const body = updateProductSchema.parse(req.body);

      const before = await prisma.product.findUnique({ where: { id } });
      if (!before) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Product not found" },
        });
      }

      const updated = await prisma.product.update({
        where: { id },
        data: {
          ...(body.slug !== undefined ? { slug: body.slug } : {}),
          ...(body.name_bn !== undefined ? { name_bn: body.name_bn } : {}),
          ...(body.name_en !== undefined ? { name_en: body.name_en } : {}),
          ...(body.category_id !== undefined ? { category_id: body.category_id } : {}),
          ...(body.fabric !== undefined ? { fabric: body.fabric } : {}),
          ...(body.price_tk !== undefined ? { price_tk: body.price_tk } : {}),
          ...(body.original_price_tk !== undefined
            ? { original_price_tk: body.original_price_tk }
            : {}),
          ...(body.discount_percent !== undefined
            ? { discount_percent: body.discount_percent }
            : {}),
          ...(body.description_bn !== undefined
            ? { description_bn: body.description_bn }
            : {}),
          ...(body.description_en !== undefined
            ? { description_en: body.description_en }
            : {}),
          ...(body.is_featured !== undefined ? { is_featured: body.is_featured } : {}),
          ...(body.is_winter !== undefined ? { is_winter: body.is_winter } : {}),
          ...(body.is_active !== undefined ? { is_active: body.is_active } : {}),
        },
        include: {
          category: true,
          images: { orderBy: { sort_order: "asc" } },
          variants: true,
          product_variants: { orderBy: { size: "asc" } },
        },
      });

      await invalidateProductCaches();

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "PRODUCT_UPDATED",
        entity_type: "Product",
        entity_id: updated.id,
        summary: `Updated product "${updated.name_en}" (${updated.slug})`,
        before_json: {
          name_en: before.name_en,
          price_tk: before.price_tk,
          is_active: before.is_active,
        },
        after_json: {
          name_en: updated.name_en,
          price_tk: updated.price_tk,
          is_active: updated.is_active,
        },
        ip_address: getClientIp(req),
      });

      return res.json(updated);
    } catch (err) {
      return next(err);
    }
  }

router.patch("/admin/products/:id", requireAdmin, requireOwner, handleUpdateProduct);
router.put("/admin/products/:id", requireAdmin, requireOwner, handleUpdateProduct);

router.delete(
  "/admin/products/:id",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const product = await prisma.product.findUnique({ where: { id } });
      if (!product) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Product not found" },
        });
      }

      const orderItemRefs = await prisma.orderItem.count({
        where: { product_id: id },
      });

      if (orderItemRefs > 0) {
        const deactivated = await prisma.product.update({
          where: { id },
          data: { is_active: false },
        });
        await invalidateProductCaches();

        await logAdminAudit({
          admin_user_id: req.admin?.id ?? null,
          admin_username: req.admin?.username || "unknown",
          action: "PRODUCT_SOFT_DEACTIVATED",
          entity_type: "Product",
          entity_id: id,
          summary: `Soft-deactivated product "${product.name_en}" because it is referenced by ${orderItemRefs} order item(s)`,
          before_json: { is_active: product.is_active },
          after_json: { is_active: false },
          ip_address: getClientIp(req),
        });

        return res.json({
          deleted: false,
          soft_deactivated: true,
          product: deactivated,
        });
      }

      await prisma.product.delete({ where: { id } });
      await invalidateProductCaches();

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "PRODUCT_DELETED",
        entity_type: "Product",
        entity_id: id,
        summary: `Deleted product "${product.name_en}" (${product.slug})`,
        before_json: { id: product.id, slug: product.slug, name_en: product.name_en },
        ip_address: getClientIp(req),
      });

      return res.json({ deleted: true, soft_deactivated: false });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  "/admin/products/:id/variants",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = createVariantSchema.parse(req.body);

      const product = await prisma.product.findUnique({ where: { id } });
      if (!product) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Product not found" },
        });
      }

      const variant = await prisma.productVariant.upsert({
        where: {
          product_id_size: {
            product_id: id,
            size: payload.size,
          },
        },
        update: {
          ...(payload.sku !== undefined ? { sku: payload.sku } : {}),
          stock_qty: payload.stock_qty,
          low_stock_threshold: payload.low_stock_threshold,
        },
        create: {
          product_id: id,
          size: payload.size,
          sku: payload.sku ?? null,
          stock_qty: payload.stock_qty,
          low_stock_threshold: payload.low_stock_threshold,
        },
      });

      await invalidateProductCaches();

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "VARIANT_UPSERTED",
        entity_type: "ProductVariant",
        entity_id: variant.id,
        summary: `Upserted variant ${variant.size} for "${product.name_en}" (stock: ${variant.stock_qty})`,
        after_json: variant as any,
        ip_address: getClientIp(req),
      });

      return res.status(201).json(variant);
    } catch (err) {
      return next(err);
    }
  }
);

router.patch(
  "/admin/variants/:id",
  requireAdmin,
  requireOwner,
  async (req: AdminAuthenticatedRequest, res, next) => {
    try {
      const { id } = req.params;
      const payload = updateVariantSchema.parse(req.body);

      const before = await prisma.productVariant.findUnique({
        where: { id },
        include: { product: { select: { name_en: true } } },
      });

      if (!before) {
        return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Variant not found" },
        });
      }

      const updated = await prisma.productVariant.update({
        where: { id },
        data: {
          ...(payload.size !== undefined ? { size: payload.size } : {}),
          ...(payload.sku !== undefined ? { sku: payload.sku } : {}),
          ...(payload.stock_qty !== undefined ? { stock_qty: payload.stock_qty } : {}),
          ...(payload.low_stock_threshold !== undefined
            ? { low_stock_threshold: payload.low_stock_threshold }
            : {}),
        },
      });

      await invalidateProductCaches();

      await logAdminAudit({
        admin_user_id: req.admin?.id ?? null,
        admin_username: req.admin?.username || "unknown",
        action: "VARIANT_UPDATED",
        entity_type: "ProductVariant",
        entity_id: updated.id,
        summary: `Updated variant ${updated.size} for "${before.product.name_en}" (stock: ${before.stock_qty} -> ${updated.stock_qty})`,
        before_json: {
          size: before.size,
          sku: before.sku,
          stock_qty: before.stock_qty,
          low_stock_threshold: before.low_stock_threshold,
        },
        after_json: {
          size: updated.size,
          sku: updated.sku,
          stock_qty: updated.stock_qty,
          low_stock_threshold: updated.low_stock_threshold,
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

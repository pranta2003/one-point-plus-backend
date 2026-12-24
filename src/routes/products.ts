import { Router } from "express";
import { prisma } from "../db";
import { adminAuthMiddleware } from "../middleware/admin";
import { z } from "zod";
import { getCache, setCache, clearCachePattern } from "../lib/redis";

const router = Router();

router.get("/products", async (req, res, next) => {
  try {
    const cacheKey = `products:${JSON.stringify(req.query)}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const { category, fabric, q, search, featured, winter, priced_only, sort } = req.query;

    const where: any = { is_active: true };

    if (category) {
      where.category = { slug: String(category) };
    }

    if (fabric) {
      where.fabric = String(fabric);
    }

    const searchTerm = search || q;
    if (searchTerm) {
      where.OR = [
        { name_bn: { contains: String(searchTerm), mode: "insensitive" } },
        { name_en: { contains: String(searchTerm), mode: "insensitive" } },
        { description_bn: { contains: String(searchTerm), mode: "insensitive" } },
      ];
    }

    if (featured === "true") {
      where.is_featured = true;
    }

    if (winter === "true") {
      where.is_winter = true;
    }

    if (priced_only === "true") {
      where.price_tk = { not: null };
    }

    let orderBy: any = { created_at: "desc" };
    if (sort === "price_asc") {
      orderBy = { price_tk: "asc" };
    } else if (sort === "price_desc") {
      orderBy = { price_tk: "desc" };
    } else if (sort === "newest") {
      orderBy = { created_at: "desc" };
    }

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        include: {
          category: true,
          images: { orderBy: { sort_order: "asc" } },
          variants: true,
        },
        orderBy,
      }),
      prisma.product.count({ where }),
    ]);

    const result = { items, total };
    await setCache(cacheKey, result, 60);

    return res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/products/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;
    const cacheKey = `product:slug:${slug}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const product = await prisma.product.findFirst({
      where: { slug, is_active: true },
      include: {
        category: true,
        images: { orderBy: { sort_order: "asc" } },
        variants: true,
      },
    });

    if (!product) {
      return res.status(404).json({
        error: {
          code: "NOT_FOUND",
          message: "পণ্যটি পাওয়া যায়নি (Product not found)",
        },
      });
    }

    await setCache(cacheKey, product, 60);
    return res.json(product);
  } catch (err) {
    next(err);
  }
});

// Admin Product Routes
const productSchema = z.object({
  slug: z.string(),
  name_bn: z.string(),
  name_en: z.string(),
  category_id: z.string(),
  fabric: z.string(),
  price_tk: z.number().nullable().optional(),
  original_price_tk: z.number().nullable().optional(),
  discount_percent: z.number().nullable().optional(),
  description_bn: z.string(),
  description_en: z.string().nullable().optional(),
  is_featured: z.boolean().optional(),
  is_winter: z.boolean().optional(),
  is_active: z.boolean().optional(),
  images: z.array(z.object({
    url: z.string(),
    alt_text: z.string(),
    sort_order: z.number().optional(),
    crop_position: z.string().nullable().optional(),
    zoom_scale: z.number().nullable().optional(),
  })).optional(),
  variants: z.array(z.object({
    colour: z.string(),
    colour_hex: z.string().nullable().optional(),
    size: z.string(),
    stock: z.number().nullable().optional(),
  })).optional(),
});

router.post("/admin/products", adminAuthMiddleware, async (req, res, next) => {
  try {
    const data = productSchema.parse(req.body);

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
        images: data.images ? {
          create: data.images.map((img, idx) => ({
            url: img.url,
            alt_text: img.alt_text,
            sort_order: img.sort_order ?? idx + 1,
            crop_position: img.crop_position ?? null,
            zoom_scale: img.zoom_scale ?? null,
          })),
        } : undefined,
        variants: data.variants ? {
          create: data.variants.map((v) => ({
            colour: v.colour,
            colour_hex: v.colour_hex ?? null,
            size: v.size,
            stock: v.stock ?? null,
          })),
        } : undefined,
      },
      include: {
        category: true,
        images: { orderBy: { sort_order: "asc" } },
        variants: true,
      },
    });

    await clearCachePattern("products:*");
    await clearCachePattern("product:*");

    return res.status(201).json(product);
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/products/:id", adminAuthMiddleware, async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body;

    const updated = await prisma.product.update({
      where: { id },
      data: {
        slug: body.slug,
        name_bn: body.name_bn,
        name_en: body.name_en,
        category_id: body.category_id,
        fabric: body.fabric,
        price_tk: body.price_tk !== undefined ? body.price_tk : undefined,
        original_price_tk: body.original_price_tk !== undefined ? body.original_price_tk : undefined,
        discount_percent: body.discount_percent !== undefined ? body.discount_percent : undefined,
        description_bn: body.description_bn,
        description_en: body.description_en,
        is_featured: body.is_featured,
        is_winter: body.is_winter,
        is_active: body.is_active,
      },
      include: {
        category: true,
        images: { orderBy: { sort_order: "asc" } },
        variants: true,
      },
    });

    await clearCachePattern("products:*");
    await clearCachePattern("product:*");

    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete("/admin/products/:id", adminAuthMiddleware, async (req, res, next) => {
  try {
    const { id } = req.params;
    await prisma.product.delete({ where: { id } });

    await clearCachePattern("products:*");
    await clearCachePattern("product:*");

    return res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;

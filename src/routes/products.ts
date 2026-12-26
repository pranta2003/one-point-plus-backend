import { Router } from "express";
import { prisma } from "../db";
import { getCache, setCache } from "../lib/redis";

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
          product_variants: { orderBy: { size: "asc" } },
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
        product_variants: { orderBy: { size: "asc" } },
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

export default router;

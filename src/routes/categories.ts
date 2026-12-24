import { Router } from "express";
import { prisma } from "../db";
import { getCache, setCache } from "../lib/redis";

const router = Router();

router.get("/categories", async (req, res, next) => {
  try {
    const cacheKey = "categories:all";
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const categories = await prisma.category.findMany({
      where: { is_active: true },
      orderBy: { sort_order: "asc" },
    });

    await setCache(cacheKey, categories, 60);
    return res.json(categories);
  } catch (err) {
    next(err);
  }
});

export default router;

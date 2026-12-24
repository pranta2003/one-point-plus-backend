import { Router } from "express";
import { prisma } from "../db";

const router = Router();

router.get("/categories", async (req, res, next) => {
  try {
    const categories = await prisma.category.findMany({
      where: { is_active: true },
      orderBy: { sort_order: "asc" },
    });
    return res.json(categories);
  } catch (err) {
    next(err);
  }
});

export default router;

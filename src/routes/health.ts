import { Router } from "express";
import { prisma } from "../db";

const router = Router();

router.get("/health", async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ ok: true, db: "connected" });
  } catch (error) {
    console.error("Health check DB error:", error);
    return res.status(500).json({ ok: false, db: "disconnected", error: String(error) });
  }
});

export default router;

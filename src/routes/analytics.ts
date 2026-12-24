import { Router } from "express";
import { prisma } from "../db";
import { adminAuthMiddleware } from "../middleware/admin";
import { z } from "zod";
import crypto from "crypto";

const router = Router();

const consentSchema = z.object({
  visitor_id: z.string().min(1),
  essential: z.boolean().default(true),
  analytics: z.boolean().default(false),
  marketing: z.boolean().default(false),
  locale: z.string().default("bn"),
});

router.post("/analytics/consent", async (req, res, next) => {
  try {
    const body = consentSchema.parse(req.body);

    const ip = req.ip || req.socket.remoteAddress || "127.0.0.1";
    const ip_hash = crypto.createHash("sha256").update(ip).digest("hex");
    const user_agent = req.headers["user-agent"] || null;

    const log = await prisma.consentLog.create({
      data: {
        visitor_id: body.visitor_id,
        essential: body.essential ?? true,
        analytics: body.analytics ?? false,
        marketing: body.marketing ?? false,
        locale: body.locale ?? "bn",
        user_agent,
        ip_hash,
      },
    });

    return res.json({ ok: true, id: log.id });
  } catch (err) {
    next(err);
  }
});

router.get("/admin/analytics/consent", adminAuthMiddleware, async (req, res, next) => {
  try {
    const [total, analyticsCount, marketingCount, recentLogs] = await Promise.all([
      prisma.consentLog.count(),
      prisma.consentLog.count({ where: { analytics: true } }),
      prisma.consentLog.count({ where: { marketing: true } }),
      prisma.consentLog.findMany({
        orderBy: { created_at: "desc" },
        take: 50,
      }),
    ]);

    return res.json({
      summary: {
        total_consents: total,
        analytics_opted_in: analyticsCount,
        marketing_opted_in: marketingCount,
      },
      recent: recentLogs,
    });
  } catch (err) {
    next(err);
  }
});

export default router;

import { Router } from "express";
import { prisma } from "../db";
import { adminAuthMiddleware } from "../middleware/admin";
import { z } from "zod";

const router = Router();

const subscriberSchema = z.object({
  contact: z.string().min(3, "সঠিক ইমেইল বা মোবাইল নম্বর দিন"),
  source: z.string().optional(),
});

router.post("/subscribers", async (req, res, next) => {
  try {
    const body = subscriberSchema.parse(req.body);
    const contactTrimmed = body.contact.trim();

    let channel: "email" | "whatsapp" = "email";
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const bdMobileRegex = /^01[3-9]\d{8}$/;

    if (emailRegex.test(contactTrimmed)) {
      channel = "email";
    } else if (bdMobileRegex.test(contactTrimmed)) {
      channel = "whatsapp";
    } else {
      return res.status(400).json({
        error: {
          code: "INVALID_CONTACT",
          message: "সঠিক ইমেইল বা ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01712345678 বা example@email.com)",
        },
      });
    }

    const source = body.source || "footer";

    await prisma.subscriber.upsert({
      where: { contact: contactTrimmed },
      update: { channel, source },
      create: {
        contact: contactTrimmed,
        channel,
        source,
      },
    });

    return res.json({ ok: true, subscribed: true });
  } catch (err) {
    next(err);
  }
});

router.get("/admin/subscribers", adminAuthMiddleware, async (req, res, next) => {
  try {
    const subscribers = await prisma.subscriber.findMany({
      orderBy: { created_at: "desc" },
    });
    return res.json(subscribers);
  } catch (err) {
    next(err);
  }
});

export default router;

import { Router } from "express";
import { prisma } from "../db";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import { adminAuthMiddleware } from "../middleware/admin";
import { z } from "zod";

const router = Router();

const createMessageSchema = z.object({
  sender_name: z.string().min(2, "নাম লিখুন"),
  sender_contact: z.string().min(3, "যোগাযোগের মাধ্যম (ইমেইল বা মোবাইল) দিন"),
  subject: z.string().optional().nullable(),
  message: z.string().min(2, "মেসেজ লিখুন"),
  user_id: z.string().optional().nullable(),
});

const adminReplySchema = z.object({
  admin_reply: z.string().min(1, "রিপ্লাই লিখুন"),
  status: z.enum(["open", "replied", "closed"]).optional(),
});

router.post("/messages", async (req, res, next) => {
  try {
    const payload = createMessageSchema.parse(req.body);

    const supportMsg = await prisma.supportMessage.create({
      data: {
        sender_name: payload.sender_name,
        sender_contact: payload.sender_contact,
        subject: payload.subject || null,
        message: payload.message,
        user_id: payload.user_id || null,
        status: "open",
      },
    });

    return res.status(201).json(supportMsg);
  } catch (err) {
    next(err);
  }
});

router.get("/messages/my", authMiddleware, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    const email = req.user?.email;
    const mobile = req.user?.mobile;

    const messages = await prisma.supportMessage.findMany({
      where: {
        OR: [
          ...(userId ? [{ user_id: userId }] : []),
          ...(email ? [{ sender_contact: email }] : []),
          ...(mobile ? [{ sender_contact: mobile }] : []),
        ],
      },
      orderBy: { created_at: "desc" },
    });

    return res.json(messages);
  } catch (err) {
    next(err);
  }
});

router.get("/admin/messages", adminAuthMiddleware, async (req, res, next) => {
  try {
    const { status } = req.query;
    const where: any = {};
    if (status) {
      where.status = status;
    }

    const messages = await prisma.supportMessage.findMany({
      where,
      orderBy: { created_at: "desc" },
    });

    return res.json(messages);
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/messages/:id/reply", adminAuthMiddleware, async (req, res, next) => {
  try {
    const { id } = req.params;
    const payload = adminReplySchema.parse(req.body);

    const updated = await prisma.supportMessage.update({
      where: { id },
      data: {
        admin_reply: payload.admin_reply,
        status: payload.status || "replied",
      },
    });

    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;

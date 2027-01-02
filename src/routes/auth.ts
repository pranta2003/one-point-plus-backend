import { Router } from "express";
import { prisma } from "../db";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import bcryptjs from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { verifyIdTokenIfConfigured } from "../lib/firebaseAdmin";
import { validateAvatarUrl } from "../lib/avatar";
import { normalizeBdPhone, isValidBdPhone } from "../lib/phone";
import { getClientIp } from "../lib/adminAuth";
import { isTurnstileEnabled, verifyTurnstileToken } from "../lib/turnstile";
import { customerAuthLimiter } from "../middleware/security";

const router = Router();

const ADMIN_PORTAL_BLOCK_MESSAGE = "This email cannot be used on the customer portal";
const CUSTOMER_TURNSTILE_ERROR =
  "Security verification failed. Please wait for the check to complete or continue with Google.";

async function isAdminEmail(emailOrIdentifier: string | null | undefined): Promise<boolean> {
  if (!emailOrIdentifier) return false;
  const trimmed = emailOrIdentifier.trim();
  if (!trimmed) return false;
  const admin = await prisma.adminUser.findFirst({
    where: {
      username: {
        equals: trimmed,
        mode: "insensitive",
      },
    },
    select: { id: true },
  });
  return Boolean(admin);
}

const optionalBdMobileSchema = z
  .string()
  .transform((val) => (val.trim() ? normalizeBdPhone(val) : ""))
  .refine((val) => val === "" || isValidBdPhone(val), {
    message: "সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন",
  })
  .transform((val) => (val === "" ? null : val))
  .optional()
  .nullable();

const registerSchema = z.object({
  full_name: z.string().min(2, "পূর্ণ নাম কমপক্ষে ২ অক্ষরের হতে হবে"),
  email: z.string().email("সঠিক ইমেইল দিন").optional().nullable(),
  mobile: optionalBdMobileSchema,
  password: z.string().min(6, "পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে"),
  address: z.string().optional().nullable(),
  district: z.string().optional().nullable(),
  turnstileToken: z.string().optional(),
  turnstile_token: z.string().optional(),
}).refine(data => data.email || data.mobile, {
  message: "ইমেইল অথবা মোবাইল নম্বর প্রদান করা বাধ্যতামূলক",
  path: ["mobile"],
});

const loginSchema = z.object({
  identifier: z.string().min(2, "ইমেইল বা মোবাইল দিন"),
  password: z.string().min(1, "পাসওয়ার্ড দিন"),
  turnstileToken: z.string().optional(),
  turnstile_token: z.string().optional(),
});

const updateProfileSchema = z.object({
  full_name: z.string().min(2).optional(),
  email: z.string().email().optional().nullable(),
  mobile: optionalBdMobileSchema,
  address: z.string().optional().nullable(),
  district: z.string().optional().nullable(),
  password: z.string().min(6).optional(),
  avatar_url: z.union([z.string(), z.null()]).optional(),
});

const JWT_SECRET = process.env.JWT_SECRET || "fallback-jwt-secret-key-opp";

// Public, non-sensitive security config for customer auth (cache-friendly)
router.get("/auth/security-config", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.json({
    turnstileEnabled: isTurnstileEnabled(),
  });
});

router.post("/auth/register", customerAuthLimiter, async (req, res, next) => {
  try {
    if (isTurnstileEnabled()) {
      const rawToken =
        typeof req.body?.turnstileToken === "string"
          ? req.body.turnstileToken
          : typeof req.body?.turnstile_token === "string"
            ? req.body.turnstile_token
            : "";
      const verified = await verifyTurnstileToken(rawToken, getClientIp(req));
      if (!verified) {
        return res.status(403).json({
          code: "TURNSTILE_FAILED",
          error: CUSTOMER_TURNSTILE_ERROR,
        });
      }
    }

    const payload = registerSchema.parse(req.body);
    const normalizedEmail = payload.email ? payload.email.trim().toLowerCase() : null;

    if (normalizedEmail && (await isAdminEmail(normalizedEmail))) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN_EMAIL",
          message: ADMIN_PORTAL_BLOCK_MESSAGE,
        },
      });
    }

    if (normalizedEmail) {
      const existingEmail = await prisma.user.findFirst({
        where: { email: { equals: normalizedEmail, mode: "insensitive" } },
      });
      if (existingEmail) {
        return res.status(400).json({ error: { code: "EMAIL_EXISTS", message: "এই ইমেইল দিয়ে ইতিপূর্বে অ্যাকাউন্ট খোলা হয়েছে" } });
      }
    }
    if (payload.mobile) {
      const existingMobile = await prisma.user.findUnique({ where: { mobile: payload.mobile } });
      if (existingMobile) {
        return res.status(400).json({ error: { code: "MOBILE_EXISTS", message: "এই মোবাইল নম্বর দিয়ে ইতিপূর্বে অ্যাকাউন্ট খোলা হয়েছে" } });
      }
    }

    const password_hash = await bcryptjs.hash(payload.password, 10);

    const user = await prisma.user.create({
      data: {
        full_name: payload.full_name,
        email: normalizedEmail,
        mobile: payload.mobile || null,
        password_hash,
        address: payload.address || null,
        district: payload.district || null,
      },
    });

    const token = jwt.sign(
      { id: user.id, email: user.email, mobile: user.mobile },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    const { password_hash: _, ...userProfile } = user;
    return res.status(201).json({ token, user: userProfile });
  } catch (err) {
    next(err);
  }
});

router.post("/auth/login", customerAuthLimiter, async (req, res, next) => {
  try {
    if (isTurnstileEnabled()) {
      const rawToken =
        typeof req.body?.turnstileToken === "string"
          ? req.body.turnstileToken
          : typeof req.body?.turnstile_token === "string"
            ? req.body.turnstile_token
            : "";
      const verified = await verifyTurnstileToken(rawToken, getClientIp(req));
      if (!verified) {
        return res.status(403).json({
          code: "TURNSTILE_FAILED",
          error: CUSTOMER_TURNSTILE_ERROR,
        });
      }
    }

    const payload = loginSchema.parse(req.body);
    const identifier = payload.identifier.trim();

    if (await isAdminEmail(identifier)) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN_EMAIL",
          message: ADMIN_PORTAL_BLOCK_MESSAGE,
        },
      });
    }

    const normalizedMobile = normalizeBdPhone(identifier);
    const orClauses: any[] = [
      { email: { equals: identifier, mode: "insensitive" } },
      { mobile: identifier },
    ];
    if (normalizedMobile !== identifier && isValidBdPhone(normalizedMobile)) {
      orClauses.push({ mobile: normalizedMobile });
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: orClauses,
      },
    });

    if (!user) {
      return res.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "ব্যবহারকারী পাওয়া যায়নি বা ভুল তথ্য" } });
    }

    if (!user.password_hash) {
      return res.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "পাসওয়ার্ড অথবা ফাইব্রেস্ট ইডটিকে প্রমাণ করতে হবে" } });
    }

    const isPasswordValid = await bcryptjs.compare(payload.password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "পাসওয়ার্ড ভুল হয়েছে" } });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, mobile: user.mobile },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    const { password_hash: _, ...userProfile } = user;
    return res.json({ token, user: userProfile });
  } catch (err) {
    next(err);
  }
});

router.get("/auth/me", authMiddleware, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "ব্যবহারকারী পাওয়া যায়নি" } });
    }

    const orderOrClauses: any[] = [{ user_id: user.id }];
    if (user.mobile) {
      orderOrClauses.push({ mobile: user.mobile });
    }
    const orders = await prisma.order.findMany({
      where: { OR: orderOrClauses },
      include: { items: true },
      orderBy: { created_at: "desc" },
    });

    const { password_hash: _, ...userProfile } = user;
    return res.json({ user: userProfile, orders });
  } catch (err) {
    next(err);
  }
});

router.patch("/auth/me", authMiddleware, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    const payload = updateProfileSchema.parse(req.body);

    const updateData: any = {};
    if (payload.full_name !== undefined) updateData.full_name = payload.full_name;
    if (payload.address !== undefined) updateData.address = payload.address;
    if (payload.district !== undefined) updateData.district = payload.district;

    if (payload.email !== undefined) {
      if (payload.email) {
        const existing = await prisma.user.findUnique({ where: { email: payload.email } });
        if (existing && existing.id !== userId) {
          return res.status(400).json({ error: { code: "EMAIL_EXISTS", message: "এই ইমেইল অন্য অ্যাকাউন্টে ব্যবহৃত হচ্ছে" } });
        }
      }
      updateData.email = payload.email;
    }

    if (payload.mobile !== undefined) {
      if (payload.mobile) {
        const existing = await prisma.user.findUnique({ where: { mobile: payload.mobile } });
        if (existing && existing.id !== userId) {
          return res.status(400).json({ error: { code: "MOBILE_EXISTS", message: "এই মোবাইল নম্বর অন্য অ্যাকাউন্টে ব্যবহৃত হচ্ছে" } });
        }
      }
      updateData.mobile = payload.mobile;
    }

    if (payload.password) {
      updateData.password_hash = await bcryptjs.hash(payload.password, 10);
    }

    if (payload.avatar_url !== undefined) {
      const avatarCheck = validateAvatarUrl(payload.avatar_url);
      if (!avatarCheck.ok) {
        return res.status(avatarCheck.statusCode).json({
          error: { code: avatarCheck.code, message: avatarCheck.message },
        });
      }
      updateData.avatar_url = avatarCheck.value;
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: updateData,
    });

    let orders: any[] = [];
    if (updatedUser.mobile) {
      orders = await prisma.order.findMany({
        where: { mobile: updatedUser.mobile },
        include: { items: true },
        orderBy: { created_at: "desc" },
      });
    }

    const { password_hash: _, ...userProfile } = updatedUser;
    return res.json({ user: userProfile, orders });
  } catch (err) {
    next(err);
  }
});

router.delete("/auth/me/avatar", authMiddleware, async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.user?.id;
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { avatar_url: null },
    });

    let orders: any[] = [];
    if (updatedUser.mobile) {
      orders = await prisma.order.findMany({
        where: { mobile: updatedUser.mobile },
        include: { items: true },
        orderBy: { created_at: "desc" },
      });
    }

    const { password_hash: _, ...userProfile } = updatedUser;
    return res.json({ user: userProfile, orders });
  } catch (err) {
    next(err);
  }
});

const handleFirebaseGoogleAuth: import("express").RequestHandler = async (req, res, next) => {
  try {
    const { idToken } = req.body || {};
    if (!idToken || typeof idToken !== "string") {
      return res.status(400).json({ error: { code: "MISSING_ID_TOKEN", message: "idToken is required" } });
    }

    const verification = await verifyIdTokenIfConfigured(idToken);

    if (verification.status === "not_configured") {
      return res.status(503).json({
        error: {
          code: "FIREBASE_NOT_CONFIGURED",
          message: "Firebase environment variables are not configured (FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID)",
        },
      });
    }

    if (verification.status !== "ok") {
      return res.status(401).json({
        error: { code: "INVALID_ID_TOKEN", message: "Invalid or expired Firebase ID token" },
      });
    }

    const firebaseUid = verification.decoded.uid;
    const email = verification.decoded.email || null;
    if (email && (await isAdminEmail(email))) {
      return res.status(403).json({
        error: {
          code: "FORBIDDEN_EMAIL",
          message: ADMIN_PORTAL_BLOCK_MESSAGE,
        },
      });
    }
    const full_name = verification.decoded.name || email || firebaseUid;
    const rawPicture = verification.decoded.picture;
    const pictureCheck = rawPicture ? validateAvatarUrl(rawPicture) : null;
    const googlePicture = pictureCheck && pictureCheck.ok ? pictureCheck.value : null;

    const orConditions: Array<{ firebase_uid?: string; email?: string }> = [
      { firebase_uid: firebaseUid },
    ];
    if (email) {
      orConditions.push({ email });
    }

    let user = await prisma.user.findFirst({
      where: {
        OR: orConditions,
      },
    });

    if (!user) {
      user = await prisma.user.create({
        data: {
          full_name,
          email,
          firebase_uid: firebaseUid,
          auth_provider: "google",
          avatar_url: googlePicture,
        },
      });
    } else {
      const patch: Record<string, any> = {};
      if (!user.firebase_uid) {
        patch.firebase_uid = firebaseUid;
      }
      if (!user.avatar_url && googlePicture) {
        patch.avatar_url = googlePicture;
      }
      if (!user.email && email) {
        patch.email = email;
      }
      if (!user.full_name && full_name) {
        patch.full_name = full_name;
      }
      if (Object.keys(patch).length > 0) {
        user = await prisma.user.update({
          where: { id: user.id },
          data: patch,
        });
      }
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, mobile: user.mobile },
      JWT_SECRET,
      { expiresIn: "7d" }
    );

    const { password_hash: _, ...userProfile } = user;
    return res.json({ token, user: userProfile });
  } catch (err) {
    next(err);
  }
};

router.post("/auth/google", handleFirebaseGoogleAuth);
router.post("/auth/firebase", handleFirebaseGoogleAuth);

export default router;

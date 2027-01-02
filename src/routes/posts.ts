import { Router } from "express";
import { prisma } from "../db";
import { requireAdmin, requireOwner } from "../lib/adminAuth";
import { z } from "zod";

const router = Router();

router.get("/posts", async (req, res, next) => {
  try {
    const { type, fabric } = req.query;
    const where: any = {};

    if (type) {
      where.type = String(type);
    }
    if (fabric) {
      where.fabric_tag = String(fabric);
    }

    const posts = await prisma.post.findMany({
      where,
      orderBy: { published_at: "desc" },
    });

    return res.json(posts);
  } catch (err) {
    next(err);
  }
});

router.get("/posts/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;
    const post = await prisma.post.findUnique({
      where: { slug },
    });

    if (!post) {
      return postSchemaOr404(res);
    }

    return res.json(post);
  } catch (err) {
    next(err);
  }
});

function postSchemaOr404(res: any) {
  return res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "পোস্টটি পাওয়া যায়নি (Post not found)",
    },
  });
}

const postPayloadSchema = z.object({
  slug: z.string(),
  title_bn: z.string(),
  title_en: z.string().nullable().optional(),
  body_bn: z.string(),
  body_en: z.string().nullable().optional(),
  type: z.enum(["selling", "review", "marketing"]),
  fabric_tag: z.string().nullable().optional(),
  season_tag: z.string().nullable().optional(),
  cover_image_url: z.string().nullable().optional(),
  published_at: z.string().optional(),
});

router.post("/admin/posts", requireAdmin, requireOwner, async (req, res, next) => {
  try {
    const data = postPayloadSchema.parse(req.body);
    const post = await prisma.post.create({
      data: {
        slug: data.slug,
        title_bn: data.title_bn,
        title_en: data.title_en ?? null,
        body_bn: data.body_bn,
        body_en: data.body_en ?? null,
        type: data.type,
        fabric_tag: data.fabric_tag ?? null,
        season_tag: data.season_tag ?? null,
        cover_image_url: data.cover_image_url ?? null,
        published_at: data.published_at ? new Date(data.published_at) : new Date(),
      },
    });
    return res.status(201).json(post);
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/posts/:id", requireAdmin, requireOwner, async (req, res, next) => {
  try {
    const { id } = req.params;
    const body = req.body;

    const updated = await prisma.post.update({
      where: { id },
      data: {
        slug: body.slug,
        title_bn: body.title_bn,
        title_en: body.title_en,
        body_bn: body.body_bn,
        body_en: body.body_en,
        type: body.type,
        fabric_tag: body.fabric_tag,
        season_tag: body.season_tag,
        cover_image_url: body.cover_image_url,
        published_at: body.published_at ? new Date(body.published_at) : undefined,
      },
    });

    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete("/admin/posts/:id", requireAdmin, requireOwner, async (req, res, next) => {
  try {
    const { id } = req.params;
    await prisma.post.delete({ where: { id } });
    return res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;

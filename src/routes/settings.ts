import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { getCacheWithMeta, setCache, delCache } from "../lib/redis";
import {
  requireAdmin,
  requireOwner,
  AdminAuthenticatedRequest,
  getClientIp,
  logAdminAudit,
} from "../lib/adminAuth";

const router = Router();
const PUBLIC_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";

export async function getStoreSettingsRow() {
  let row = await prisma.storeSetting.findUnique({ where: { id: "default" } });
  if (!row) {
    row = await prisma.storeSetting.create({
      data: {
        id: "default",
        delivery_inside_dhaka: 80,
        delivery_outside_dhaka: 120,
        cod_enabled: true,
        announcement_en:
          "Panjabi & Winter Offer — 20% Off · Free Nationwide Panjabi Delivery",
        announcement_bn:
          "পাঞ্জাবি ও শীতকালীন অফার — ২০% ছাড় · পাঞ্জাবিতে সারা বাংলাদেশে ফ্রি ডেলিভারি",
        default_low_stock: 5,
      },
    });
  }
  return row;
}

async function getLegacySettingsObject(): Promise<{ value: any; hit: boolean }> {
  const cacheKey = "settings:all";
  const cached = await getCacheWithMeta(cacheKey);
  if (cached.hit && cached.value) return { value: cached.value, hit: true };

  const [storeSetting, rows] = await Promise.all([
    getStoreSettingsRow(),
    prisma.siteSetting.findMany(),
  ]);

  const map: Record<string, string> = {};
  rows.forEach((r) => {
    map[r.key] = r.value;
  });

  const settings = {
    brand_name: map["brand_name"] || "One Point Plus",
    facebook_page_id: map["facebook_page_id"] || "1571746892679063",
    facebook_page_url:
      map["facebook_page_url"] || "https://www.facebook.com/profile.php?id=1571746892679063",
    delivery_inside_dhaka_tk: storeSetting.delivery_inside_dhaka,
    delivery_outside_dhaka_tk: storeSetting.delivery_outside_dhaka,
    inside_dhaka_charge: storeSetting.delivery_inside_dhaka,
    outside_dhaka_charge: storeSetting.delivery_outside_dhaka,
    cod_enabled: storeSetting.cod_enabled,
    announcement_bar_bn: storeSetting.announcement_bn,
    announcement_en: storeSetting.announcement_en,
    announcement_bn: storeSetting.announcement_bn,
    active_season: (map["active_season"] as any) || "winter",
    contact_phone: storeSetting.support_phone || map["contact_phone"] || null,
    support_phone: storeSetting.support_phone || map["contact_phone"] || null,
    support_email: storeSetting.support_email || null,
    whatsapp_number: map["whatsapp_number"] || null,
    shop_address: map["shop_address"] || null,
  };

  void setCache(cacheKey, settings, 60);
  return { value: settings, hit: false };
}

router.get("/settings/public", async (_req, res, next) => {
  try {
    const cacheKey = "settings:public";
    const cached = await getCacheWithMeta(cacheKey);
    res.setHeader("Cache-Control", PUBLIC_CACHE_CONTROL);
    if (cached.hit && cached.value) {
      res.setHeader("X-Cache", "HIT");
      return res.json(cached.value);
    }

    const s = await getStoreSettingsRow();
    const publicSettings = {
      delivery_inside_dhaka: s.delivery_inside_dhaka,
      delivery_outside_dhaka: s.delivery_outside_dhaka,
      cod_enabled: s.cod_enabled,
      announcement_en: s.announcement_en,
      announcement_bn: s.announcement_bn,
      support_phone: s.support_phone,
      support_email: s.support_email,
    };

    void setCache(cacheKey, publicSettings, 60);
    res.setHeader("X-Cache", "MISS");
    return res.json(publicSettings);
  } catch (err) {
    return next(err);
  }
});

router.get("/settings", async (_req, res, next) => {
  try {
    const { value, hit } = await getLegacySettingsObject();
    res.setHeader("Cache-Control", PUBLIC_CACHE_CONTROL);
    res.setHeader("X-Cache", hit ? "HIT" : "MISS");
    return res.json(value);
  } catch (err) {
    return next(err);
  }
});

const updateStoreSettingsSchema = z.object({
  delivery_inside_dhaka: z.number().int().min(0).max(5000).optional(),
  delivery_outside_dhaka: z.number().int().min(0).max(5000).optional(),
  cod_enabled: z.boolean().optional(),
  announcement_en: z.string().min(1).max(500).optional(),
  announcement_bn: z.string().min(1).max(500).optional(),
  support_phone: z.string().max(40).nullable().optional(),
  support_email: z.string().email().nullable().optional().or(z.literal("")),
  default_low_stock: z.number().int().min(0).max(1000).optional(),
});

router.get("/admin/settings", requireAdmin, async (_req, res, next) => {
  try {
    const settings = await getStoreSettingsRow();
    return res.json(settings);
  } catch (err) {
    return next(err);
  }
});

async function handleUpdateStoreSettings(
  req: AdminAuthenticatedRequest,
  res: any,
  next: any
) {
  try {
    const payload = updateStoreSettingsSchema.parse(req.body);
    const before = await getStoreSettingsRow();

    const updated = await prisma.storeSetting.update({
      where: { id: "default" },
      data: {
        ...(payload.delivery_inside_dhaka !== undefined
          ? { delivery_inside_dhaka: payload.delivery_inside_dhaka }
          : {}),
        ...(payload.delivery_outside_dhaka !== undefined
          ? { delivery_outside_dhaka: payload.delivery_outside_dhaka }
          : {}),
        ...(payload.cod_enabled !== undefined ? { cod_enabled: payload.cod_enabled } : {}),
        ...(payload.announcement_en !== undefined
          ? { announcement_en: payload.announcement_en }
          : {}),
        ...(payload.announcement_bn !== undefined
          ? { announcement_bn: payload.announcement_bn }
          : {}),
        ...(payload.support_phone !== undefined
          ? { support_phone: payload.support_phone || null }
          : {}),
        ...(payload.support_email !== undefined
          ? { support_email: payload.support_email || null }
          : {}),
        ...(payload.default_low_stock !== undefined
          ? { default_low_stock: payload.default_low_stock }
          : {}),
      },
    });

    await delCache("settings:public");
    await delCache("settings:all");

    await logAdminAudit({
      admin_user_id: req.admin?.id ?? null,
      admin_username: req.admin?.username || "unknown",
      action: "SETTINGS_UPDATED",
      entity_type: "StoreSetting",
      entity_id: "default",
      summary: "Updated store settings",
      before_json: before as any,
      after_json: updated as any,
      ip_address: getClientIp(req),
    });

    return res.json(updated);
  } catch (err) {
    return next(err);
  }
}

router.patch("/admin/settings", requireAdmin, requireOwner, handleUpdateStoreSettings);
router.put("/admin/settings", requireAdmin, requireOwner, handleUpdateStoreSettings);
router.patch("/settings", requireAdmin, requireOwner, handleUpdateStoreSettings);
router.put("/settings", requireAdmin, requireOwner, handleUpdateStoreSettings);

export default router;

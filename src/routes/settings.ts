import { Router } from "express";
import { prisma } from "../db";
import { adminAuthMiddleware } from "../middleware/admin";
import { getCache, setCache, delCache } from "../lib/redis";

const router = Router();

async function getSettingsObject() {
  const cacheKey = "settings:all";
  const cached = await getCache(cacheKey);
  if (cached) {
    return cached;
  }

  const rows = await prisma.siteSetting.findMany();
  const map: Record<string, string> = {};
  rows.forEach((r) => {
    map[r.key] = r.value;
  });

  const settings = {
    brand_name: map["brand_name"] || "One Point Plus",
    facebook_page_id: map["facebook_page_id"] || "1571746892679063",
    facebook_page_url: map["facebook_page_url"] || "https://www.facebook.com/profile.php?id=1571746892679063",
    delivery_inside_dhaka_tk: Number(map["delivery_inside_dhaka_tk"] || 80),
    delivery_outside_dhaka_tk: Number(map["delivery_outside_dhaka_tk"] || 120),
    inside_dhaka_charge: Number(map["delivery_inside_dhaka_tk"] || 80),
    outside_dhaka_charge: Number(map["delivery_outside_dhaka_tk"] || 120),
    announcement_bar_bn: map["announcement_bar_bn"] || "সারা দেশে ক্যাশ অন ডেলিভারি · ঢাকার ভিতরে ৮০ টাকা · বাইরে ১২০ টাকা",
    active_season: (map["active_season"] as any) || "winter",
    contact_phone: map["contact_phone"] || null,
    whatsapp_number: map["whatsapp_number"] || null,
    shop_address: map["shop_address"] || null,
  };

  await setCache(cacheKey, settings, 60);
  return settings;
}

router.get("/settings", async (req, res, next) => {
  try {
    const settings = await getSettingsObject();
    return res.json(settings);
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/settings", adminAuthMiddleware, async (req, res, next) => {
  try {
    const body = req.body;
    for (const [key, value] of Object.entries(body)) {
      if (value !== undefined) {
        await prisma.siteSetting.upsert({
          where: { key },
          update: { value: String(value) },
          create: { key, value: String(value) },
        });
      }
    }
    await delCache("settings:all");
    const updated = await getSettingsObject();
    return res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;

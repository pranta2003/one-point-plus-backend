import dotenv from "dotenv";
dotenv.config();

import { prisma } from "../db";

const MENS_SIZES = ["S", "M", "L", "XL", "XXL"];
const BABY_SIZES = ["0-6M", "6-12M", "1-2Y", "2-4Y"];

function buildSku(slug: string, size: string, index: number): string {
  const cleanSlug = slug.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8) || `P${index}`;
  const cleanSize = size.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return `OPP-${cleanSlug}-${cleanSize}-${String(index).padStart(2, "0")}`;
}

async function main() {
  // 1. Seed default StoreSetting idempotently
  const siteSettings = await prisma.siteSetting.findMany();
  const map: Record<string, string> = {};
  for (const row of siteSettings) {
    map[row.key] = row.value;
  }

  const insideDhaka = Number(map["delivery_inside_dhaka_tk"] || 80) || 80;
  const outsideDhaka = Number(map["delivery_outside_dhaka_tk"] || 120) || 120;

  await prisma.storeSetting.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      delivery_inside_dhaka: insideDhaka,
      delivery_outside_dhaka: outsideDhaka,
      cod_enabled: true,
      announcement_en:
        "Cash on Delivery nationwide · Inside Dhaka 80 Tk · Outside Dhaka 120 Tk",
      announcement_bn:
        map["announcement_bar_bn"] ||
        "সারা দেশে ক্যাশ অন ডেলিভারি · ঢাকার ভিতরে ৮০ টাকা · বাইরে ১২০ টাকা",
      support_phone: map["contact_phone"] || null,
      support_email: null,
      default_low_stock: 5,
    },
  });

  console.log("Default StoreSetting verified/seeded.");

  // 2. Seed ProductVariant rows idempotently for all existing products
  const products = await prisma.product.findMany({
    include: { category: true },
    orderBy: { created_at: "asc" },
  });

  let createdCount = 0;
  for (let i = 0; i < products.length; i++) {
    const product = products[i];
    const catSlug = (product.category?.slug || "").toLowerCase();
    const catName = (product.category?.name_en || "").toLowerCase();
    const prodName = (product.name_en || "").toLowerCase();
    const isBaby =
      catSlug.includes("baby") || catName.includes("baby") || prodName.includes("baby");
    const sizes = isBaby ? BABY_SIZES : MENS_SIZES;

    for (const size of sizes) {
      const existing = await prisma.productVariant.findUnique({
        where: {
          product_id_size: {
            product_id: product.id,
            size,
          },
        },
      });

      if (!existing) {
        const sku = buildSku(product.slug, size, i + 1);
        await prisma.productVariant.create({
          data: {
            product_id: product.id,
            size,
            sku,
            stock_qty: 20,
            low_stock_threshold: 5,
          },
        });
        createdCount++;
      }
    }
  }

  console.log(
    `ProductVariant seeding complete. Checked ${products.length} products, created ${createdCount} new variants.`
  );
}

main()
  .catch((err) => {
    console.error("Failed to seed business data:", err?.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

import dotenv from "dotenv";
dotenv.config();

import Redis from "ioredis";
import { prisma } from "../db";

export const PANJABI_SIZES = ["S", "M", "L", "XL", "XXL"] as const;

export interface PanjabiSeedItem {
  id: string;
  slug: string;
  name_bn: string;
  name_en: string;
  fabric: string;
  price_tk: number;
  original_price_tk: number;
  discount_percent: number;
  description_bn: string;
  description_en: string;
  images: Array<{ url: string; alt_text: string; crop_position?: string }>;
  colors: Array<{ name: string; hex: string }>;
}

export const PANJABI_PRODUCTS: PanjabiSeedItem[] = [
  {
    id: "prod-kashmir-embroidered-panjabi",
    slug: "kashmir-embroidered-panjabi",
    name_bn: "কাশ্মীর প্রিমিয়াম এমব্রয়ডারি পাঞ্জাবি",
    name_en: "Kashmir Premium Embroidered Panjabi",
    fabric: "Cotton",
    price_tk: 1250,
    original_price_tk: 1560,
    discount_percent: 20,
    description_bn:
      "ঈদ, উৎসব ও বিশেষ দাওয়াতের জন্য সূক্ষ্ম কাশ্মীরি এমব্রয়ডারি কাজ করা প্রিমিয়াম কটন পাঞ্জাবি। অলিভ গ্রিন ও রয়্যাল ব্লু—দুটি অভিজাত রঙে পাওয়া যাচ্ছে। ডেলিভারির আগে প্রতিটি পিস কোয়ালিটি চেক করা হয়।",
    description_en:
      "Fine Kashmir-style embroidered premium cotton Panjabi tailored for festive occasions and gatherings. Available in Olive Green and Royal Blue, quality-checked before dispatch.",
    images: [
      {
        url: "/images/panjabi/panjabi-1-olive-main.webp",
        alt_text: "Kashmir Premium Embroidered Panjabi - Olive Green Front",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-1-olive-angle.webp",
        alt_text: "Kashmir Premium Embroidered Panjabi - Olive Green Detail",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-1-blue-main.webp",
        alt_text: "Kashmir Premium Embroidered Panjabi - Royal Blue Front",
        crop_position: "object-top",
      },
    ],
    colors: [
      { name: "Olive Green", hex: "#556B2F" },
      { name: "Royal Blue", hex: "#1E40AF" },
    ],
  },
  {
    id: "prod-royal-mint-embroidered-panjabi",
    slug: "royal-mint-embroidered-panjabi",
    name_bn: "রয়্যাল মিন্ট গ্রিন এমব্রয়ডারি পাঞ্জাবি",
    name_en: "Royal Mint Green Embroidered Panjabi",
    fabric: "Cotton",
    price_tk: 1250,
    original_price_tk: 1560,
    discount_percent: 20,
    description_bn:
      "স্নিগ্ধ মিন্ট গ্রিন শেডে নিখুঁত এমব্রয়ডারি প্লেকেট ও আরামদায়ক প্রিমিয়াম কটন কাপড়ের পাঞ্জাবি। গরম ও উৎসব উভয় সময়েই সারাদিন আরামদায়ক ফিট।",
    description_en:
      "Refined Royal Mint Green embroidered Panjabi crafted from breathable premium cotton with intricate placket detailing for all-day festive comfort.",
    images: [
      {
        url: "/images/panjabi/panjabi-2-mint-main.webp",
        alt_text: "Royal Mint Green Embroidered Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-2-mint-angle.webp",
        alt_text: "Royal Mint Green Embroidered Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
  {
    id: "prod-royal-white-embroidered-panjabi",
    slug: "royal-white-embroidered-panjabi",
    name_bn: "রয়্যাল হোয়াইট এমব্রয়ডারি পাঞ্জাবি",
    name_en: "Royal White Embroidered Panjabi",
    fabric: "Cotton",
    price_tk: 1250,
    original_price_tk: 1560,
    discount_percent: 20,
    description_bn:
      "অভিজাত সাদা রঙে সূক্ষ্ম এমব্রয়ডারি করা ক্লাসিক রয়্যাল পাঞ্জাবি। জুম্মা, ঈদ ও পারিবারিক যেকোনো অনুষ্ঠানে মার্জিত উপস্থিতির জন্য সেরা পছন্দ।",
    description_en:
      "Timeless Royal White embroidered Panjabi in crisp breathable cotton—tailored for Eid, Jummah, and formal family celebrations.",
    images: [
      {
        url: "/images/panjabi/panjabi-3-white-main.webp",
        alt_text: "Royal White Embroidered Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-3-white-angle.webp",
        alt_text: "Royal White Embroidered Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
  {
    id: "prod-royal-grey-geometric-panjabi",
    slug: "royal-grey-geometric-panjabi",
    name_bn: "রয়্যাল গ্রে জিওমেট্রিক পাঞ্জাবি",
    name_en: "Royal Grey Geometric Panjabi",
    fabric: "Cotton",
    price_tk: 1250,
    original_price_tk: 1560,
    discount_percent: 20,
    description_bn:
      "আধুনিক জিওমেট্রিক প্যাটার্ন ও সমৃদ্ধ গ্রে শেডে তৈরি প্রিমিয়াম পাঞ্জাবি। আরামদায়ক কটন কাপড় ও নিখুঁত সেলাইয়ের নিশ্চয়তা।",
    description_en:
      "Modern Royal Grey geometric-patterned Panjabi in soft premium cotton with clean tailoring and lasting comfort.",
    images: [
      {
        url: "/images/panjabi/panjabi-4-grey-main.webp",
        alt_text: "Royal Grey Geometric Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-4-grey-angle.webp",
        alt_text: "Royal Grey Geometric Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
  {
    id: "prod-festive-crimson-gold-panjabi",
    slug: "festive-crimson-gold-panjabi",
    name_bn: "ক্রিমসন রেড গোল্ড এমব্রয়ডারি পাঞ্জাবি",
    name_en: "Crimson Red Gold Embroidered Panjabi",
    fabric: "Cotton",
    price_tk: 1299,
    original_price_tk: 1625,
    discount_percent: 20,
    description_bn:
      "উৎসব ও বিশেষ সন্ধ্যার জন্য সমৃদ্ধ ক্রিমসন রেড শেডে সোনালি এমব্রয়ডারি কাজ করা প্রিমিয়াম পাঞ্জাবি। সারা বাংলাদেশে ফ্রি ডেলিভারি।",
    description_en:
      "Rich Crimson Red Panjabi accented with fine gold embroidery for festive evenings and celebrations. Free nationwide delivery across Bangladesh.",
    images: [
      {
        url: "/images/panjabi/panjabi-5-crimson-gold-main.webp",
        alt_text: "Crimson Red Gold Embroidered Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-5-crimson-gold-angle.webp",
        alt_text: "Crimson Red Gold Embroidered Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
  {
    id: "prod-royal-butter-yellow-panjabi",
    slug: "royal-butter-yellow-panjabi",
    name_bn: "রয়্যাল বাটার ইয়েলো ফ্লোরাল পাঞ্জাবি",
    name_en: "Royal Butter Yellow Floral Panjabi",
    fabric: "Cotton",
    price_tk: 1299,
    original_price_tk: 1625,
    discount_percent: 20,
    description_bn:
      "হালকা স্নিগ্ধ বাটার ইয়েলো শেডে ফ্লোরাল এমব্রয়ডারি করা প্রিমিয়াম কটন পাঞ্জাবি। হলুদ, ঈদ ও দিনের যেকোনো উৎসবে আরামদায়ক ফিট।",
    description_en:
      "Refined Royal Butter Yellow floral-embroidered Panjabi in breathable premium cotton—effortless for daytime festivities and celebrations.",
    images: [
      {
        url: "/images/panjabi/panjabi-6-butter-yellow-main.webp",
        alt_text: "Royal Butter Yellow Floral Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-6-butter-yellow-angle.webp",
        alt_text: "Royal Butter Yellow Floral Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
  {
    id: "prod-royal-navy-gold-panjabi",
    slug: "royal-navy-gold-panjabi",
    name_bn: "রয়্যাল নেভি গোল্ড এমব্রয়ডারি পাঞ্জাবি",
    name_en: "Royal Navy Gold Embroidered Panjabi",
    fabric: "Cotton",
    price_tk: 1299,
    original_price_tk: 1625,
    discount_percent: 20,
    description_bn:
      "গভীর রয়্যাল নেভি রঙে সূক্ষ্ম সোনালি এমব্রয়ডারি প্লেকেটযুক্ত প্রিমিয়াম পাঞ্জাবি। ডেলিভারির আগে প্রতিটি পিস কোয়ালিটি চেক করা হয়।",
    description_en:
      "Deep Royal Navy Panjabi with fine gold placket embroidery in tailored premium cotton. Every piece is quality-checked before dispatch.",
    images: [
      {
        url: "/images/panjabi/panjabi-7-royal-navy-main.webp",
        alt_text: "Royal Navy Gold Embroidered Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-7-royal-navy-angle.webp",
        alt_text: "Royal Navy Gold Embroidered Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
  {
    id: "prod-sultan-golden-mustard-panjabi",
    slug: "sultan-golden-mustard-panjabi",
    name_bn: "সুলতান গোল্ডেন জ্যাকার্ড পাঞ্জাবি",
    name_en: "Sultan Golden Jacquard Panjabi",
    fabric: "Cotton",
    price_tk: 1299,
    original_price_tk: 1625,
    discount_percent: 20,
    description_bn:
      "অভিজাত গোল্ডেন মাস্টার্ড জ্যাকার্ড বুননে তৈরি সুলতান পাঞ্জাবি। নিখুঁত সেলাই, আরামদায়ক কটন ফ্যাব্রিক ও সারা বাংলাদেশে ফ্রি ডেলিভারি।",
    description_en:
      "Regal Sultan Golden Mustard jacquard-weave Panjabi with clean tailoring, breathable comfort, and free delivery across Bangladesh.",
    images: [
      {
        url: "/images/panjabi/panjabi-8-golden-mustard-main.webp",
        alt_text: "Sultan Golden Jacquard Panjabi - Front View",
        crop_position: "object-top",
      },
      {
        url: "/images/panjabi/panjabi-8-golden-mustard-angle.webp",
        alt_text: "Sultan Golden Jacquard Panjabi - Angle Detail",
        crop_position: "object-top",
      },
    ],
    colors: [],
  },
];

function buildPanjabiSku(slug: string, size: string): string {
  const cleanSlug = slug.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 10);
  return `OPP-PNJ-${cleanSlug}-${size.toUpperCase()}`;
}

async function flushProductRedisCache(): Promise<number> {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.log("REDIS_URL not configured — skipping Redis cache flush.");
    return 0;
  }

  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    connectTimeout: 5000,
    lazyConnect: true,
  });

  try {
    await client.connect();
    const [listKeys, itemKeys, settingsKeys] = await Promise.all([
      client.keys("opp:products*"),
      client.keys("opp:product:*"),
      client.keys("opp:*settings*"),
    ]);
    const allKeys = Array.from(new Set([...listKeys, ...itemKeys, ...settingsKeys]));
    if (allKeys.length > 0) {
      await client.del(...allKeys);
    }
    console.log(`Flushed ${allKeys.length} Redis product/settings cache keys.`);
    return allKeys.length;
  } catch (err: any) {
    console.warn("Redis cache flush warning:", err?.message || err);
    return 0;
  } finally {
    client.disconnect();
  }
}

async function main() {
  // 1. Upsert Men's Panjabi subcategory without disturbing existing categories
  const panjabiCategory = await prisma.category.upsert({
    where: { slug: "panjabi" },
    update: {
      name_bn: "পাঞ্জাবি",
      name_en: "Panjabi",
      parent_slug: "men",
      is_active: true,
      thumbnail_url: "/images/panjabi/panjabi-1-olive-main.webp",
    },
    create: {
      id: "cat-panjabi",
      slug: "panjabi",
      name_bn: "পাঞ্জাবি",
      name_en: "Panjabi",
      sort_order: 0,
      is_active: true,
      parent_slug: "men",
      thumbnail_url: "/images/panjabi/panjabi-1-olive-main.webp",
    },
  });

  console.log(`Category verified: ${panjabiCategory.slug} (${panjabiCategory.id})`);

  const seededSummary: Array<{ id: string; slug: string; price_tk: number | null; original_price_tk: number | null; sizes: number; colors: number }> = [];

  // 2. Idempotently upsert all 4 Panjabis + images + variants + ProductVariant stock
  for (const p of PANJABI_PRODUCTS) {
    const upserted = await prisma.product.upsert({
      where: { slug: p.slug },
      update: {
        name_bn: p.name_bn,
        name_en: p.name_en,
        category_id: panjabiCategory.id,
        fabric: p.fabric,
        price_tk: p.price_tk,
        original_price_tk: p.original_price_tk,
        discount_percent: p.discount_percent,
        description_bn: p.description_bn,
        description_en: p.description_en,
        is_featured: true,
        is_winter: false,
        is_active: true,
      },
      create: {
        id: p.id,
        slug: p.slug,
        name_bn: p.name_bn,
        name_en: p.name_en,
        category_id: panjabiCategory.id,
        fabric: p.fabric,
        price_tk: p.price_tk,
        original_price_tk: p.original_price_tk,
        discount_percent: p.discount_percent,
        description_bn: p.description_bn,
        description_en: p.description_en,
        is_featured: true,
        is_winter: false,
        is_active: true,
      },
    });

    // Replace ProductImage rows cleanly for this product
    await prisma.productImage.deleteMany({ where: { product_id: upserted.id } });
    await prisma.productImage.createMany({
      data: p.images.map((img, idx) => ({
        product_id: upserted.id,
        url: img.url,
        alt_text: img.alt_text,
        sort_order: idx + 1,
        crop_position: img.crop_position ?? "object-top",
        zoom_scale: 1.0,
      })),
    });

    // Replace Variant rows cleanly for this product
    await prisma.variant.deleteMany({ where: { product_id: upserted.id } });
    const variantRows =
      p.colors.length > 0
        ? p.colors.flatMap((c) =>
            PANJABI_SIZES.map((size) => ({
              product_id: upserted.id,
              colour: c.name,
              colour_hex: c.hex,
              size,
              stock: 25,
            }))
          )
        : PANJABI_SIZES.map((size) => ({
            product_id: upserted.id,
            colour: "",
            colour_hex: null,
            size,
            stock: 25,
          }));

    await prisma.variant.createMany({ data: variantRows });

    // Upsert ProductVariant rows (stock_qty: 25 per size)
    for (const size of PANJABI_SIZES) {
      await prisma.productVariant.upsert({
        where: {
          product_id_size: {
            product_id: upserted.id,
            size,
          },
        },
        update: {
          stock_qty: 25,
          low_stock_threshold: 5,
        },
        create: {
          product_id: upserted.id,
          size,
          sku: buildPanjabiSku(p.slug, size),
          stock_qty: 25,
          low_stock_threshold: 5,
        },
      });
    }

    seededSummary.push({
      id: upserted.id,
      slug: upserted.slug,
      price_tk: upserted.price_tk,
      original_price_tk: upserted.original_price_tk,
      sizes: PANJABI_SIZES.length,
      colors: p.colors.length,
    });
  }

  console.log(`Seeded ${seededSummary.length} Panjabi products:`);
  console.table(seededSummary);

  // 3. Update live StoreSetting announcement ribbon from 40% to 20% + Free Panjabi Delivery
  const announcement_bn =
    "পাঞ্জাবি ও শীতকালীন অফার — ২০% ছাড় · পাঞ্জাবিতে সারা বাংলাদেশে ফ্রি ডেলিভারি";
  const announcement_en =
    "Panjabi & Winter Offer — 20% Off · Free Nationwide Panjabi Delivery";

  await prisma.storeSetting.upsert({
    where: { id: "default" },
    update: {
      announcement_bn,
      announcement_en,
    },
    create: {
      id: "default",
      delivery_inside_dhaka: 80,
      delivery_outside_dhaka: 120,
      cod_enabled: true,
      announcement_bn,
      announcement_en,
      support_phone: "01793725875",
      default_low_stock: 5,
    },
  });
  console.log("StoreSetting announcement updated to 20% + Free Nationwide Panjabi Delivery.");

  await flushProductRedisCache();
}

main()
  .catch((err) => {
    console.error("Failed to seed Panjabi products:", err?.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

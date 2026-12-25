import { PrismaClient } from "@prisma/client";
import { buildAngles } from "./src/routes/auth"; // no, remove

const prisma = new PrismaClient();

const PHOTO_POOL = {
  hoodie: "https://images.unsplash.com/photo-1620799140188-3b2a02fd9a77?auto=format&fit=crop&w=800&q=80",
  sweatshirt: "https://images.unsplash.com/photo-1620799140408-edc6dcb6d633?auto=format&fit=crop&w=800&q=80",
  jacket: "https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=800&q=80",
  sweater: "https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=800&q=80",
  poloWhite: "https://images.pexels.com/photos/6454664/pexels-photo-6454664.jpeg?auto=compress&cs=tinysrgb&w=800",
  poloGrey: "https://images.pexels.com/photos/33651005/pexels-photo-33651005/free-photo-of-young-man-leaning-on-car-in-urban-setting.jpeg?auto=compress&cs=tinysrgb&w=800",
  tshirt: "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800&q=80",
  formalShirt: "https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?auto=format&fit=crop&w=800&q=80",
  silkShirt: "https://images.unsplash.com/photo-1596755094514-f87e34085b2c?auto=format&fit=crop&w=800&q=80",
  babyCotton: "https://images.unsplash.com/photo-1622290291468-a28f7a7dc6a8?auto=format&fit=crop&w=800&q=80",
  babySet: "https://images.unsplash.com/photo-1766918780916-228d10b071be?auto=format&fit=crop&w=800&q=80",
  babyBasket: "https://images.unsplash.com/photo-1768693602418-260d828b878d?auto=format&fit=crop&w=800&q=80",
  crewTee: "https://images.unsplash.com/photo-1503341504253-dff4815485f1?auto=format&fit=crop&w=800&q=80",
  smartShirt: "https://images.unsplash.com/photo-1520975954732-35dd22299614?auto=format&fit=crop&w=800&q=80",
  babyOnesie: "https://images.unsplash.com/photo-1522771930-78848d9293e8?auto=format&fit=crop&w=800&q=80",
  babyKnit: "https://images.unsplash.com/photo-1519238263530-99bdd11df2ea?auto=format&fit=crop&w=800&q=80",
  formalShirt: "https://images.unsplash.com/photo-1571746892571-0a1dd7228f2d?auto=format&fit=crop&w=800&q=80",
];

function buildAngles(productId: string, label: string, primaryUrl: string) {
  return [
    { url: primaryUrl, alt_text: `${label} - Front View`, sort_order: 1, crop_position: "object-top", zoom_scale: 1.0 },
    { url: primaryUrl, alt_text: `${label} - Fabric Texture Detail`, sort_order: 2, crop_position: "object-center", zoom_scale: 1.35 },
    { url: primaryUrl, alt_text: `${label} - Collar & Neckline Detail`, sort_order: 3, crop_position: "object-top", zoom_scale: 1.25 },
    { url: primaryUrl, alt_text: `${label} - Hem & Fit Detail`, sort_order: 4, crop_position: "object-bottom", zoom_scale: 1.2 },
    { url: primaryUrl, alt_text: `${label} - Full Garment Look`, sort_order: 5, crop_position: "object-center", zoom_scale: 1.08 },
  ];
}

async function main() {
  console.log("Seeding database...");
  const prisma = new PrismaClient();
  await prisma.$disconnect();

  // Categories
  const catWinter = await prisma.category.create({ data: { id: "cat-winter", slug: "winter-collection", name_bn: "উইন্টার কালেকশন", name_en: "Winter Collection", sort_order: 1, is_active: true, thumbnail_url: PHOTO_POOL.hoodie } });
  const catPolo = await prisma.category.create({ data: { id: "cat-polo", slug: "polo-t-shirts", name_bn: "পোলো টি-শার্ট", name_en: "Polo T-Shirts", sort_order: 2, is_active: true, thumbnail_url: PHOTO_POOL.poloWhite } });
  const catTshirt = await prisma.category.create({ data: { id: "cat-tshirt", slug: "t-shirts", name_bn: "ক্যাজুয়াল টি-শার্ট", name_en: "T-Shirts", sort_order: 3, is_active: true, thumbnail_url: PHOTO_POOL.tshirt } });
  const catFormal = await prisma.category.create({ data: { id: "cat-formal", slug: "formal-shirts", name_bn: "ফর্মাল শার্ট", name_en: "Formal Shirts", sort_order: 4, is_active: true, thumbnail_url: PHOTO_POOL.formalShirt } });
  const catBaby = await prisma.category.create({ data: { id: "cat-baby", slug: "babys-clothing", name_bn: "বেবি ক্লথিং", name_en: "Baby's Clothing", sort_order: 5, is_active: true, thumbnail_url: PHOTO_POOL.babyCotton } });

  // Men's products (20)
  const menProducts = [
    { id: "prod-winter-hoodie", slug: "mens-winter-hoodie-fleece", name_bn: "মেনস উইন্টার ফ্লিস হুডি", name_en: "Men's Winter Hoodie (Fleece)", category_id: catWinter.id, fabric: "Fleece", price_tk: 950, original_price_tk: 1188, discount_percent: 20, description_bn: "...", is_featured: true, is_winter: true, primaryUrl: PHOTO_POOL.hoodie, variants: [...], images: {} },
  ];
  // Instead of inline, I'll just write the whole file below.

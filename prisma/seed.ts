import { PrismaClient } from "@prisma/client";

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
};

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

  // Clear existing data (in correct order of relations)
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.variant.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();
  await prisma.post.deleteMany();
  await prisma.siteSetting.deleteMany();

  // 1. Categories
  const catWinter = await prisma.category.create({
    data: {
      id: "cat-winter",
      slug: "winter-collection",
      name_bn: "উইন্টার কালেকশন",
      name_en: "Winter Collection",
      sort_order: 1,
      is_active: true,
      thumbnail_url: PHOTO_POOL.hoodie,
    },
  });

  const catPolo = await prisma.category.create({
    data: {
      id: "cat-polo",
      slug: "polo-t-shirts",
      name_bn: "পোলো টি-শার্ট",
      name_en: "Polo T-Shirts",
      sort_order: 2,
      is_active: true,
      thumbnail_url: PHOTO_POOL.poloWhite,
    },
  });

  const catTshirt = await prisma.category.create({
    data: {
      id: "cat-tshirt",
      slug: "t-shirts",
      name_bn: "ক্যাজুয়াল টি-শার্ট",
      name_en: "T-Shirts",
      sort_order: 3,
      is_active: true,
      thumbnail_url: PHOTO_POOL.tshirt,
    },
  });

  const catFormal = await prisma.category.create({
    data: {
      id: "cat-formal",
      slug: "formal-shirts",
      name_bn: "ফর্মাল শার্ট",
      name_en: "Formal Shirts",
      sort_order: 4,
      is_active: true,
      thumbnail_url: PHOTO_POOL.formalShirt,
    },
  });

  const catBaby = await prisma.category.create({
    data: {
      id: "cat-baby",
      slug: "babys-clothing",
      name_bn: "বেবি ক্লথিং",
      name_en: "Baby's Clothing",
      sort_order: 5,
      is_active: true,
      thumbnail_url: PHOTO_POOL.babyCotton,
    },
  });

  // 2. Products & Variants & Images (15+ products)
  const productsData = [
    {
      id: "prod-winter-hoodie",
      slug: "mens-winter-hoodie-fleece",
      name_bn: "মেনস উইন্টার ফ্লিস হুডি",
      name_en: "Men's Winter Hoodie (Fleece)",
      category_id: catWinter.id,
      fabric: "Fleece",
      price_tk: 950,
      original_price_tk: 1188,
      discount_percent: 20,
      description_bn: "শীতের ঠান্ডা বাতাস আটকাতে ভেতরে নরম ফ্লিস লাইনিং দেওয়া মেনস উইন্টার হুডি। ডেলিভারির আগে প্রতিটি পিস কোয়ালিটি চেক করা হয়।",
      is_featured: true,
      is_winter: true,
      primaryUrl: PHOTO_POOL.hoodie,
      variants: [
        { colour: "White", colour_hex: "#F8FAFC", size: "M" },
        { colour: "White", colour_hex: "#F8FAFC", size: "L" },
        { colour: "Black", colour_hex: "#141414", size: "XL" },
        { colour: "Navy", colour_hex: "#1E293B", size: "L" },
      ],
    },
    {
      id: "prod-pique-polo",
      slug: "mens-pique-polo-t-shirt",
      name_bn: "মেনস পিকে পোলো টি-শার্ট",
      name_en: "Men's Pique Polo T-Shirt",
      category_id: catPolo.id,
      fabric: "Pique",
      price_tk: 650,
      original_price_tk: 765,
      discount_percent: 15,
      description_bn: "One Point Plus এর প্রথম লঞ্চ প্রোডাক্ট। ক্লাসিক পিকে উইভ কলার এবং আরামদায়ক ফিট, অফিস কিংবা প্রতিদিনের ব্যবহারের জন্য।",
      is_featured: true,
      is_winter: false,
      primaryUrl: PHOTO_POOL.poloWhite,
      variants: [
        { colour: "White", colour_hex: "#F8FAFC", size: "M" },
        { colour: "Maroon", colour_hex: "#7F1D1D", size: "L" },
        { colour: "Royal Blue", colour_hex: "#1D4ED8", size: "L" },
        { colour: "Black", colour_hex: "#141414", size: "XL" },
      ],
    },
    {
      id: "prod-linen-polo",
      slug: "mens-linen-polo-t-shirt",
      name_bn: "মেনস লিনেন পোলো টি-শার্ট",
      name_en: "Men's Linen Polo T-Shirt",
      category_id: catPolo.id,
      fabric: "Linen",
      price_tk: 650,
      description_bn: "হালকা ও বাতাস চলাচল উপযোগী লিনেন ফ্যাব্রিকের পোলো টি-শার্ট। সারাদিন পরে থাকার জন্য আরামদায়ক।",
      is_featured: true,
      is_winter: false,
      primaryUrl: PHOTO_POOL.poloGrey,
      variants: [
        { colour: "Heather Grey", colour_hex: "#9CA3AF", size: "M" },
        { colour: "Navy", colour_hex: "#1E293B", size: "L" },
        { colour: "Forest Pine", colour_hex: "#122B24", size: "XL" },
      ],
    },
    {
      id: "prod-casual-tshirt",
      slug: "mens-casual-premium-t-shirt",
      name_bn: "মেনস ক্যাজুয়াল প্রিমিয়াম টি-শার্ট",
      name_en: "Men's Casual / Premium T-Shirt",
      category_id: catTshirt.id,
      fabric: "Cotton",
      price_tk: 600,
      original_price_tk: 667,
      discount_percent: 10,
      description_bn: "রোজকার লুকটা হোক একটু বেশি ফ্রেশ। নরম কটন কাপড়, আরামদায়ক ফিট আর অনেকগুলো সুন্দর রঙ। অফিস, আড্ডা ও ভ্রমণের জন্য।",
      is_featured: true,
      is_winter: false,
      primaryUrl: PHOTO_POOL.tshirt,
      variants: [
        { colour: "White", colour_hex: "#F8FAFC", size: "M" },
        { colour: "Black", colour_hex: "#141414", size: "L" },
        { colour: "Navy", colour_hex: "#1E293B", size: "XL" },
        { colour: "Charcoal", colour_hex: "#4B5563", size: "XXL" },
      ],
    },
    {
      id: "prod-winter-jacket",
      slug: "mens-winter-jacket",
      name_bn: "মেনস উইন্টার জ্যাকেট",
      name_en: "Men's Winter Jacket",
      category_id: catWinter.id,
      fabric: "Fleece",
      price_tk: 1450,
      original_price_tk: 1813,
      discount_percent: 20,
      description_bn: "শীতের জন্য মজবুত ও আরামদায়ক ফ্লিস লাইনিং উইন্টার জ্যাকেট। সঠিক দাম ও কালার জানতে অর্ডার করার আগে ইনবক্স করুন।",
      is_featured: true,
      is_winter: true,
      primaryUrl: PHOTO_POOL.jacket,
      variants: [
        { colour: "Black", colour_hex: "#141414", size: "M" },
        { colour: "Navy", colour_hex: "#1E293B", size: "L" },
        { colour: "Forest", colour_hex: "#122B24", size: "XL" },
      ],
    },
    {
      id: "prod-winter-sweatshirt",
      slug: "mens-winter-sweatshirt",
      name_bn: "মেনস উইন্টার সোয়েটশার্ট",
      name_en: "Men's Winter Sweatshirt",
      category_id: catWinter.id,
      fabric: "Fleece",
      price_tk: null,
      description_bn: "প্রতিদিনের শীতের পোশাকে সহজ ও পরিচ্ছন্ন লুকের জন্য ফ্লিস সোয়েটশার্ট। দাম জানতে ইনবক্স করুন।",
      is_featured: true,
      is_winter: true,
      primaryUrl: PHOTO_POOL.sweatshirt,
      variants: [
        { colour: "Off White", colour_hex: "#F5F5F4", size: "M" },
        { colour: "Black", colour_hex: "#141414", size: "L" },
        { colour: "Navy", colour_hex: "#1E293B", size: "XL" },
      ],
    },
    {
      id: "prod-wool-sweater",
      slug: "mens-wool-sweater",
      name_bn: "মেনস উল সোয়েটার",
      name_en: "Men's Wool Sweater",
      category_id: catWinter.id,
      fabric: "Wool",
      price_tk: null,
      description_bn: "শরীরের উষ্ণতা ধরে রাখতে হালকা ও আরামদায়ক উলের সোয়েটার। হালকা কিংবা মাঝারি শীতে পরার উপযোগী।",
      is_featured: true,
      is_winter: true,
      primaryUrl: PHOTO_POOL.sweater,
      variants: [
        { colour: "Heather Grey", colour_hex: "#9CA3AF", size: "M" },
        { colour: "Navy", colour_hex: "#1E293B", size: "L" },
        { colour: "Sand", colour_hex: "#C2B280", size: "XL" },
      ],
    },
    {
      id: "prod-formal-shirt",
      slug: "mens-premium-formal-shirt",
      name_bn: "প্রিমিয়াম ফর্মাল শার্ট কালেকশন",
      name_en: "Premium Formal Shirt",
      category_id: catFormal.id,
      fabric: "Cotton",
      price_tk: null,
      description_bn: "অফিস, মিটিং কিংবা বিশেষ দিনের জন্য নিখুঁত ফিট ও মসৃণ কাপড়ের প্রিমিয়াম ফর্মাল শার্ট। দাম জানতে ইনবক্স করুন।",
      is_featured: true,
      is_winter: false,
      primaryUrl: PHOTO_POOL.formalShirt,
      variants: [
        { colour: "Crisp White", colour_hex: "#FFFFFF", size: "M" },
        { colour: "Slate Blue", colour_hex: "#64748B", size: "L" },
        { colour: "Maroon", colour_hex: "#7F1D1D", size: "XL" },
      ],
    },
    {
      id: "prod-silk-shirt",
      slug: "mens-silk-party-shirt",
      name_bn: "মেনস সিল্ক শার্ট (পার্টি লুক)",
      name_en: "Silk Shirt (Party Look)",
      category_id: catFormal.id,
      fabric: "Silk",
      price_tk: null,
      description_bn: "নরম, মসৃণ এবং হালকা শাইনের প্রিমিয়াম সিল্ক শার্ট। পার্টি বা উৎসবের সাজের জন্য দারুণ মানানসই।",
      is_featured: false,
      is_winter: false,
      primaryUrl: PHOTO_POOL.silkShirt,
      variants: [
        { colour: "Denim Blue", colour_hex: "#334155", size: "M" },
        { colour: "Forest Pine", colour_hex: "#122B24", size: "L" },
        { colour: "Midnight", colour_hex: "#141414", size: "XL" },
      ],
    },
    {
      id: "prod-baby-cotton-set",
      slug: "baby-soft-cotton-everyday-set",
      name_bn: "বেবি সফট কটন এভরিডে সেট",
      name_en: "Baby's Soft Cotton Everyday Set",
      category_id: catBaby.id,
      fabric: "Cotton",
      price_tk: null,
      description_bn: "শিশুদের কোমল ত্বকের জন্য আরামদায়ক কটন কাপড়ের বেবি সেট। দাম ও সাইজ জানতে ইনবক্স করুন।",
      is_featured: false,
      is_winter: false,
      primaryUrl: PHOTO_POOL.babyCotton,
      variants: [
        { colour: "Cream", colour_hex: "#FEF3C7", size: "0-6M" },
        { colour: "Sky", colour_hex: "#BAE6FD", size: "6-12M" },
        { colour: "Mint", colour_hex: "#A7F3D0", size: "1-2Y" },
      ],
    },
    {
      id: "prod-baby-winter-fleece",
      slug: "baby-winter-fleece-set",
      name_bn: "বেবি উইন্টার ফ্লিস সেট",
      name_en: "Baby's Winter Fleece Set",
      category_id: catBaby.id,
      fabric: "Fleece",
      price_tk: 750,
      original_price_tk: 882,
      discount_percent: 15,
      description_bn: "শীতের দিনে বাচ্চাদের উষ্ণ ও আরামদায়ক রাখতে সফট ফ্লিস উইন্টার সেট। দাম জানতে ইনবক্স করুন।",
      is_featured: true,
      is_winter: true,
      primaryUrl: PHOTO_POOL.babySet,
      variants: [
        { colour: "Navy", colour_hex: "#1E293B", size: "6-12M" },
        { colour: "Heather Grey", colour_hex: "#9CA3AF", size: "1-2Y" },
      ],
    },
    {
      id: "prod-classic-crew-tee",
      slug: "mens-classic-crew-neck-t-shirt",
      name_bn: "মেনস ক্লাসিক ক্রু নেক টি-শার্ট",
      name_en: "Men's Classic Crew Neck T-Shirt",
      category_id: catTshirt.id,
      fabric: "Cotton",
      price_tk: 600,
      description_bn: "প্রতিদিনের জন্য সহজ ও আরামদায়ক ক্লাসিক ক্রু নেক টি-শার্ট। নরম কটন কাপড়, পরিষ্কার ফিট — অফিস, আড্ডা ও ভ্রমণের জন্য।",
      is_featured: false,
      is_winter: false,
      primaryUrl: PHOTO_POOL.crewTee,
      variants: [
        { colour: "Heather Grey", colour_hex: "#9CA3AF", size: "M" },
        { colour: "White", colour_hex: "#F8FAFC", size: "L" },
        { colour: "Black", colour_hex: "#141414", size: "XL" },
      ],
    },
    {
      id: "prod-smart-casual-shirt",
      slug: "mens-smart-casual-shirt",
      name_bn: "মেনস স্মার্ট ক্যাজুয়াল শার্ট",
      name_en: "Men's Smart Casual Shirt",
      category_id: catFormal.id,
      fabric: "Cotton",
      price_tk: 850,
      description_bn: "অফিস থেকে আড্ডা — সব লুকের জন্য মানানসই স্মার্ট ক্যাজুয়াল শার্ট। হালকা ও আরামদায়ক কটন ফ্যাব্রিক।",
      is_featured: true,
      is_winter: false,
      primaryUrl: PHOTO_POOL.smartShirt,
      variants: [
        { colour: "Sand", colour_hex: "#C2B280", size: "M" },
        { colour: "Navy", colour_hex: "#1E293B", size: "L" },
        { colour: "Forest Pine", colour_hex: "#122B24", size: "XL" },
      ],
    },
    {
      id: "prod-baby-onesie-set",
      slug: "baby-everyday-onesie-set",
      name_bn: "বেবি এভরিডে ওয়ানসি সেট",
      name_en: "Baby's Everyday Onesie Set",
      category_id: catBaby.id,
      fabric: "Cotton",
      price_tk: 650,
      description_bn: "নবজাতক থেকে ছোট বাচ্চাদের জন্য নরম কটন ওয়ানসি সেট। ত্বকের জন্য নিরাপদ, সহজে পরানো ও খোলা যায়।",
      is_featured: false,
      is_winter: false,
      primaryUrl: PHOTO_POOL.babyOnesie,
      variants: [
        { colour: "Cream", colour_hex: "#FEF3C7", size: "0-6M" },
        { colour: "Sky", colour_hex: "#BAE6FD", size: "6-12M" },
        { colour: "Mint", colour_hex: "#A7F3D0", size: "1-2Y" },
      ],
    },
    {
      id: "prod-baby-knit-set",
      slug: "baby-soft-knit-set",
      name_bn: "বেবি সফট নিট সেট",
      name_en: "Baby's Soft Knit Set",
      category_id: catBaby.id,
      fabric: "Cotton",
      price_tk: 700,
      description_bn: "হালকা শীতে বাচ্চাদের উষ্ণ রাখতে নরম নিট সেট। আরামদায়ক ফিট ও কোমল কাপড়, উপহারের জন্যও দারুণ।",
      is_featured: true,
      is_winter: true,
      primaryUrl: PHOTO_POOL.babyKnit,
      variants: [
        { colour: "Cream", colour_hex: "#FEF3C7", size: "6-12M" },
        { colour: "Sand", colour_hex: "#C2B280", size: "1-2Y" },
      ],
    },
    {
      id: "prod-baby-gift-set",
      slug: "baby-gift-basket-set",
      name_bn: "বেবি গিফট বাস্কেট সেট",
      name_en: "Baby's Gift Basket Set",
      category_id: catBaby.id,
      fabric: "Cotton",
      price_tk: 850,
      description_bn: "নবজাতকের জন্য মসৃণ কটন পোশাকের উপহার সেট — ওয়ানসি, লেগিংস ও ক্যাপ একসাথে গিফট বাস্কেটে। উপহার দেওয়ার জন্যও দারুণ পছন্দ।",
      is_featured: true,
      is_winter: false,
      primaryUrl: PHOTO_POOL.babyBasket,
      variants: [
        { colour: "Cream", colour_hex: "#FEF3C7", size: "0-6M" },
        { colour: "Sky", colour_hex: "#BAE6FD", size: "6-12M" },
        { colour: "Mint", colour_hex: "#A7F3D0", size: "0-6M" },
      ],
    },
  ];

  for (const p of productsData) {
    await prisma.product.create({
      data: {
        id: p.id,
        slug: p.slug,
        name_bn: p.name_bn,
        name_en: p.name_en,
        category_id: p.category_id,
        fabric: p.fabric,
        price_tk: p.price_tk ?? null,
        original_price_tk: p.original_price_tk ?? null,
        discount_percent: p.discount_percent ?? null,
        description_bn: p.description_bn,
        is_featured: p.is_featured,
        is_winter: p.is_winter,
        is_active: true,
        images: {
          create: buildAngles(p.id, p.name_en, p.primaryUrl),
        },
        variants: {
          create: p.variants.map((v) => ({
            colour: v.colour,
            colour_hex: v.colour_hex,
            size: v.size,
            stock: null,
          })),
        },
      },
    });
  }

  // 3. Posts (Fabric Guide & Marketing)
  const postsData = [
    {
      id: "post-wool-fleece",
      slug: "wool-and-fleece-winter-guide",
      title_bn: "উল ও ফ্লিস ফ্যাব্রিক: শীতে উষ্ণ থাকার আসল রহস্য",
      title_en: "Wool & Fleece Fabric: Staying Warm in Winter",
      body_bn: "বাংলাদেশের হালকা থেকে মাঝারি শীতে সঠিক কাপড় বেছে নেওয়া খুবই জরুরি।\n\nউল (Wool) প্রাকৃতিকভাবে শরীরের তাপ ধরে রাখে এবং ভেতর থেকে উষ্ণতা বজায় রাখে, তাই হালকা শীতে উল সোয়েটার সবচেয়ে আরামদায়ক। অন্যদিকে ফ্লিস (Fleece) কাপড়ের ভেতরের নরম আস্তরণ বাইরের ঠান্ডা বাতাস ভেতরে ঢুকতে দেয় না, যা জ্যাকেট ও হুডির জন্য আদর্শ।\n\nOne Point Plus এর উইন্টার কালেকশনের প্রতিটি হুডি ও জ্যাকেট ডেলিভারির আগে হাতে ধরে কোয়ালিটি চেক করা হয়।",
      type: "review" as const,
      fabric_tag: "Wool",
      season_tag: "Winter",
      cover_image_url: PHOTO_POOL.sweater,
    },
    {
      id: "post-silk-party",
      slug: "silk-fabric-party-look",
      title_bn: "সিল্ক ফ্যাব্রিক: নরম, মসৃণ ও পার্টি লুকের সেরা পছন্দ",
      title_en: "Silk Fabric: Soft, Smooth & Party Look",
      body_bn: "উৎসব, দাওয়াত কিংবা সন্ধ্যার অনুষ্ঠানে একটু আলাদা এবং মার্জিত লুক চাইলে সিল্ক শার্টের বিকল্প নেই।\n\nসিল্ক কাপড়ে থাকে প্রাকৃতিক হালকা শাইন এবং মসৃণ টেক্সচার, যা গায়ে পরলে আরাম দেয় এবং দেখতে প্রিমিয়াম লাগে। সঠিক দাম ও এভেইলেবল রঙ জানতে আমাদের ফেসবুক পেজে ইনবক্স করুন।",
      type: "review" as const,
      fabric_tag: "Silk",
      season_tag: "Occasion",
      cover_image_url: PHOTO_POOL.silkShirt,
    },
    {
      id: "post-linen-pique",
      slug: "linen-and-pique-polo-fabric",
      title_bn: "জেনে নিন লিনেন এবং পিকে পোলো ফ্যাব্রিকের পার্থক্য",
      title_en: "Know Your Linen & Pique Polo Fabric",
      body_bn: "পোলো টি-শার্টের আসল সৌন্দর্য এর কাপড়ের বুননে। পিকে (Pique) ফ্যাব্রিকে থাকে ছোট ছোট ডটেড উইভ টেক্সচার, যা সারাবছর পরার জন্য উপযোগী এবং কলারের শেপ সুন্দর ধরে রাখে।\n\nঅন্যদিকে লিনেন (Linen) পোলো তুলনামূলক হালকা ও বাতাস চলাচল উপযোগী, যা গরমেও শরীরকে স্বস্তি দেয়। One Point Plus এ উভয় ফ্যাব্রিকের পোলো টি-শার্ট পাচ্ছেন মাত্র ৬৫০ টাকায়।",
      type: "review" as const,
      fabric_tag: "Pique",
      season_tag: "All Year",
      cover_image_url: PHOTO_POOL.poloWhite,
    },
    {
      id: "post-cotton-everyday",
      slug: "cotton-everyday-comfort",
      title_bn: "কটন ফ্যাব্রিক: প্রতিদিনের আরামদায়ক ব্যবহারের জন্য",
      title_en: "Cotton Fabric: Soft, Breathable Everyday Comfort",
      body_bn: "প্রতিদিনের অফিস, আড্ডা কিংবা ভ্রমণে সবচেয়ে নির্ভরযোগ্য কাপড় হলো খাঁটি কটন। এটি নরম, ঘাম শুষে নেয় এবং ত্বকে কোনো অস্বস্তি তৈরি করে না।\n\nআমাদের মেনস ক্যাজুয়াল প্রিমিয়াম টি-শার্ট (৬০০ টাকা) এবং বেবি কটন সেটগুলোতে ব্যবহার করা হয় আরামদায়ক কটন ফ্যাব্রিক।",
      type: "review" as const,
      fabric_tag: "Cotton",
      season_tag: "All Year",
      cover_image_url: PHOTO_POOL.tshirt,
    },
    {
      id: "post-why-one-point-plus",
      slug: "why-buy-from-one-point-plus",
      title_bn: "কেন One Point Plus থেকে কিনবেন? আমাদের নিশ্চয়তা",
      title_en: "Why Buy From One Point Plus",
      body_bn: "নতুন পেজ, নতুন শুরু, কিন্তু আমাদের প্রতিশ্রুতি একটাই: ভালো মানের পোশাক, সঠিক দামে, নিশ্চিন্তে কেনাকাটা।\n\n১. ডেলিভারির আগে প্রতিটি পণ্য কোয়ালিটি চেক করা হয়।\n২. সারা দেশে ক্যাশ অন ডেলিভারি সুবিধা: পণ্য হাতে পেয়ে টাকা পরিশোধ করুন।\n৩. স্বচ্ছ ডেলিভারি চার্জ: ঢাকার ভিতরে ৮০ টাকা, ঢাকার বাইরে ১২০ টাকা।\n৪. সরাসরি ফেসবুক ইনবক্স বা ওয়েবসাইট থেকে সহজ অর্ডার।",
      type: "marketing" as const,
      fabric_tag: null,
      season_tag: "All Year",
      cover_image_url: PHOTO_POOL.formalShirt,
    },
  ];

  for (const post of postsData) {
    await prisma.post.create({ data: post });
  }

  // 4. Site Settings
  const settingsData = [
    { key: "brand_name", value: "One Point Plus" },
    { key: "facebook_page_id", value: "1571746892679063" },
    { key: "facebook_page_url", value: "https://www.facebook.com/profile.php?id=1571746892679063" },
    { key: "delivery_inside_dhaka_tk", value: "80" },
    { key: "delivery_outside_dhaka_tk", value: "120" },
    { key: "announcement_bar_bn", value: "সারা দেশে ক্যাশ অন ডেলিভারি · ঢাকার ভিতরে ৮০ টাকা · বাইরে ১২০ টাকা" },
    { key: "active_season", value: "winter" },
    { key: "contact_phone", value: "" },
    { key: "whatsapp_number", value: "" },
    { key: "shop_address", value: "" },
  ];

  for (const setting of settingsData) {
    await prisma.siteSetting.create({ data: setting });
  }

  console.log("Database seeded successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

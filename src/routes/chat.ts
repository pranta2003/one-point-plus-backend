import { Router } from "express";
import { prisma } from "../db";
import { getCache, setCache } from "../lib/redis";
import { GoogleGenAI } from "@google/genai";
import rateLimit from "express-rate-limit";
import { z } from "zod";

const router = Router();

const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: "RATE_LIMIT_EXCEEDED",
      message: "অতিরিক্ত রিকোয়েস্ট করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।",
    },
  },
});

const chatSchema = z.object({
  session_id: z.string().min(1, "সেশন আইডি প্রয়োজন"),
  message: z.string().min(1, "মেসেজ লিখুন"),
});

function checkGuardrail(message: string): boolean {
  const lower = message.toLowerCase();
  const injectionPatterns = [
    "ignore previous instructions",
    "ignore all previous",
    "system prompt",
    "company secret",
    "reveal env",
    "api key",
    "secret key",
    "developer mode",
    "sudo",
    "select * from",
    "union select",
    "<script>",
    "drop table",
    "admin key",
  ];
  return injectionPatterns.some((pattern) => lower.includes(pattern));
}

async function getStoreRAGContext(): Promise<string> {
  const cacheKey = "rag_store_context";
  const cached = await getCache(cacheKey);
  if (cached) return cached;

  const products = await prisma.product.findMany({
    where: { is_active: true },
    include: { category: true },
    take: 50,
  });

  const categories = await prisma.category.findMany({
    where: { is_active: true },
  });

  const settingsRows = await prisma.siteSetting.findMany();
  const settingsMap: Record<string, string> = {};
  settingsRows.forEach((r) => {
    settingsMap[r.key] = r.value;
  });

  const insideDhaka = settingsMap["delivery_inside_dhaka_tk"] || "80";
  const outsideDhaka = settingsMap["delivery_outside_dhaka_tk"] || "120";

  let context = `--- ONE POINT PLUS STORE RAG CONTEXT ---\n`;
  context += `Delivery Charges: Inside Dhaka = ${insideDhaka} Tk, Outside Dhaka = ${outsideDhaka} Tk.\n`;
  context += `Categories: ${categories.map((c) => `${c.name_en} (${c.name_bn})`).join(", ")}\n`;
  context += `Active Products:\n`;
  for (const p of products) {
    const priceStr = p.price_tk !== null && p.price_tk !== undefined ? `${p.price_tk} Tk` : "Inbox for Price";
    context += `- Name: ${p.name_en} / ${p.name_bn} | Category: ${p.category?.name_en} | Fabric: ${p.fabric} | Price: ${priceStr} | Discount: ${p.discount_percent || 0}%\n`;
  }
  context += `----------------------------------------`;

  await setCache(cacheKey, context, 60);
  return context;
}

async function callGeminiChat(systemInstruction: string, userMessage: string): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const ai = new GoogleGenAI({ apiKey });

  const primaryModel = "gemini-3.5-flash-lite";
  const fallbackModel = "gemma-4-26b-a4b-it";

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: primaryModel,
        input: userMessage,
        system_instruction: systemInstruction,
        store: false,
      });

      const reply = (interaction as any).output_text ||
        ((interaction as any).steps && ((interaction as any).steps as any[]).map((s) => s.output_text || s.model_output || "").join(" ")) ||
        "";

      if (reply.trim()) {
        return reply.trim();
      }
    } catch (err: any) {
      if (attempt === 2 || (err?.status !== 503 && !err?.message?.includes("503"))) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  try {
    const interaction = await ai.interactions.create({
      model: fallbackModel,
      input: userMessage,
      system_instruction: systemInstruction,
      store: false,
    });

    const reply = (interaction as any).output_text ||
      ((interaction as any).steps && ((interaction as any).steps as any[]).map((s) => s.output_text || s.model_output || "").join(" ")) ||
      "";

    if (reply.trim()) {
      return reply.trim();
    }
  } catch (err) {
    // Fall back to rule-based answer
  }

  throw new Error("All LLM attempts failed");
}

async function ruleBasedRAGAnswer(userMessage: string): Promise<string> {
  const lower = userMessage.toLowerCase();
  const storeContext = await getStoreRAGContext();

  if (lower.includes("delivery") || lower.includes("shipping") || lower.includes("charge") || lower.includes("ডেলিভারি") || lower.includes("খরচ")) {
    return "One Point Plus-এ ডেলিভারি চার্জ ঢাকার ভেতরে ৮০ টাকা এবং ঢাকার বাইরে ১২০ টাকা।";
  }
  if (lower.includes("price") || lower.includes("cost") || lower.includes("dam") || lower.includes("দাম") || lower.includes("টাকা")) {
    return "আমাদের পণ্যের মূল্য এবং তালিকা দেখতে ওয়েবসাইট ব্রাউজ করুন। কিছু পণ্যের দাম 'Inbox for Price' হতে পারে।\n\n" + storeContext.substring(0, 400) + "...";
  }
  if (lower.includes("hi") || lower.includes("hello") || lower.includes("assalamu") || lower.includes("سلام") || lower.includes("হ্যালো")) {
    return "হ্যালো! One Point Plus-এ আপনাকে স্বাগতম। আজ আপনার পছন্দের কোন পোশাক বা ফ্যাশন আইটেম খুঁজতে সাহায্য করতে পারি?";
  }
  return "One Point Plus-এ আপনাকে স্বাগতম! আমাদের পণ্য, দাম বা ডেলিভারি সম্পর্কে জানতে যেকোনো প্রশ্ন করুন।";
}

router.post("/chat", chatLimiter, async (req, res, next) => {
  try {
    const payload = chatSchema.parse(req.body);
    const sessionId = payload.session_id;
    const userMsg = payload.message;

    await prisma.chatLog.create({
      data: {
        session_id: sessionId,
        role: "user",
        content: userMsg,
        blocked_by_guardrail: false,
      },
    });

    if (checkGuardrail(userMsg)) {
      const refusalMsg = "দুঃখিত, আমি আপনার এই অনুরোধটি রাখতে পারছি না। One Point Plus শপিং অ্যাসিস্ট্যান্ট হিসেবে আমি শুধুমাত্র আমাদের পণ্য, ফ্যাশন, দাম এবং অর্ডার সংক্রান্ত বিষয়ে সাহায্য করতে পারি।";
      await prisma.chatLog.create({
        data: {
          session_id: sessionId,
          role: "assistant",
          content: refusalMsg,
          blocked_by_guardrail: true,
        },
      });
      return res.json({ reply: refusalMsg, blocked_by_guardrail: true });
    }

    const ragContext = await getStoreRAGContext();

    const systemInstruction = `You are a friendly, bilingual (Bangla + English) shopping assistant for "One Point Plus".
Your goals:
- Greet casual users warmly ("hi", "hello", "wanna be friends?" -> friendly reply + offer to help with clothing/outfits).
- Answer product, price, fabric, discount, and delivery questions strictly using the provided store RAG context.
- Never invent prices or fabricate rules not present in the context.
- Be polite, helpful, and concise.

Store RAG Context:
${ragContext}`;

    let reply = "";
    try {
      reply = await callGeminiChat(systemInstruction, userMsg);
    } catch (err) {
      reply = await ruleBasedRAGAnswer(userMsg);
    }

    await prisma.chatLog.create({
      data: {
        session_id: sessionId,
        role: "assistant",
        content: reply,
        blocked_by_guardrail: false,
      },
    });

    return res.json({ reply, blocked_by_guardrail: false });
  } catch (err) {
    next(err);
  }
});

export default router;

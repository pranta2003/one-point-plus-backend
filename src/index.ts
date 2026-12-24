import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import dotenv from "dotenv";

dotenv.config();

import healthRouter from "./routes/health";
import settingsRouter from "./routes/settings";
import categoriesRouter from "./routes/categories";
import productsRouter from "./routes/products";
import postsRouter from "./routes/posts";
import ordersRouter from "./routes/orders";
import paymentsRouter from "./routes/payments";
import { errorHandler } from "./middleware/errorHandler";

const app = express();
const PORT = process.env.PORT || 4000;
const FRONTEND_URL = process.env.FRONTEND_URL || "https://one-point-plus.vercel.app";

// Security & Middlewares
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));

const allowedOrigins = [
  FRONTEND_URL,
  "https://one-point-plus.vercel.app",
  "http://localhost:3000",
  "http://localhost:3001",
];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || process.env.NODE_ENV !== "production") {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
  allowedHeaders: ["Content-Type", "Authorization", "x-admin-key"],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
}));

app.use(morgan("dev"));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Mount routers under both root and /api for maximum compatibility
const routers = [
  healthRouter,
  settingsRouter,
  categoriesRouter,
  productsRouter,
  postsRouter,
  ordersRouter,
  paymentsRouter,
];

for (const router of routers) {
  app.use("/", router);
  app.use("/api", router);
}

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: `Endpoint not found: ${req.method} ${req.originalUrl}`,
    },
  });
});

// Error handler
app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`One Point Plus Backend running on port ${PORT}`);
});

export default app;

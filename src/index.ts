import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import dotenv from "dotenv";
import hpp from "hpp";

dotenv.config();

import healthRouter from "./routes/health";
import settingsRouter from "./routes/settings";
import categoriesRouter from "./routes/categories";
import productsRouter from "./routes/products";
import postsRouter from "./routes/posts";
import ordersRouter from "./routes/orders";
import paymentsRouter from "./routes/payments";
import subscribersRouter from "./routes/subscribers";
import analyticsRouter from "./routes/analytics";
import authRouter from "./routes/auth";
import messagesRouter from "./routes/messages";
import chatRouter from "./routes/chat";
import cartRouter from "./routes/cart";
import adminAuthRouter from "./routes/adminAuth";
import adminOverviewRouter from "./routes/adminOverview";
import adminOrdersRouter from "./routes/adminOrders";
import adminProductsRouter from "./routes/adminProducts";
import adminCrmRouter from "./routes/adminCrm";
import adminOperationsRouter from "./routes/adminOperations";
import adminTeamRouter from "./routes/adminTeam";
import { errorHandler } from "./middleware/errorHandler";
import { generalLimiter, writeLimiter, adminLimiter, badBotFilter, requestSanitizer } from "./middleware/security";

const app = express();
app.set("trust proxy", 1);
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
  exposedHeaders: ["X-Cache"],
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
}));

app.use(morgan("dev"));
app.use(["/auth/me", "/api/auth/me"], express.json({ limit: "350kb" }));
app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(hpp());

app.use(badBotFilter);
app.use(requestSanitizer);

// Rate Limiters
app.use(generalLimiter);
app.use(["/admin", "/api/admin"], adminLimiter);
app.use(["/orders", "/api/orders", "/subscribers", "/api/subscribers", "/analytics/consent", "/api/analytics/consent"], writeLimiter);

// Mount routers under both root and /api for maximum compatibility
const routers = [
  healthRouter,
  settingsRouter,
  categoriesRouter,
  productsRouter,
  postsRouter,
  ordersRouter,
  paymentsRouter,
  subscribersRouter,
  analyticsRouter,
  authRouter,
  messagesRouter,
  chatRouter,
  cartRouter,
  adminAuthRouter,
  adminOverviewRouter,
  adminOrdersRouter,
  adminProductsRouter,
  adminCrmRouter,
  adminOperationsRouter,
  adminTeamRouter,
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

import { Request, Response, NextFunction } from "express";

export function adminAuthMiddleware(req: Request, res: Response, next: NextFunction) {
  const adminKeyHeader = req.headers["x-admin-key"];
  const authHeader = req.headers["authorization"];

  let providedKey = "";
  if (adminKeyHeader && typeof adminKeyHeader === "string") {
    providedKey = adminKeyHeader;
  } else if (authHeader && authHeader.startsWith("Bearer ")) {
    providedKey = authHeader.substring(7);
  }

  const expectedKey = process.env.ADMIN_API_KEY || "change-me-strong-secret";

  if (!providedKey || providedKey !== expectedKey) {
    return res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "অ্যামিডন অথেন্টিকেশন ব্যর্থ হয়েছে (Invalid Admin Key)",
      },
    });
  }

  next();
}

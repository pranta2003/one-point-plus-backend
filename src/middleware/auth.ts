import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email?: string | null;
    mobile?: string | null;
  };
}

export function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "অথেন্টিকেশন টোকেন পাওয়া যায়নি (No token provided)",
      },
    });
  }

  const token = authHeader.substring(7);
  const secret = process.env.JWT_SECRET || "fallback-jwt-secret-key-opp";

  try {
    const decoded = jwt.verify(token, secret) as any;
    req.user = {
      id: decoded.id || decoded.userId,
      email: decoded.email,
      mobile: decoded.mobile,
    };
    next();
  } catch (err) {
    return res.status(401).json({
      error: {
        code: "INVALID_TOKEN",
        message: "টোকেনটি অবৈধ বা মেয়াদোত্তীর্ণ (Invalid or expired token)",
      },
    });
  }
}

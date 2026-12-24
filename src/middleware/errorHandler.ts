import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";

export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
  console.error("Error encountered:", err);

  if (err instanceof ZodError) {
    const details: Record<string, string> = {};
    err.errors.forEach((e) => {
      const path = e.path.join(".");
      details[path] = e.message;
    });

    return res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "ইনপুট ডাটা সঠিক নয় (Validation Error)",
        details,
      },
    });
  }

  const statusCode = err.statusCode || err.status || 500;
  const message = err.message || "Internal Server Error";

  return res.status(statusCode).json({
    error: {
      code: err.code || "INTERNAL_ERROR",
      message,
    },
  });
}

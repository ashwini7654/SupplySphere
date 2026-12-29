import type { NextFunction, Request, Response } from "express";
import { logger } from "../lib/logger";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 500, code = "INTERNAL_ERROR", details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const statusCode = err instanceof AppError ? err.statusCode : 500;
  const code = err instanceof AppError ? err.code : "INTERNAL_ERROR";
  const details = err instanceof AppError ? err.details : undefined;

  logger.error("request_failed", {
    requestId: req.id,
    statusCode,
    code,
    error: err.message,
  });

  res.status(statusCode).json({
    error: {
      code,
      message: statusCode >= 500 ? "Internal server error" : err.message,
      ...(details !== undefined ? { details } : {}),
      requestId: req.id,
    },
  });
}

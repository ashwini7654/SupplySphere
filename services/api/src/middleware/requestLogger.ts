import type { NextFunction, Request, Response } from "express";
import { logger } from "../lib/logger";

export const requestMetrics = {
  totalRequests: 0,
  errorResponses: 0,
  totalDurationMs: 0,
};

export function requestLoggerMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    requestMetrics.totalRequests += 1;
    requestMetrics.totalDurationMs += durationMs;
    if (res.statusCode >= 400) {
      requestMetrics.errorResponses += 1;
    }

    logger.info("http_request", {
      requestId: req.id,
      method: req.method,
      path: req.originalUrl,
      statusCode: res.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
    });
  });

  next();
}

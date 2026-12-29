import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { getPool } from "../db/pool";
import { AppError } from "./errorHandler";

function hashPayload(body: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(body ?? {}))
    .digest("hex");
}

export function requireIdempotency(req: Request, res: Response, next: NextFunction): void {
  const key = req.header("idempotency-key")?.trim();
  if (!key) {
    next(new AppError("Idempotency-Key header is required", 400, "IDEMPOTENCY_KEY_REQUIRED"));
    return;
  }

  const requestHash = hashPayload(req.body);
  const pool = getPool();

  void (async () => {
    try {
      const { rows } = await pool.query<{
        method: string;
        path: string;
        request_hash: string;
        response_status: number | null;
        response_body: unknown;
        expires_at: Date;
      }>(
        `SELECT method, path, request_hash, response_status, response_body, expires_at
         FROM auth.idempotency_keys
         WHERE idempotency_key = $1`,
        [key],
      );

      if (rows.length > 0) {
        const existing = rows[0];
        if (existing.expires_at.getTime() > Date.now()) {
          if (
            existing.request_hash !== requestHash ||
            existing.method !== req.method ||
            existing.path !== req.originalUrl
          ) {
            next(
              new AppError(
                "Idempotency-Key reused with different request payload or endpoint",
                409,
                "IDEMPOTENCY_CONFLICT",
              ),
            );
            return;
          }

          if (existing.response_status !== null) {
            res.setHeader("x-idempotent-replay", "true");
            res.status(existing.response_status).json(existing.response_body);
            return;
          }
        } else {
          await pool.query("DELETE FROM auth.idempotency_keys WHERE idempotency_key = $1", [key]);
        }
      }

      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        const statusCode = res.statusCode;
        if (statusCode < 500) {
          void pool
            .query(
              `INSERT INTO auth.idempotency_keys
                 (idempotency_key, user_id, method, path, request_hash, response_status, response_body, expires_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW() + INTERVAL '24 hours')
               ON CONFLICT (idempotency_key) DO UPDATE
               SET response_status = EXCLUDED.response_status,
                   response_body = EXCLUDED.response_body`,
              [
                key,
                req.user?.id ?? null,
                req.method,
                req.originalUrl,
                requestHash,
                statusCode,
                JSON.stringify(body),
              ],
            )
            .catch(() => {
              // Non-fatal if key was concurrently persisted
            });
        }
        return originalJson(body);
      }) as Response["json"];

      next();
    } catch (err) {
      next(err);
    }
  })();
}

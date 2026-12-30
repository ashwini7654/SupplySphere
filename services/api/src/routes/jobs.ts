import { Router } from "express";
import { getPool, withTransaction } from "../db/pool";
import { AuthRepository } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import { buildPaginatedResponse, parsePagination } from "../lib/pagination";
import { authenticate, requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

export function createJobsRouter(authRepo: AuthRepository = new AuthRepository()): Router {
  const router = Router();

  router.get("/jobs", authenticate, async (req, res, next) => {
    try {
      const pool = getPool();
      const statusFilter = typeof req.query.status === "string" ? req.query.status : null;
      const queueFilter = typeof req.query.queueName === "string" ? req.query.queueName : null;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*) AS total FROM integrations.integration_jobs
         WHERE ($1::text IS NULL OR status = $1)
           AND ($2::text IS NULL OR queue_name = $2)`,
        [statusFilter, queueFilter],
      );

      const { rows } = await pool.query(
        `SELECT id, queue_name AS "queueName", job_key AS "jobKey", payload, status,
                attempts, max_attempts AS "maxAttempts", last_error AS "lastError",
                next_retry_at AS "nextRetryAt", completed_at AS "completedAt",
                created_at AS "createdAt", updated_at AS "updatedAt"
         FROM integrations.integration_jobs
         WHERE ($1::text IS NULL OR status = $1)
           AND ($2::text IS NULL OR queue_name = $2)
         ORDER BY created_at DESC
         LIMIT $3 OFFSET $4`,
        [statusFilter, queueFilter, limit, offset],
      );

      res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/jobs/:id/retry",
    authenticate,
    requireRole("procurement_officer", "warehouse_operator", "production_planner", "finance_officer"),
    async (req, res, next) => {
      try {
        const jobId = String(req.params.id);
        const pool = getPool();

        const retried = await withTransaction(async (client) => {
          const { rows } = await client.query<{
            id: string;
            status: string;
            queue_name: string;
            attempts: number;
          }>(
            `SELECT id, status, queue_name, attempts
             FROM integrations.integration_jobs
             WHERE id = $1
             FOR UPDATE`,
            [jobId],
          );

          if (rows.length === 0) {
            throw new AppError("Job not found", 404, "NOT_FOUND");
          }

          const job = rows[0];
          if (job.status === "pending") {
            return { id: job.id, queueName: job.queue_name, status: "pending", idempotentReplay: true };
          }
          if (!["failed", "dead_letter"].includes(job.status)) {
            throw new AppError(
              `Cannot retry job in status '${job.status}'`,
              409,
              "INVALID_STATE_TRANSITION",
            );
          }

          await client.query(
            `UPDATE integrations.integration_jobs
             SET status = 'pending',
                 next_retry_at = NOW(),
                 last_error = NULL,
                 updated_at = NOW()
             WHERE id = $1`,
            [job.id],
          );

          return { id: job.id, queueName: job.queue_name, status: "pending", idempotentReplay: false };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "integrations.job.retry",
          resourceType: "integration_job",
          resourceId: jobId,
          afterState: retried,
        });

        res.status(200).json({ job: retried });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

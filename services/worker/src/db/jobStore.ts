import { Pool } from "pg";

export class JobStore {
  private readonly pool: Pool | null;

  constructor(databaseUrl: string) {
    const useSsl =
      databaseUrl.includes("sslmode=require") || databaseUrl.includes("rds.amazonaws.com");
    const sanitizedUrl = useSsl
      ? databaseUrl.replace(/([?&])sslmode=[^&]*&?/g, "$1").replace(/[?&]$/, "")
      : databaseUrl;
    this.pool = databaseUrl
      ? new Pool({
          connectionString: sanitizedUrl,
          max: 5,
          ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
        })
      : null;
  }

  async markRunning(jobId: string | undefined, queueName: string, payload: unknown): Promise<void> {
    if (!this.pool || !jobId) return;
    await this.pool.query(
      `INSERT INTO integrations.integration_jobs (queue_name, job_key, payload, status, attempts)
       VALUES ($1, $2, $3::jsonb, 'running', 1)
       ON CONFLICT (job_key) DO UPDATE
       SET status = 'running', attempts = integrations.integration_jobs.attempts + 1, updated_at = NOW()`,
      [queueName, jobId, JSON.stringify(payload ?? {})],
    );
  }

  async markCompleted(jobId: string | undefined): Promise<void> {
    if (!this.pool || !jobId) return;
    await this.pool.query(
      `UPDATE integrations.integration_jobs
       SET status = 'completed', completed_at = NOW(), last_error = NULL, updated_at = NOW()
       WHERE job_key = $1`,
      [jobId],
    );
  }

  async markFailed(
    jobId: string | undefined,
    errorMessage: string,
    attemptsMade: number,
    maxAttempts: number,
  ): Promise<void> {
    if (!this.pool || !jobId) return;
    const isDeadLetter = attemptsMade >= maxAttempts;
    await this.pool.query(
      `UPDATE integrations.integration_jobs
       SET status = $2,
           last_error = $3,
           next_retry_at = CASE WHEN $2 = 'failed' THEN NOW() + INTERVAL '5 seconds' ELSE NULL END,
           updated_at = NOW()
       WHERE job_key = $1`,
      [jobId, isDeadLetter ? "dead_letter" : "failed", errorMessage],
    );
  }

  async recordWebhookDelivery(input: {
    targetUrl: string;
    eventType: string;
    payload: unknown;
    signature: string;
    status: "delivered" | "failed";
    responseCode?: number;
    lastError?: string;
  }): Promise<void> {
    if (!this.pool) return;
    await this.pool.query(
      `INSERT INTO integrations.webhook_deliveries
         (target_url, event_type, payload, signature, status, attempts, response_code, last_error, delivered_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, 1, $6, $7, CASE WHEN $5 = 'delivered' THEN NOW() ELSE NULL END)`,
      [
        input.targetUrl,
        input.eventType,
        JSON.stringify(input.payload ?? {}),
        input.signature,
        input.status,
        input.responseCode ?? null,
        input.lastError ?? null,
      ],
    );
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
    }
  }
}

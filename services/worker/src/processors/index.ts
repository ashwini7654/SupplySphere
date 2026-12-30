import crypto from "node:crypto";
import type { Job } from "bullmq";
import type { WorkerConfig } from "../config/env";
import type { JobStore } from "../db/jobStore";
import { logger } from "../lib/logger";
import { QUEUE_NAMES } from "../queues";

export function signPayloadHmac(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

async function handleWebhookDelivery(
  job: Job,
  config: WorkerConfig,
  jobStore: JobStore,
): Promise<{ status: number }> {
  const { targetUrl, eventType, payload } = job.data as {
    targetUrl: string;
    eventType: string;
    payload: unknown;
  };
  const body = JSON.stringify(payload ?? {});
  const signature = `sha256=${signPayloadHmac(body, config.webhookSecret)}`;

  try {
    const response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SupplySphere-Signature": signature,
        "X-SupplySphere-Event": eventType,
      },
      body,
      signal: AbortSignal.timeout(config.webhookTimeoutMs),
    });

    if (!response.ok) {
      throw new Error(`Webhook delivery failed with HTTP ${response.status}`);
    }

    await jobStore.recordWebhookDelivery({
      targetUrl,
      eventType,
      payload,
      signature,
      status: "delivered",
      responseCode: response.status,
    });

    return { status: response.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await jobStore.recordWebhookDelivery({
      targetUrl,
      eventType,
      payload,
      signature,
      status: "failed",
      lastError: msg,
    });
    throw err;
  }
}

async function handleMrpRecalc(job: Job, config: WorkerConfig): Promise<{ evaluated: number }> {
  const response = await fetch(`${config.planningUrl}/planning/v1/shortages`, {
    method: "GET",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`MRP recalc failed with HTTP ${response.status}`);
  }
  const data = (await response.json()) as { total_items_evaluated?: number };
  logger.info("mrp_recalc_completed", {
    jobId: job.id,
    evaluated: data.total_items_evaluated ?? 0,
  });
  return { evaluated: data.total_items_evaluated ?? 0 };
}

async function handleCsvImport(job: Job): Promise<{ rowsQueued: number }> {
  const rows = Array.isArray((job.data as { rows?: unknown[] }).rows)
    ? (job.data as { rows: unknown[] }).rows.length
    : 0;
  logger.info("csv_import_processed", { jobId: job.id, rows });
  return { rowsQueued: rows };
}

export async function dispatchJobProcessor(
  job: Job,
  config: WorkerConfig,
  jobStore: JobStore,
): Promise<unknown> {
  await jobStore.markRunning(job.id, job.queueName, job.data);

  switch (job.queueName) {
    case QUEUE_NAMES.WEBHOOK_DELIVERY:
      return handleWebhookDelivery(job, config, jobStore);
    case QUEUE_NAMES.MRP_RECALC:
      return handleMrpRecalc(job, config);
    case QUEUE_NAMES.CSV_IMPORT:
      return handleCsvImport(job);
    default:
      return { processedAt: new Date().toISOString() };
  }
}

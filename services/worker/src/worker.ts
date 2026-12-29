import { Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { loadConfig } from "./config/env";
import { logger } from "./lib/logger";
import { QUEUE_NAMES } from "./queues";

const config = loadConfig();

const connection = new IORedis({
  host: config.redisHost,
  port: config.redisPort,
  password: config.redisPassword,
  maxRetriesPerRequest: null,
});

async function processJob(job: Job): Promise<{ processedAt: string }> {
  logger.info("job_processing_started", {
    queue: job.queueName,
    jobId: job.id,
    jobName: job.name,
  });

  return {
    processedAt: new Date().toISOString(),
  };
}

const workers: Worker[] = Object.values(QUEUE_NAMES).map((queueName) => {
  const worker = new Worker(queueName, processJob, {
    connection,
    concurrency: config.concurrency,
  });

  worker.on("completed", (job) => {
    logger.info("job_completed", {
      queue: queueName,
      jobId: job.id,
      jobName: job.name,
    });
  });

  worker.on("failed", (job, err) => {
    logger.error("job_failed", {
      queue: queueName,
      jobId: job?.id,
      jobName: job?.name,
      error: err.message,
    });
  });

  return worker;
});

logger.info("workers_started", {
  queues: Object.values(QUEUE_NAMES),
  redisHost: config.redisHost,
  redisPort: config.redisPort,
  concurrency: config.concurrency,
});

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info("worker_shutdown_initiated", { signal });

  try {
    await Promise.all(workers.map((w) => w.close()));
    await connection.quit();
    logger.info("worker_shutdown_completed");
    process.exit(0);
  } catch (err) {
    logger.error("worker_shutdown_error", {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  }
}

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

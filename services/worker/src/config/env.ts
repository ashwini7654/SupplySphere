export interface WorkerConfig {
  nodeEnv: string;
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  concurrency: number;
  databaseUrl: string;
  planningUrl: string;
  webhookSecret: string;
  webhookTimeoutMs: number;
}

export function loadConfig(): WorkerConfig {
  const redisUrl = process.env.REDIS_URL;
  let redisHost = process.env.REDIS_HOST ?? "localhost";
  let redisPort = Number.parseInt(process.env.REDIS_PORT ?? "6379", 10);
  let redisPassword = process.env.REDIS_PASSWORD || undefined;

  if (redisUrl) {
    const parsed = new URL(redisUrl);
    redisHost = parsed.hostname || "redis";
    redisPort = parsed.port ? Number.parseInt(parsed.port, 10) : 6379;
    redisPassword = parsed.password || undefined;
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    redisHost,
    redisPort,
    redisPassword,
    concurrency: Number.parseInt(process.env.WORKER_CONCURRENCY ?? "5", 10),
    databaseUrl: process.env.DATABASE_URL ?? "",
    planningUrl: process.env.PLANNING_URL ?? "http://planning:8000",
    webhookSecret: process.env.SUPPLIER_WEBHOOK_SECRET ?? "dev-supplier-webhook-secret",
    webhookTimeoutMs: Number.parseInt(process.env.WEBHOOK_TIMEOUT_MS ?? "5000", 10),
  };
}

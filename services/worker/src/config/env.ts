export interface WorkerConfig {
  nodeEnv: string;
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  concurrency: number;
}

export function loadConfig(): WorkerConfig {
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    const parsed = new URL(redisUrl);
    return {
      nodeEnv: process.env.NODE_ENV ?? "development",
      redisHost: parsed.hostname || "redis",
      redisPort: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
      redisPassword: parsed.password || undefined,
      concurrency: Number.parseInt(process.env.WORKER_CONCURRENCY ?? "5", 10),
    };
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    redisHost: process.env.REDIS_HOST ?? "localhost",
    redisPort: Number.parseInt(process.env.REDIS_PORT ?? "6379", 10),
    redisPassword: process.env.REDIS_PASSWORD || undefined,
    concurrency: Number.parseInt(process.env.WORKER_CONCURRENCY ?? "5", 10),
  };
}

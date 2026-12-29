export interface ApiConfig {
  nodeEnv: string;
  port: number;
  serviceName: string;
  serviceVersion: string;
  databaseUrl: string;
  redisUrl: string;
  corsOrigin: string;
  shutdownTimeoutMs: number;
  jwtSecret: string;
  jwtRefreshSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
}

export function loadConfig(): ApiConfig {
  return {
    nodeEnv: process.env.NODE_ENV ?? "development",
    port: Number.parseInt(process.env.API_PORT ?? process.env.PORT ?? "4000", 10),
    serviceName: "supplysphere-api",
    serviceVersion: process.env.SERVICE_VERSION ?? "0.1.0",
    databaseUrl: process.env.DATABASE_URL ?? "",
    redisUrl: process.env.REDIS_URL ?? "",
    corsOrigin: process.env.CORS_ORIGIN ?? "*",
    shutdownTimeoutMs: Number.parseInt(process.env.SHUTDOWN_TIMEOUT_MS ?? "10000", 10),
    jwtSecret: process.env.JWT_SECRET ?? "dev-only-change-in-production-access-secret",
    jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? "dev-only-change-in-production-refresh-secret",
    accessTokenTtlSeconds: Number.parseInt(process.env.ACCESS_TOKEN_TTL_SECONDS ?? "900", 10),
    refreshTokenTtlSeconds: Number.parseInt(process.env.REFRESH_TOKEN_TTL_SECONDS ?? "604800", 10),
  };
}

import { Router } from "express";
import type { ApiConfig } from "../config/env";

export function createHealthRouter(config: ApiConfig, isShuttingDown: () => boolean): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.status(200).json({
      status: "healthy",
      service: config.serviceName,
      version: config.serviceVersion,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Number(process.uptime().toFixed(2)),
    });
  });

  router.get("/ready", (_req, res) => {
    if (isShuttingDown()) {
      res.status(503).json({
        ready: false,
        service: config.serviceName,
        timestamp: new Date().toISOString(),
        checks: [{ name: "lifecycle", status: "down", details: "shutting_down" }],
      });
      return;
    }

    const checks = [
      {
        name: "config",
        status: "up",
      },
      {
        name: "postgres_config",
        status: config.databaseUrl ? "up" : "down",
      },
      {
        name: "redis_config",
        status: config.redisUrl ? "up" : "down",
      },
    ];

    res.status(200).json({
      ready: true,
      service: config.serviceName,
      timestamp: new Date().toISOString(),
      checks,
    });
  });

  return router;
}

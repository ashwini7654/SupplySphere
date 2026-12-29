import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { ApiConfig } from "./config/env";
import { errorHandler } from "./middleware/errorHandler";
import { requestIdMiddleware } from "./middleware/requestId";
import { requestLoggerMiddleware } from "./middleware/requestLogger";
import { createAuthRouter } from "./routes/auth";
import { createDomainRouter } from "./routes/domain";
import { createHealthRouter } from "./routes/health";

export interface AppOptions {
  config: ApiConfig;
  isShuttingDown: () => boolean;
}

export function createApp({ config, isShuttingDown }: AppOptions): express.Application {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "1mb" }));

  app.use(requestIdMiddleware);
  app.use(requestLoggerMiddleware);

  app.use("/", createHealthRouter(config, isShuttingDown));
  app.use("/api/v1/auth", createAuthRouter());
  app.use("/api/v1", createDomainRouter());

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: `Route ${req.method} ${req.originalUrl} not found`,
        requestId: req.id,
      },
    });
  });

  app.use(errorHandler);

  return app;
}

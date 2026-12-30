import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { ApiConfig } from "./config/env";
import { errorHandler } from "./middleware/errorHandler";
import { requestIdMiddleware } from "./middleware/requestId";
import { requestLoggerMiddleware } from "./middleware/requestLogger";
import { createAuthRouter } from "./routes/auth";
import { createBomRouter } from "./routes/boms";
import { createHealthRouter } from "./routes/health";
import { createIntegrationsRouter } from "./routes/integrations";
import { createInventoryRouter } from "./routes/inventory";
import { createJobsRouter } from "./routes/jobs";
import { createMasterDataRouter } from "./routes/masterData";
import { createMetricsRouter } from "./routes/metrics";
import { createProcurementRouter } from "./routes/procurement";
import { createQualityAndDispatchRouter } from "./routes/qualityAndDispatch";
import { createWorkOrderRouter } from "./routes/workOrders";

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
  app.use("/", createMetricsRouter());
  app.use("/api/v1/auth", createAuthRouter());
  app.use("/api/v1", createMasterDataRouter());
  app.use("/api/v1", createProcurementRouter());
  app.use("/api/v1", createInventoryRouter());
  app.use("/api/v1", createBomRouter());
  app.use("/api/v1", createWorkOrderRouter());
  app.use("/api/v1", createQualityAndDispatchRouter());
  app.use("/api/v1", createJobsRouter());
  app.use("/api/v1", createIntegrationsRouter());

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

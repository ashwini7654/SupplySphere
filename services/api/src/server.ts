import { createApp } from "./app";
import { loadConfig } from "./config/env";
import { closePool } from "./db/pool";
import { logger } from "./lib/logger";

const config = loadConfig();
let shuttingDown = false;

const app = createApp({
  config,
  isShuttingDown: () => shuttingDown,
});

const server = app.listen(config.port, () => {
  logger.info("server_started", {
    port: config.port,
    nodeEnv: config.nodeEnv,
  });
});

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  logger.info("shutdown_initiated", { signal });

  const forceTimer = setTimeout(() => {
    logger.error("shutdown_timeout_forced_exit", {
      timeoutMs: config.shutdownTimeoutMs,
    });
    process.exit(1);
  }, config.shutdownTimeoutMs);

  forceTimer.unref();

  server.close((err) => {
    if (err) {
      logger.error("server_close_error", { error: err.message });
      process.exit(1);
    }
    void closePool()
      .then(() => {
        logger.info("server_stopped");
        process.exit(0);
      })
      .catch((poolErr) => {
        logger.error("pool_close_error", {
          error: poolErr instanceof Error ? poolErr.message : String(poolErr),
        });
        process.exit(1);
      });
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

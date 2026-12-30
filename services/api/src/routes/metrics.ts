import { Router } from "express";
import { getPool } from "../db/pool";
import { requestMetrics } from "../middleware/requestLogger";

export function createMetricsRouter(): Router {
  const router = Router();

  router.get("/metrics", async (_req, res) => {
    let dbUp = 0;
    const jobCounts: Record<string, number> = {
      pending: 0,
      running: 0,
      completed: 0,
      failed: 0,
      dead_letter: 0,
    };

    try {
      const pool = getPool();
      await pool.query("SELECT 1");
      dbUp = 1;

      const jobsRes = await pool.query<{ status: string; total: string }>(
        "SELECT status, COUNT(*)::text AS total FROM integrations.integration_jobs GROUP BY status",
      );
      for (const row of jobsRes.rows) {
        jobCounts[row.status] = Number.parseInt(row.total, 10);
      }
    } catch {
      dbUp = 0;
    }

    const avgLatencyMs =
      requestMetrics.totalRequests > 0
        ? Number((requestMetrics.totalDurationMs / requestMetrics.totalRequests).toFixed(2))
        : 0;

    const lines = [
      "# HELP supplysphere_api_http_requests_total Total HTTP requests handled by API",
      "# TYPE supplysphere_api_http_requests_total counter",
      `supplysphere_api_http_requests_total ${requestMetrics.totalRequests}`,
      "# HELP supplysphere_api_http_errors_total Total HTTP 4xx/5xx responses",
      "# TYPE supplysphere_api_http_errors_total counter",
      `supplysphere_api_http_errors_total ${requestMetrics.errorResponses}`,
      "# HELP supplysphere_api_http_avg_duration_ms Average HTTP request latency in milliseconds",
      "# TYPE supplysphere_api_http_avg_duration_ms gauge",
      `supplysphere_api_http_avg_duration_ms ${avgLatencyMs}`,
      "# HELP supplysphere_api_db_up PostgreSQL connectivity status (1=up, 0=down)",
      "# TYPE supplysphere_api_db_up gauge",
      `supplysphere_api_db_up ${dbUp}`,
      "# HELP supplysphere_integration_jobs_total Integration jobs grouped by status",
      "# TYPE supplysphere_integration_jobs_total gauge",
      ...Object.entries(jobCounts).map(
        ([status, count]) => `supplysphere_integration_jobs_total{status="${status}"} ${count}`,
      ),
      "",
    ];

    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.status(200).send(lines.join("\n"));
  });

  return router;
}

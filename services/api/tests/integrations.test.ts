import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config/env";
import { runMigrations } from "../src/db/migrate";
import { closePool, getPool } from "../src/db/pool";
import { runSeed } from "../src/db/seed";
import { signHmacSha256 } from "../src/routes/integrations";

const config = loadConfig();
const app = createApp({
  config,
  isShuttingDown: () => false,
});

async function loginAs(email: string): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({
    email,
    password: process.env.SEED_DEFAULT_PASSWORD ?? "SupplySphere!2026",
  });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

describe("SupplySphere Integrations, Webhooks, Barcode Scan, CSV & Jobs", () => {
  let procurementToken: string;
  let warehouseToken: string;
  let whNorthId: string;
  let unitPcsId: string;
  let saRotorId: string;

  beforeAll(async () => {
    const pool = getPool();
    await runMigrations(pool);
    await runSeed(pool);

    [procurementToken, warehouseToken] = await Promise.all([
      loginAs("procurement@supplysphere.io"),
      loginAs("warehouse@supplysphere.io"),
    ]);

    whNorthId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.warehouses WHERE code = 'WH-NORTH'")).rows[0].id;
    unitPcsId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.units WHERE code = 'pcs'")).rows[0].id;
    saRotorId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.items WHERE sku = 'SA-ROTOR-01'")).rows[0].id;
  });

  afterAll(async () => {
    await closePool();
  });

  it("verifies supplier webhook HMAC signature, updates PO, and deduplicates replays", async () => {
    const secret = process.env.SUPPLIER_WEBHOOK_SECRET ?? "dev-supplier-webhook-secret";
    const payload = {
      eventId: "evt-sup-2026-001",
      eventType: "po.acknowledged",
      poNumber: "PO-2026-0002",
      expectedAt: "2026-02-15T12:00:00.000Z",
    };
    const sig = `sha256=${signHmacSha256(JSON.stringify(payload), secret)}`;

    // Invalid signature -> 401
    const badRes = await request(app)
      .post("/api/v1/webhooks/supplier")
      .set("X-Supplier-Signature", "sha256=invalid")
      .send(payload);
    expect(badRes.status).toBe(401);
    expect(badRes.body.error.code).toBe("INVALID_WEBHOOK_SIGNATURE");

    // Valid signature -> 200 and PO acknowledged
    const okRes = await request(app)
      .post("/api/v1/webhooks/supplier")
      .set("X-Supplier-Signature", sig)
      .send(payload);
    expect(okRes.status).toBe(200);
    expect(okRes.body.deduplicated).toBe(false);
    expect(okRes.body.poStatus).toBe("acknowledged");

    // Duplicate eventId -> deduplicated
    const replayRes = await request(app)
      .post("/api/v1/webhooks/supplier")
      .set("X-Supplier-Signature", sig)
      .send(payload);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.deduplicated).toBe(true);
  });

  it("generates shipping sandbox label for a valid dispatch", async () => {
    const pool = getPool();
    const dispRes = await pool.query<{ id: string }>(
      `INSERT INTO warehouse.dispatches
         (dispatch_number, warehouse_id, item_id, dispatched_qty, unit_id, destination, status)
       VALUES ('DISP-LABEL-01', $1, $2, 2, $3, 'Chicago Hub', 'pending')
       RETURNING id`,
      [whNorthId, saRotorId, unitPcsId],
    );
    const dispatchId = dispRes.rows[0].id;

    const labelRes = await request(app)
      .post(`/api/v1/dispatches/${dispatchId}/label`)
      .set("Authorization", `Bearer ${warehouseToken}`)
      .send({ carrier: "FEDEX", serviceLevel: "PRIORITY" });

    expect(labelRes.status).toBe(200);
    expect(labelRes.body.label.carrier).toBe("FEDEX");
    expect(labelRes.body.label.trackingNumber).toMatch(/^SS-FEDEX-/);
  });

  it("resolves item SKU, batch number, and bin code via barcode/QR scan endpoint", async () => {
    const itemScan = await request(app)
      .get("/api/v1/warehouse/scan/RM-AL-6061")
      .set("Authorization", `Bearer ${warehouseToken}`);
    expect(itemScan.status).toBe(200);
    expect(itemScan.body.type).toBe("item");
    expect(itemScan.body.item.onHand).toBeGreaterThan(0);

    const batchScan = await request(app)
      .get("/api/v1/warehouse/scan/BATCH-AL-2026-001")
      .set("Authorization", `Bearer ${warehouseToken}`);
    expect(batchScan.status).toBe(200);
    expect(batchScan.body.type).toBe("batch");
    expect(batchScan.body.batch.qcStatus).toBe("passed");

    const binScan = await request(app)
      .get("/api/v1/warehouse/scan/N-A1-01")
      .set("Authorization", `Bearer ${warehouseToken}`);
    expect(binScan.status).toBe(200);
    expect(binScan.body.type).toBe("bin");
    expect(binScan.body.bin.warehouseCode).toBe("WH-NORTH");
  });

  it("imports valid CSV rows, reports row-level validation errors, and exports inventory CSV", async () => {
    const csvPayload = [
      "sku,name,itemType,unitCode,reorderPoint",
      "RM-STEEL-304,Stainless Steel 304 Bar,raw_material,kg,150",
      "BAD-ROW,Missing Valid Type,invalid_type,kg,10",
      "RM-BAD-UNIT,Unknown Unit Item,raw_material,oz,5",
    ].join("\n");

    const importRes = await request(app)
      .post("/api/v1/integrations/import/items")
      .set("Authorization", `Bearer ${procurementToken}`)
      .send({ csv: csvPayload });

    expect(importRes.status).toBe(200);
    expect(importRes.body.totalRows).toBe(3);
    expect(importRes.body.acceptedCount).toBe(1);
    expect(importRes.body.rejectedCount).toBe(2);
    expect(importRes.body.errors).toHaveLength(2);

    const exportRes = await request(app)
      .get("/api/v1/integrations/export/inventory")
      .set("Authorization", `Bearer ${warehouseToken}`);

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers["content-type"]).toContain("text/csv");
    expect(exportRes.text).toContain("sku,name,warehouseCode,onHand,reserved,available");
    expect(exportRes.text).toContain("RM-AL-6061");
  });

  it("lists failed/dead-letter jobs and retries them idempotently", async () => {
    const pool = getPool();
    const jobRes = await pool.query<{ id: string }>(
      `INSERT INTO integrations.integration_jobs
         (queue_name, job_key, payload, status, attempts, max_attempts, last_error)
       VALUES ('webhook-delivery', 'job-test-retry-1', '{"poNumber":"PO-2026-0001"}', 'dead_letter', 5, 5, 'Connection timeout')
       RETURNING id`,
    );
    const jobId = jobRes.rows[0].id;

    const listRes = await request(app)
      .get("/api/v1/jobs?status=dead_letter")
      .set("Authorization", `Bearer ${procurementToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.some((j: { id: string }) => j.id === jobId)).toBe(true);

    const retryRes = await request(app)
      .post(`/api/v1/jobs/${jobId}/retry`)
      .set("Authorization", `Bearer ${procurementToken}`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.job.status).toBe("pending");
    expect(retryRes.body.job.idempotentReplay).toBe(false);

    // Idempotent second retry
    const replayRetry = await request(app)
      .post(`/api/v1/jobs/${jobId}/retry`)
      .set("Authorization", `Bearer ${procurementToken}`);
    expect(replayRetry.status).toBe(200);
    expect(replayRetry.body.job.idempotentReplay).toBe(true);
  });
});

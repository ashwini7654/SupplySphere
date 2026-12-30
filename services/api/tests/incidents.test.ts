import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config/env";
import { runMigrations } from "../src/db/migrate";
import { closePool, getPool } from "../src/db/pool";
import { runSeed } from "../src/db/seed";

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

describe("SupplySphere Incident Regression Suite", () => {
  let procurementToken: string;
  let warehouseToken: string;
  let plannerToken: string;

  let whNorthId: string;
  let binNorthId: string;
  let supplierApexId: string;
  let unitKgId: string;
  let unitPcsId: string;
  let rmAlId: string;
  let saRotorId: string;

  beforeAll(async () => {
    const pool = getPool();
    await runMigrations(pool);
    await runSeed(pool);

    [procurementToken, warehouseToken, plannerToken] = await Promise.all([
      loginAs("procurement@supplysphere.io"),
      loginAs("warehouse@supplysphere.io"),
      loginAs("planner@supplysphere.io"),
    ]);

    whNorthId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.warehouses WHERE code = 'WH-NORTH'")).rows[0].id;
    binNorthId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.bins WHERE warehouse_id = $1 AND code = 'N-A1-01'", [whNorthId])).rows[0].id;
    supplierApexId = (await pool.query<{ id: string }>("SELECT id FROM procurement.suppliers WHERE code = 'SUP-APEX'")).rows[0].id;
    unitKgId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.units WHERE code = 'kg'")).rows[0].id;
    unitPcsId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.units WHERE code = 'pcs'")).rows[0].id;
    rmAlId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.items WHERE sku = 'RM-AL-6061'")).rows[0].id;
    saRotorId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.items WHERE sku = 'SA-ROTOR-01'")).rows[0].id;
  });

  afterAll(async () => {
    await closePool();
  });

  it("reconciles inventory balances accurately against inventory_ledger deltas", async () => {
    const beforeRes = await request(app)
      .get(`/api/v1/inventory/balances?warehouseId=${whNorthId}&itemId=${rmAlId}`)
      .set("Authorization", `Bearer ${warehouseToken}`);
    expect(beforeRes.status).toBe(200);
    const beforeOnHand = beforeRes.body.items[0].onHand as number;

    const adjRes = await request(app)
      .post("/api/v1/warehouse/adjustments")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "inc-reconcile-01")
      .send({
        itemId: rmAlId,
        warehouseId: whNorthId,
        binId: binNorthId,
        unitId: unitKgId,
        deltaQty: -5,
        reason: "Cycle count reconciliation",
      });
    expect(adjRes.status).toBe(201);

    const afterRes = await request(app)
      .get(`/api/v1/inventory/balances?warehouseId=${whNorthId}&itemId=${rmAlId}`)
      .set("Authorization", `Bearer ${warehouseToken}`);
    expect(afterRes.status).toBe(200);
    expect(afterRes.body.items[0].onHand).toBe(beforeOnHand - 5);
  });

  it("prevents duplicate goods receipt ledger entries on idempotent replay", async () => {
    const poRes = await request(app)
      .post("/api/v1/purchase-orders")
      .set("Authorization", `Bearer ${procurementToken}`)
      .send({
        poNumber: "PO-2026-INC-DUP",
        supplierId: supplierApexId,
        warehouseId: whNorthId,
        lines: [{ itemId: rmAlId, unitId: unitKgId, orderedQty: 20, unitPrice: 25 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.purchaseOrder.id;
    const poLineId = poRes.body.purchaseOrder.lines[0].id;

    await request(app)
      .post(`/api/v1/purchase-orders/${poId}/approve`)
      .set("Authorization", `Bearer ${procurementToken}`);

    const grPayload = {
      receiptNumber: "GR-2026-INC-DUP",
      purchaseOrderId: poId,
      lines: [{ poLineId, binId: binNorthId, batchNumber: "BATCH-INC-DUP-01", receivedQty: 20 }],
    };

    const first = await request(app)
      .post("/api/v1/goods-receipts")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "inc-dup-gr-01")
      .send(grPayload);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post("/api/v1/goods-receipts")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "inc-dup-gr-01")
      .send(grPayload);
    expect(replay.status).toBe(201);
    expect(replay.headers["x-idempotent-replay"]).toBe("true");

    const pool = getPool();
    const ledgerCount = await pool.query<{ total: string }>(
      `SELECT COUNT(*) AS total FROM warehouse.inventory_ledger
       WHERE reference_type = 'goods_receipt' AND reference_id = $1`,
      [first.body.goodsReceipt.id],
    );
    expect(Number.parseInt(ledgerCount.rows[0].total, 10)).toBe(1);
  });

  it("pins work order to its BOM version even after a newer BOM version is activated", async () => {
    const bomRes = await request(app)
      .post("/api/v1/boms")
      .set("Authorization", `Bearer ${plannerToken}`)
      .send({
        itemId: saRotorId,
        code: "BOM-PIN-TEST",
        name: "BOM Pinning Regression",
        lines: [{ componentItemId: rmAlId, quantity: 2, unitId: unitKgId, scrapFactor: 0 }],
      });
    expect(bomRes.status).toBe(201);
    const bomId = bomRes.body.bom.id;
    const v1Id = bomRes.body.bom.activeVersionId;

    const woRes = await request(app)
      .post("/api/v1/work-orders")
      .set("Authorization", `Bearer ${plannerToken}`)
      .send({
        woNumber: "WO-PIN-01",
        itemId: saRotorId,
        bomVersionId: v1Id,
        warehouseId: whNorthId,
        plannedQty: 3,
      });
    expect(woRes.status).toBe(201);
    expect(woRes.body.workOrder.bomVersionId).toBe(v1Id);

    // Create & activate v2 with quantity=5
    const v2Res = await request(app)
      .post(`/api/v1/boms/${bomId}/versions`)
      .set("Authorization", `Bearer ${plannerToken}`)
      .send({
        lines: [{ componentItemId: rmAlId, quantity: 5, unitId: unitKgId, scrapFactor: 0 }],
      });
    expect(v2Res.status).toBe(201);
    const v2Id = v2Res.body.version.id;

    const actRes = await request(app)
      .post(`/api/v1/boms/${bomId}/versions/${v2Id}/activate`)
      .set("Authorization", `Bearer ${plannerToken}`);
    expect(actRes.status).toBe(200);

    // Work order remains pinned to v1Id and reserves 3 * 2 = 6 kg (not 3 * 5 = 15 kg)
    const reserveRes = await request(app)
      .post(`/api/v1/work-orders/${woRes.body.workOrder.id}/reserve`)
      .set("Authorization", `Bearer ${plannerToken}`);
    expect(reserveRes.status).toBe(201);
    expect(reserveRes.body.reservations[0].reservedQty).toBe(6);
  });

  it("exposes Prometheus-style /metrics endpoint", async () => {
    const res = await request(app).get("/metrics");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.text).toContain("supplysphere_api_http_requests_total");
    expect(res.text).toContain("supplysphere_api_db_up 1");
  });
});

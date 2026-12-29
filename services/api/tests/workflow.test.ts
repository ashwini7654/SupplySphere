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

describe("SupplySphere Core APIs, Concurrency, Idempotency & Quality Gate", () => {
  let procurementToken: string;
  let warehouseToken: string;
  let plannerToken: string;
  let qualityToken: string;

  let whNorthId: string;
  let binNorthId: string;
  let supplierApexId: string;
  let unitKgId: string;
  let unitPcsId: string;
  let rmAlId: string;
  let rmCuId: string;
  let saRotorId: string;
  let bomRotorId: string;
  let bomRotorVerId: string;

  beforeAll(async () => {
    const pool = getPool();
    await runMigrations(pool);
    await runSeed(pool);

    [procurementToken, warehouseToken, plannerToken, qualityToken] = await Promise.all([
      loginAs("procurement@supplysphere.io"),
      loginAs("warehouse@supplysphere.io"),
      loginAs("planner@supplysphere.io"),
      loginAs("quality@supplysphere.io"),
    ]);

    whNorthId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.warehouses WHERE code = 'WH-NORTH'")).rows[0].id;
    binNorthId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.bins WHERE warehouse_id = $1 AND code = 'N-A1-01'", [whNorthId])).rows[0].id;
    supplierApexId = (await pool.query<{ id: string }>("SELECT id FROM procurement.suppliers WHERE code = 'SUP-APEX'")).rows[0].id;
    unitKgId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.units WHERE code = 'kg'")).rows[0].id;
    unitPcsId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.units WHERE code = 'pcs'")).rows[0].id;
    rmAlId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.items WHERE sku = 'RM-AL-6061'")).rows[0].id;
    rmCuId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.items WHERE sku = 'RM-CU-WIRE'")).rows[0].id;
    saRotorId = (await pool.query<{ id: string }>("SELECT id FROM warehouse.items WHERE sku = 'SA-ROTOR-01'")).rows[0].id;
    bomRotorId = (await pool.query<{ id: string }>("SELECT id FROM planning.boms WHERE code = 'BOM-SA-ROTOR-01'")).rows[0].id;
    bomRotorVerId = (await pool.query<{ id: string }>("SELECT id FROM planning.bom_versions WHERE bom_id = $1 AND status = 'active'", [bomRotorId])).rows[0].id;
  });

  afterAll(async () => {
    await closePool();
  });

  it("verifies unit conversion math and BOM explosion", async () => {
    const convRes = await request(app)
      .get("/api/v1/units/convert?from=kg&to=g&qty=2.5")
      .set("Authorization", `Bearer ${plannerToken}`);

    expect(convRes.status).toBe(200);
    expect(convRes.body.convertedQty).toBe(2500);

    const explodeRes = await request(app)
      .post(`/api/v1/boms/${bomRotorId}/explode`)
      .set("Authorization", `Bearer ${plannerToken}`)
      .send({ quantity: 10 });

    expect(explodeRes.status).toBe(200);
    expect(explodeRes.body.requirements).toHaveLength(2);
    const alReq = explodeRes.body.requirements.find((r: { sku: string }) => r.sku === "RM-AL-6061");
    // 10 * 2.5 * (1 + 0.02) = 25.5 kg
    expect(alReq.requiredQty).toBe(25.5);
  });

  it("enforces idempotency on goods receipts and prevents double-counting ledger", async () => {
    // Create and approve PO for Copper Wire (RM-CU-WIRE)
    const poRes = await request(app)
      .post("/api/v1/purchase-orders")
      .set("Authorization", `Bearer ${procurementToken}`)
      .send({
        poNumber: "PO-2026-IDEM-01",
        supplierId: supplierApexId,
        warehouseId: whNorthId,
        lines: [{ itemId: rmCuId, unitId: unitKgId, orderedQty: 50, unitPrice: 40 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.purchaseOrder.id;
    const poLineId = poRes.body.purchaseOrder.lines[0].id;

    const approveRes = await request(app)
      .post(`/api/v1/purchase-orders/${poId}/approve`)
      .set("Authorization", `Bearer ${procurementToken}`);
    expect(approveRes.status).toBe(200);

    const grPayload = {
      receiptNumber: "GR-2026-IDEM-01",
      purchaseOrderId: poId,
      lines: [{ poLineId, binId: binNorthId, batchNumber: "BATCH-CU-IDEM-01", receivedQty: 50 }],
    };

    const firstGr = await request(app)
      .post("/api/v1/goods-receipts")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "idem-gr-001")
      .send(grPayload);
    expect(firstGr.status).toBe(201);

    // Replay with same Idempotency-Key and same payload
    const replayGr = await request(app)
      .post("/api/v1/goods-receipts")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "idem-gr-001")
      .send(grPayload);
    expect(replayGr.status).toBe(201);
    expect(replayGr.headers["x-idempotent-replay"]).toBe("true");
    expect(replayGr.body.goodsReceipt.id).toBe(firstGr.body.goodsReceipt.id);

    // Replay with same Idempotency-Key but different payload -> 409
    const conflictGr = await request(app)
      .post("/api/v1/goods-receipts")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "idem-gr-001")
      .send({ ...grPayload, receiptNumber: "GR-2026-IDEM-DIFFERENT" });
    expect(conflictGr.status).toBe(409);
    expect(conflictGr.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("executes end-to-end production workflow, quality gate, dispatch, and batch trace", async () => {
    const woRes = await request(app)
      .post("/api/v1/work-orders")
      .set("Authorization", `Bearer ${plannerToken}`)
      .send({
        woNumber: "WO-2026-E2E-01",
        itemId: saRotorId,
        bomVersionId: bomRotorVerId,
        warehouseId: whNorthId,
        plannedQty: 5,
      });
    expect(woRes.status).toBe(201);
    const woId = woRes.body.workOrder.id;

    const reserveRes = await request(app)
      .post(`/api/v1/work-orders/${woId}/reserve`)
      .set("Authorization", `Bearer ${plannerToken}`);
    expect(reserveRes.status).toBe(201);
    expect(reserveRes.body.reservations.length).toBeGreaterThanOrEqual(2);

    const releaseRes = await request(app)
      .post(`/api/v1/work-orders/${woId}/release`)
      .set("Authorization", `Bearer ${plannerToken}`);
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.status).toBe("released");

    const consumeRes = await request(app)
      .post(`/api/v1/work-orders/${woId}/consume`)
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "consume-e2e-01");
    expect(consumeRes.status).toBe(200);
    expect(consumeRes.body.status).toBe("in_progress");

    const outputRes = await request(app)
      .post(`/api/v1/work-orders/${woId}/output`)
      .set("Authorization", `Bearer ${plannerToken}`)
      .set("Idempotency-Key", "output-e2e-01")
      .send({
        binId: binNorthId,
        batchNumber: "BATCH-ROTOR-E2E-01",
        producedQty: 5,
      });
    expect(outputRes.status).toBe(201);
    expect(outputRes.body.output.qcStatus).toBe("quarantined");
    expect(outputRes.body.output.workOrderStatus).toBe("completed");

    const { batchId, qualityInspectionId } = outputRes.body.output;

    // Quality Gate: dispatching a quarantined batch must fail with 409 QUALITY_HOLD
    const blockedDispatch = await request(app)
      .post("/api/v1/dispatches")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "disp-blocked-01")
      .send({
        dispatchNumber: "DISP-BLOCKED-01",
        warehouseId: whNorthId,
        binId: binNorthId,
        itemId: saRotorId,
        batchId,
        dispatchedQty: 5,
        unitId: unitPcsId,
        destination: "Assembly Line 2",
      });
    expect(blockedDispatch.status).toBe(409);
    expect(blockedDispatch.body.error.code).toBe("QUALITY_HOLD");

    // Quality Inspector releases the batch
    const qcDecide = await request(app)
      .post(`/api/v1/quality-inspections/${qualityInspectionId}/decide`)
      .set("Authorization", `Bearer ${qualityToken}`)
      .send({ decision: "released", notes: "Passed dimensional inspection" });
    expect(qcDecide.status).toBe(200);
    expect(qcDecide.body.inspection.status).toBe("released");

    // Dispatch succeeds after QC release
    const dispatchRes = await request(app)
      .post("/api/v1/dispatches")
      .set("Authorization", `Bearer ${warehouseToken}`)
      .set("Idempotency-Key", "disp-released-01")
      .send({
        dispatchNumber: "DISP-RELEASED-01",
        warehouseId: whNorthId,
        binId: binNorthId,
        itemId: saRotorId,
        batchId,
        dispatchedQty: 5,
        unitId: unitPcsId,
        destination: "Assembly Line 2",
      });
    expect(dispatchRes.status).toBe(201);
    expect(dispatchRes.body.dispatch.status).toBe("shipped");

    // Batch traceability shows production output, QC inspection, and dispatch
    const traceRes = await request(app)
      .get(`/api/v1/inventory/batches/${batchId}/trace`)
      .set("Authorization", `Bearer ${warehouseToken}`);
    expect(traceRes.status).toBe(200);
    expect(traceRes.body.movements).toHaveLength(2);
    expect(traceRes.body.qualityInspections).toHaveLength(1);
    expect(traceRes.body.dispatches).toHaveLength(1);
  });

  it("prevents over-allocation under parallel concurrent reserve requests", async () => {
    const pool = getPool();
    // Create a dedicated warehouse + item with exactly 10 units in stock
    const whId = (
      await pool.query<{ id: string }>(
        `INSERT INTO warehouse.warehouses (code, name, location)
         VALUES ('WH-CONC', 'Concurrency Test Hub', 'Denver, CO')
         RETURNING id`,
      )
    ).rows[0].id;

    const binId = (
      await pool.query<{ id: string }>(
        `INSERT INTO warehouse.bins (warehouse_id, code, zone)
         VALUES ($1, 'C-01', 'general') RETURNING id`,
        [whId],
      )
    ).rows[0].id;

    const concItemId = (
      await pool.query<{ id: string }>(
        `INSERT INTO warehouse.items (sku, name, item_type, base_unit_id)
         VALUES ('RM-CONC-01', 'Titanium Shaft', 'raw_material', $1) RETURNING id`,
        [unitPcsId],
      )
    ).rows[0].id;

    const concFgId = (
      await pool.query<{ id: string }>(
        `INSERT INTO warehouse.items (sku, name, item_type, base_unit_id)
         VALUES ('FG-CONC-01', 'Titanium Assembly', 'finished_good', $1) RETURNING id`,
        [unitPcsId],
      )
    ).rows[0].id;

    const batchId = (
      await pool.query<{ id: string }>(
        `INSERT INTO warehouse.batches (batch_number, item_id, qc_status)
         VALUES ('BATCH-CONC-01', $1, 'released') RETURNING id`,
        [concItemId],
      )
    ).rows[0].id;

    // Seed exactly 10 units
    await pool.query(
      `INSERT INTO warehouse.inventory_ledger
         (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reason)
       VALUES ($1, $2, $3, $4, 'receipt', 10, $5, 'seed', 'Concurrency test stock')`,
      [concItemId, whId, binId, batchId, unitPcsId],
    );

    const bomRes = await request(app)
      .post("/api/v1/boms")
      .set("Authorization", `Bearer ${plannerToken}`)
      .send({
        itemId: concFgId,
        code: "BOM-CONC-01",
        name: "Concurrency BOM",
        lines: [{ componentItemId: concItemId, quantity: 1, unitId: unitPcsId, scrapFactor: 0 }],
      });
    expect(bomRes.status).toBe(201);
    const bomVerId = bomRes.body.bom.activeVersionId;

    // Create 3 work orders each requiring 4 units (total 12 > 10 available -> max 2 can succeed)
    const woIds: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      const wo = await request(app)
        .post("/api/v1/work-orders")
        .set("Authorization", `Bearer ${plannerToken}`)
        .send({
          woNumber: `WO-CONC-${i}`,
          itemId: concFgId,
          bomVersionId: bomVerId,
          warehouseId: whId,
          plannedQty: 4,
        });
      expect(wo.status).toBe(201);
      woIds.push(wo.body.workOrder.id);
    }

    const results = await Promise.all(
      woIds.map((id) =>
        request(app)
          .post(`/api/v1/work-orders/${id}/reserve`)
          .set("Authorization", `Bearer ${plannerToken}`),
      ),
    );

    const successes = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409 && r.body.error.code === "INSUFFICIENT_STOCK");

    expect(successes).toHaveLength(2);
    expect(conflicts).toHaveLength(1);

    const reservedRes = await pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(reserved_qty), 0) AS total
       FROM warehouse.stock_reservations
       WHERE item_id = $1 AND warehouse_id = $2 AND status = 'active'`,
      [concItemId, whId],
    );
    expect(Number.parseFloat(reservedRes.rows[0].total)).toBe(8);
  });
});

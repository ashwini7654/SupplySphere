import { Router } from "express";
import { z } from "zod";
import { getPool, withTransaction } from "../db/pool";
import { AuthRepository } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import { buildPaginatedResponse, parsePagination } from "../lib/pagination";
import {
  assertWarehouseScope,
  authenticate,
  requirePermission,
  requireRole,
} from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { requireIdempotency } from "../middleware/idempotency";
import { validateBody } from "../middleware/validate";

const decideInspectionSchema = z.object({
  decision: z.enum(["released", "rejected", "scrap"]),
  notes: z.string().max(1000).default(""),
});

const createDispatchSchema = z.object({
  dispatchNumber: z.string().min(3).max(64),
  warehouseId: z.string().uuid(),
  binId: z.string().uuid(),
  itemId: z.string().uuid(),
  batchId: z.string().uuid(),
  dispatchedQty: z.number().positive(),
  unitId: z.string().uuid(),
  destination: z.string().min(2).max(255),
});

export function createQualityAndDispatchRouter(
  authRepo: AuthRepository = new AuthRepository(),
): Router {
  const router = Router();

  router.get(
    "/quality-inspections",
    authenticate,
    requirePermission("quality:inspection:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const statusFilter = typeof req.query.status === "string" ? req.query.status : null;
        const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);

        const countRes = await pool.query<{ total: string }>(
          `SELECT COUNT(*) AS total FROM quality.quality_inspections
           WHERE ($1::text IS NULL OR status = $1)`,
          [statusFilter],
        );
        const { rows } = await pool.query(
          `SELECT id, inspection_number AS "inspectionNumber", reference_type AS "referenceType",
                  reference_id AS "referenceId", batch_id AS "batchId", status, notes,
                  inspected_at AS "inspectedAt", created_at AS "createdAt"
           FROM quality.quality_inspections
           WHERE ($1::text IS NULL OR status = $1)
           ORDER BY created_at DESC
           LIMIT $2 OFFSET $3`,
          [statusFilter, limit, offset],
        );

        res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/quality-inspections/:id/decide",
    authenticate,
    requireRole("quality_inspector"),
    requirePermission("quality:inspection:write"),
    validateBody(decideInspectionSchema),
    async (req, res, next) => {
      try {
        const inspectionId = String(req.params.id);
        const { decision, notes } = req.body as z.infer<typeof decideInspectionSchema>;
        const pool = getPool();

        const updated = await withTransaction(async (client) => {
          const qcRes = await client.query<{
            id: string;
            batch_id: string | null;
            status: string;
          }>(
            `SELECT id, batch_id, status
             FROM quality.quality_inspections
             WHERE id = $1
             FOR UPDATE`,
            [inspectionId],
          );

          if (qcRes.rows.length === 0) {
            throw new AppError("Quality inspection not found", 404, "NOT_FOUND");
          }

          const qc = qcRes.rows[0];
          await client.query(
            `UPDATE quality.quality_inspections
             SET status = $2, inspector_id = $3, notes = $4, inspected_at = NOW()
             WHERE id = $1`,
            [qc.id, decision, req.user!.id, notes],
          );

          if (qc.batch_id) {
            await client.query(
              `UPDATE warehouse.batches
               SET qc_status = $2
               WHERE id = $1`,
              [qc.batch_id, decision],
            );
          }

          return {
            id: qc.id,
            batchId: qc.batch_id,
            previousStatus: qc.status,
            status: decision,
          };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "quality.inspection.decide",
          resourceType: "quality_inspection",
          resourceId: inspectionId,
          beforeState: { status: updated.previousStatus },
          afterState: { status: updated.status, batchId: updated.batchId },
        });

        res.status(200).json({ inspection: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/dispatches",
    authenticate,
    requirePermission("warehouse:stock:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
        const countRes = await pool.query<{ total: string }>(
          "SELECT COUNT(*) AS total FROM warehouse.dispatches",
        );
        const { rows } = await pool.query(
          `SELECT id, dispatch_number AS "dispatchNumber", warehouse_id AS "warehouseId",
                  item_id AS "itemId", batch_id AS "batchId", dispatched_qty::float8 AS "dispatchedQty",
                  destination, status, dispatched_at AS "dispatchedAt"
           FROM warehouse.dispatches
           ORDER BY created_at DESC
           LIMIT $1 OFFSET $2`,
          [limit, offset],
        );

        res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/dispatches",
    authenticate,
    requireRole("warehouse_operator"),
    requirePermission("warehouse:dispatch:write"),
    requireIdempotency,
    validateBody(createDispatchSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createDispatchSchema>;
        assertWarehouseScope(req.user!, body.warehouseId);
        const pool = getPool();

        const created = await withTransaction(async (client) => {
          const batchRes = await client.query<{
            id: string;
            batch_number: string;
            qc_status: string;
          }>(
            `SELECT id, batch_number, qc_status
             FROM warehouse.batches
             WHERE id = $1
             FOR UPDATE`,
            [body.batchId],
          );

          if (batchRes.rows.length === 0) {
            throw new AppError("Batch not found", 404, "NOT_FOUND");
          }

          const batch = batchRes.rows[0];
          if (batch.qc_status !== "released" && batch.qc_status !== "passed") {
            throw new AppError(
              `Batch ${batch.batch_number} cannot be dispatched in QC status '${batch.qc_status}'`,
              409,
              "QUALITY_HOLD",
            );
          }

          const balRes = await client.query<{ on_hand: string }>(
            `SELECT COALESCE(SUM(delta_qty), 0) AS on_hand
             FROM warehouse.inventory_ledger
             WHERE item_id = $1 AND warehouse_id = $2 AND batch_id = $3`,
            [body.itemId, body.warehouseId, body.batchId],
          );
          const onHand = Number.parseFloat(balRes.rows[0].on_hand);
          if (onHand < body.dispatchedQty) {
            throw new AppError(
              `Insufficient batch balance to dispatch: available ${onHand}, requested ${body.dispatchedQty}`,
              409,
              "INSUFFICIENT_STOCK",
            );
          }

          const dispRes = await client.query<{ id: string; dispatch_number: string; status: string }>(
            `INSERT INTO warehouse.dispatches
               (dispatch_number, warehouse_id, item_id, batch_id, dispatched_qty, unit_id, destination, status, dispatched_by, dispatched_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'shipped', $8, NOW())
             RETURNING id, dispatch_number, status`,
            [
              body.dispatchNumber,
              body.warehouseId,
              body.itemId,
              body.batchId,
              body.dispatchedQty,
              body.unitId,
              body.destination,
              req.user!.id,
            ],
          );

          const ledgerRes = await client.query<{ id: string }>(
            `INSERT INTO warehouse.inventory_ledger
               (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reference_id, reason, created_by)
             VALUES ($1, $2, $3, $4, 'dispatch', $5, $6, 'dispatch', $7, $8, $9)
             RETURNING id`,
            [
              body.itemId,
              body.warehouseId,
              body.binId,
              body.batchId,
              -body.dispatchedQty,
              body.unitId,
              dispRes.rows[0].id,
              `Dispatch ${dispRes.rows[0].dispatch_number} to ${body.destination}`,
              req.user!.id,
            ],
          );

          return {
            id: dispRes.rows[0].id,
            dispatchNumber: dispRes.rows[0].dispatch_number,
            status: dispRes.rows[0].status,
            ledgerEntryId: ledgerRes.rows[0].id,
          };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "warehouse.dispatch.create",
          resourceType: "dispatch",
          resourceId: created.id,
          afterState: created,
        });

        res.status(201).json({ dispatch: created });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

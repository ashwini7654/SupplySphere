import { Router } from "express";
import { z } from "zod";
import { getPool } from "../db/pool";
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

const adjustmentSchema = z.object({
  itemId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  binId: z.string().uuid(),
  batchId: z.string().uuid().optional(),
  unitId: z.string().uuid(),
  deltaQty: z.number().refine((v) => v !== 0, "deltaQty must be non-zero"),
  reason: z.string().min(3).max(500),
});

export function createInventoryRouter(authRepo: AuthRepository = new AuthRepository()): Router {
  const router = Router();

  router.get(
    "/inventory/balances",
    authenticate,
    requirePermission("warehouse:stock:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : null;
        const itemId = typeof req.query.itemId === "string" ? req.query.itemId : null;

        const { rows } = await pool.query(
          `WITH ledger_totals AS (
             SELECT item_id, warehouse_id, SUM(delta_qty) AS on_hand
             FROM warehouse.inventory_ledger
             WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
               AND ($2::uuid IS NULL OR item_id = $2::uuid)
             GROUP BY item_id, warehouse_id
           ),
           reserved_totals AS (
             SELECT item_id, warehouse_id, SUM(reserved_qty) AS reserved
             FROM warehouse.stock_reservations
             WHERE status = 'active'
               AND ($1::uuid IS NULL OR warehouse_id = $1::uuid)
               AND ($2::uuid IS NULL OR item_id = $2::uuid)
             GROUP BY item_id, warehouse_id
           )
           SELECT l.item_id AS "itemId",
                  i.sku,
                  i.name AS "itemName",
                  l.warehouse_id AS "warehouseId",
                  w.code AS "warehouseCode",
                  l.on_hand::float8 AS "onHand",
                  COALESCE(r.reserved, 0)::float8 AS "reserved",
                  (l.on_hand - COALESCE(r.reserved, 0))::float8 AS "available"
           FROM ledger_totals l
           JOIN warehouse.items i ON i.id = l.item_id
           JOIN warehouse.warehouses w ON w.id = l.warehouse_id
           LEFT JOIN reserved_totals r ON r.item_id = l.item_id AND r.warehouse_id = l.warehouse_id
           ORDER BY w.code ASC, i.sku ASC`,
          [warehouseId, itemId],
        );

        res.status(200).json({ items: rows });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/inventory/ledger",
    authenticate,
    requirePermission("warehouse:stock:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : null;
        const itemId = typeof req.query.itemId === "string" ? req.query.itemId : null;
        const batchId = typeof req.query.batchId === "string" ? req.query.batchId : null;
        const movementType = typeof req.query.movementType === "string" ? req.query.movementType : null;
        const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);

        const countRes = await pool.query<{ total: string }>(
          `SELECT COUNT(*) AS total FROM warehouse.inventory_ledger
           WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
             AND ($2::uuid IS NULL OR item_id = $2::uuid)
             AND ($3::uuid IS NULL OR batch_id = $3::uuid)
             AND ($4::text IS NULL OR movement_type = $4)`,
          [warehouseId, itemId, batchId, movementType],
        );

        const { rows } = await pool.query(
          `SELECT id, item_id AS "itemId", warehouse_id AS "warehouseId", bin_id AS "binId",
                  batch_id AS "batchId", movement_type AS "movementType", delta_qty::float8 AS "deltaQty",
                  unit_id AS "unitId", reference_type AS "referenceType", reference_id AS "referenceId",
                  reason, created_by AS "createdBy", created_at AS "createdAt"
           FROM warehouse.inventory_ledger
           WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
             AND ($2::uuid IS NULL OR item_id = $2::uuid)
             AND ($3::uuid IS NULL OR batch_id = $3::uuid)
             AND ($4::text IS NULL OR movement_type = $4)
           ORDER BY created_at DESC
           LIMIT $5 OFFSET $6`,
          [warehouseId, itemId, batchId, movementType, limit, offset],
        );

        res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/inventory/batches/:id/trace",
    authenticate,
    requirePermission("warehouse:stock:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const batchId = String(req.params.id);

        const batchRes = await pool.query(
          `SELECT b.id, b.batch_number AS "batchNumber", b.item_id AS "itemId", i.sku, i.name AS "itemName",
                  b.supplier_id AS "supplierId", b.qc_status AS "qcStatus", b.created_at AS "createdAt"
           FROM warehouse.batches b
           JOIN warehouse.items i ON i.id = b.item_id
           WHERE b.id = $1`,
          [batchId],
        );

        if (batchRes.rows.length === 0) {
          throw new AppError("Batch not found", 404, "NOT_FOUND");
        }

        const [ledgerRes, qcRes, issuesRes, dispatchesRes] = await Promise.all([
          pool.query(
            `SELECT id, movement_type AS "movementType", delta_qty::float8 AS "deltaQty",
                    warehouse_id AS "warehouseId", reference_type AS "referenceType",
                    reference_id AS "referenceId", created_at AS "createdAt"
             FROM warehouse.inventory_ledger
             WHERE batch_id = $1
             ORDER BY created_at ASC`,
            [batchId],
          ),
          pool.query(
            `SELECT id, inspection_number AS "inspectionNumber", status, notes, inspected_at AS "inspectedAt"
             FROM quality.quality_inspections
             WHERE batch_id = $1
             ORDER BY created_at ASC`,
            [batchId],
          ),
          pool.query(
            `SELECT id, work_order_id AS "workOrderId", issued_qty::float8 AS "issuedQty", issued_at AS "issuedAt"
             FROM planning.material_issues
             WHERE batch_id = $1
             ORDER BY issued_at ASC`,
            [batchId],
          ),
          pool.query(
            `SELECT id, dispatch_number AS "dispatchNumber", destination, status,
                    dispatched_qty::float8 AS "dispatchedQty", dispatched_at AS "dispatchedAt"
             FROM warehouse.dispatches
             WHERE batch_id = $1
             ORDER BY created_at ASC`,
            [batchId],
          ),
        ]);

        res.status(200).json({
          batch: batchRes.rows[0],
          movements: ledgerRes.rows,
          qualityInspections: qcRes.rows,
          materialIssues: issuesRes.rows,
          dispatches: dispatchesRes.rows,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/warehouse/adjustments",
    authenticate,
    requireRole("warehouse_operator"),
    requirePermission("warehouse:stock:adjust"),
    requireIdempotency,
    validateBody(adjustmentSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof adjustmentSchema>;
        assertWarehouseScope(req.user!, body.warehouseId);

        const pool = getPool();
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO warehouse.inventory_ledger
             (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reason, created_by)
           VALUES ($1, $2, $3, $4, 'adjustment', $5, $6, 'manual_adjustment', $7, $8)
           RETURNING id`,
          [
            body.itemId,
            body.warehouseId,
            body.binId,
            body.batchId ?? null,
            body.deltaQty,
            body.unitId,
            body.reason,
            req.user!.id,
          ],
        );

        await recordAuditLog(authRepo, req, {
          action: "warehouse.stock.adjust",
          resourceType: "inventory_ledger",
          resourceId: rows[0].id,
          afterState: body,
        });

        res.status(201).json({ ledgerEntryId: rows[0].id });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

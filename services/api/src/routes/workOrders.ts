import { Router } from "express";
import { z } from "zod";
import { getPool, withTransaction } from "../db/pool";
import { AuthRepository } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import { buildPaginatedResponse, parsePagination } from "../lib/pagination";
import { authenticate, requirePermission, requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { requireIdempotency } from "../middleware/idempotency";
import { validateBody } from "../middleware/validate";

const createWorkOrderSchema = z.object({
  woNumber: z.string().min(3).max(64),
  itemId: z.string().uuid(),
  bomVersionId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  plannedQty: z.number().positive(),
  scheduledStart: z.string().datetime().optional(),
  scheduledEnd: z.string().datetime().optional(),
});

const outputWorkOrderSchema = z.object({
  binId: z.string().uuid(),
  batchNumber: z.string().min(2).max(64),
  producedQty: z.number().positive(),
});

export function createWorkOrderRouter(authRepo: AuthRepository = new AuthRepository()): Router {
  const router = Router();

  router.get(
    "/work-orders",
    authenticate,
    requirePermission("planning:wo:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const statusFilter = typeof req.query.status === "string" ? req.query.status : null;
        const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : null;
        const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);

        const countRes = await pool.query<{ total: string }>(
          `SELECT COUNT(*) AS total FROM planning.work_orders
           WHERE ($1::text IS NULL OR status = $1)
             AND ($2::uuid IS NULL OR warehouse_id = $2::uuid)`,
          [statusFilter, warehouseId],
        );

        const { rows } = await pool.query(
          `SELECT id, wo_number AS "woNumber", item_id AS "itemId", bom_version_id AS "bomVersionId",
                  warehouse_id AS "warehouseId", planned_qty::float8 AS "plannedQty",
                  produced_qty::float8 AS "producedQty", status, created_at AS "createdAt"
           FROM planning.work_orders
           WHERE ($1::text IS NULL OR status = $1)
             AND ($2::uuid IS NULL OR warehouse_id = $2::uuid)
           ORDER BY created_at DESC
           LIMIT $3 OFFSET $4`,
          [statusFilter, warehouseId, limit, offset],
        );

        res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/work-orders",
    authenticate,
    requireRole("production_planner"),
    requirePermission("planning:wo:write"),
    validateBody(createWorkOrderSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createWorkOrderSchema>;
        const pool = getPool();

        const { rows } = await pool.query(
          `INSERT INTO planning.work_orders
             (wo_number, item_id, bom_version_id, warehouse_id, planned_qty, status, scheduled_start, scheduled_end, created_by)
           VALUES ($1, $2, $3, $4, $5, 'planned', $6, $7, $8)
           RETURNING id, wo_number AS "woNumber", item_id AS "itemId", bom_version_id AS "bomVersionId",
                     warehouse_id AS "warehouseId", planned_qty::float8 AS "plannedQty",
                     produced_qty::float8 AS "producedQty", status`,
          [
            body.woNumber,
            body.itemId,
            body.bomVersionId,
            body.warehouseId,
            body.plannedQty,
            body.scheduledStart ?? null,
            body.scheduledEnd ?? null,
            req.user!.id,
          ],
        );

        res.status(201).json({ workOrder: rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/work-orders/:id/reserve",
    authenticate,
    requireRole("production_planner", "warehouse_operator"),
    requirePermission("planning:wo:write"),
    async (req, res, next) => {
      try {
        const woId = String(req.params.id);
        const pool = getPool();

        const reservations = await withTransaction(async (client) => {
          const woRes = await client.query<{
            id: string;
            warehouse_id: string;
            bom_version_id: string;
            planned_qty: string;
            status: string;
          }>(
            `SELECT id, warehouse_id, bom_version_id, planned_qty, status
             FROM planning.work_orders
             WHERE id = $1
             FOR UPDATE`,
            [woId],
          );

          if (woRes.rows.length === 0) {
            throw new AppError("Work order not found", 404, "NOT_FOUND");
          }

          const wo = woRes.rows[0];
          if (wo.status !== "planned") {
            throw new AppError(
              `Cannot reserve stock for work order in status ${wo.status}`,
              409,
              "INVALID_STATE_TRANSITION",
            );
          }

          const existingRes = await client.query(
            "SELECT 1 FROM warehouse.stock_reservations WHERE work_order_id = $1 AND status = 'active' LIMIT 1",
            [wo.id],
          );
          if (existingRes.rows.length > 0) {
            throw new AppError("Stock already reserved for this work order", 409, "ALREADY_RESERVED");
          }

          const bomLinesRes = await client.query<{
            component_item_id: string;
            quantity: string;
            scrap_factor: string;
          }>(
            `SELECT component_item_id, quantity, scrap_factor
             FROM planning.bom_lines
             WHERE bom_version_id = $1
             ORDER BY component_item_id ASC`,
            [wo.bom_version_id],
          );

          const plannedQty = Number.parseFloat(wo.planned_qty);
          const createdReservations = [];

          for (const line of bomLinesRes.rows) {
            const requiredQty = Number(
              (plannedQty * Number.parseFloat(line.quantity) * (1 + Number.parseFloat(line.scrap_factor))).toFixed(4),
            );

            // Lock the item row to serialize competing work order reservations
            await client.query(
              "SELECT id FROM warehouse.items WHERE id = $1 FOR UPDATE",
              [line.component_item_id],
            );

            const balanceRes = await client.query<{
              on_hand: string;
              reserved: string;
            }>(
              `SELECT
                 COALESCE((SELECT SUM(delta_qty) FROM warehouse.inventory_ledger
                           WHERE item_id = $1 AND warehouse_id = $2), 0) AS on_hand,
                 COALESCE((SELECT SUM(reserved_qty) FROM warehouse.stock_reservations
                           WHERE item_id = $1 AND warehouse_id = $2 AND status = 'active'), 0) AS reserved`,
              [line.component_item_id, wo.warehouse_id],
            );

            const onHand = Number.parseFloat(balanceRes.rows[0].on_hand);
            const reserved = Number.parseFloat(balanceRes.rows[0].reserved);
            const available = onHand - reserved;

            if (available < requiredQty) {
              throw new AppError(
                `Insufficient stock for component ${line.component_item_id}: required ${requiredQty}, available ${available}`,
                409,
                "INSUFFICIENT_STOCK",
              );
            }

            // Lock and allocate candidate batches FIFO
            const batchesRes = await client.query<{
              batch_id: string;
              batch_available: string;
            }>(
              `WITH batch_on_hand AS (
                 SELECT batch_id, SUM(delta_qty) AS on_hand
                 FROM warehouse.inventory_ledger
                 WHERE item_id = $1 AND warehouse_id = $2 AND batch_id IS NOT NULL
                 GROUP BY batch_id
               ),
               batch_reserved AS (
                 SELECT batch_id, SUM(reserved_qty) AS reserved
                 FROM warehouse.stock_reservations
                 WHERE item_id = $1 AND warehouse_id = $2 AND status = 'active' AND batch_id IS NOT NULL
                 GROUP BY batch_id
               )
               SELECT b.id AS batch_id,
                      (boh.on_hand - COALESCE(br.reserved, 0)) AS batch_available
               FROM warehouse.batches b
               JOIN batch_on_hand boh ON boh.batch_id = b.id
               LEFT JOIN batch_reserved br ON br.batch_id = b.id
               WHERE (boh.on_hand - COALESCE(br.reserved, 0)) > 0
               ORDER BY b.created_at ASC
               FOR UPDATE OF b`,
              [line.component_item_id, wo.warehouse_id],
            );

            let remainingToReserve = requiredQty;
            for (const batchRow of batchesRes.rows) {
              if (remainingToReserve <= 0) break;
              const batchAvail = Number.parseFloat(batchRow.batch_available);
              const allocateQty = Number(Math.min(remainingToReserve, batchAvail).toFixed(4));

              const insRes = await client.query<{ id: string }>(
                `INSERT INTO warehouse.stock_reservations
                   (item_id, warehouse_id, batch_id, work_order_id, reserved_qty, status)
                 VALUES ($1, $2, $3, $4, $5, 'active')
                 RETURNING id`,
                [line.component_item_id, wo.warehouse_id, batchRow.batch_id, wo.id, allocateQty],
              );

              createdReservations.push({
                id: insRes.rows[0].id,
                itemId: line.component_item_id,
                batchId: batchRow.batch_id,
                reservedQty: allocateQty,
              });
              remainingToReserve = Number((remainingToReserve - allocateQty).toFixed(4));
            }

            // Fallback unbatched reservation if ledger had unbatched stock
            if (remainingToReserve > 0) {
              const insRes = await client.query<{ id: string }>(
                `INSERT INTO warehouse.stock_reservations
                   (item_id, warehouse_id, batch_id, work_order_id, reserved_qty, status)
                 VALUES ($1, $2, NULL, $3, $4, 'active')
                 RETURNING id`,
                [line.component_item_id, wo.warehouse_id, wo.id, remainingToReserve],
              );
              createdReservations.push({
                id: insRes.rows[0].id,
                itemId: line.component_item_id,
                batchId: null,
                reservedQty: remainingToReserve,
              });
            }
          }

          return createdReservations;
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "planning.wo.reserve",
          resourceType: "work_order",
          resourceId: woId,
          afterState: { reservationsCount: reservations.length },
        });

        res.status(201).json({ workOrderId: woId, reservations });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/work-orders/:id/release",
    authenticate,
    requireRole("production_planner"),
    requirePermission("planning:wo:write"),
    async (req, res, next) => {
      try {
        const woId = String(req.params.id);
        const pool = getPool();

        await withTransaction(async (client) => {
          const woRes = await client.query<{
            id: string;
            bom_version_id: string;
            planned_qty: string;
            status: string;
          }>(
            `SELECT id, bom_version_id, planned_qty, status
             FROM planning.work_orders
             WHERE id = $1
             FOR UPDATE`,
            [woId],
          );

          if (woRes.rows.length === 0) {
            throw new AppError("Work order not found", 404, "NOT_FOUND");
          }
          const wo = woRes.rows[0];
          if (wo.status !== "planned") {
            throw new AppError(`Work order must be planned to release (current: ${wo.status})`, 409, "INVALID_STATE_TRANSITION");
          }

          const bvRes = await client.query<{ status: string }>(
            "SELECT status FROM planning.bom_versions WHERE id = $1",
            [wo.bom_version_id],
          );
          if (bvRes.rows.length === 0 || bvRes.rows[0].status !== "active") {
            throw new AppError("Work order BOM version is not active", 409, "INACTIVE_BOM");
          }

          const resCount = await client.query<{ total: string }>(
            "SELECT COUNT(*) AS total FROM warehouse.stock_reservations WHERE work_order_id = $1 AND status = 'active'",
            [wo.id],
          );
          if (Number.parseInt(resCount.rows[0].total, 10) === 0) {
            throw new AppError("Materials must be reserved before releasing work order", 409, "RESERVATION_REQUIRED");
          }

          await client.query(
            "UPDATE planning.work_orders SET status = 'released', updated_at = NOW() WHERE id = $1",
            [wo.id],
          );
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "planning.wo.release",
          resourceType: "work_order",
          resourceId: woId,
          afterState: { status: "released" },
        });

        res.status(200).json({ id: woId, status: "released" });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/work-orders/:id/consume",
    authenticate,
    requireRole("warehouse_operator", "production_planner"),
    requireIdempotency,
    async (req, res, next) => {
      try {
        const woId = String(req.params.id);
        const pool = getPool();

        const issues = await withTransaction(async (client) => {
          const woRes = await client.query<{
            id: string;
            warehouse_id: string;
            status: string;
          }>(
            `SELECT id, warehouse_id, status
             FROM planning.work_orders
             WHERE id = $1
             FOR UPDATE`,
            [woId],
          );
          if (woRes.rows.length === 0) {
            throw new AppError("Work order not found", 404, "NOT_FOUND");
          }

          const wo = woRes.rows[0];
          if (!["released", "in_progress"].includes(wo.status)) {
            throw new AppError(`Work order must be released before consuming materials (current: ${wo.status})`, 409, "INVALID_STATE_TRANSITION");
          }

          const reservationsRes = await client.query<{
            id: string;
            item_id: string;
            warehouse_id: string;
            batch_id: string | null;
            reserved_qty: string;
          }>(
            `SELECT id, item_id, warehouse_id, batch_id, reserved_qty
             FROM warehouse.stock_reservations
             WHERE work_order_id = $1 AND status = 'active'
             FOR UPDATE`,
            [wo.id],
          );

          if (reservationsRes.rows.length === 0) {
            throw new AppError("No active reservations found to consume", 409, "NO_ACTIVE_RESERVATIONS");
          }

          const binRes = await client.query<{ id: string }>(
            "SELECT id FROM warehouse.bins WHERE warehouse_id = $1 ORDER BY code ASC LIMIT 1",
            [wo.warehouse_id],
          );
          if (binRes.rows.length === 0) {
            throw new AppError("No bin configured for warehouse", 409, "BIN_NOT_FOUND");
          }
          const defaultBinId = binRes.rows[0].id;

          const createdIssues = [];
          for (const r of reservationsRes.rows) {
            const qty = Number.parseFloat(r.reserved_qty);
            const itemRes = await client.query<{ base_unit_id: string }>(
              "SELECT base_unit_id FROM warehouse.items WHERE id = $1",
              [r.item_id],
            );
            const unitId = itemRes.rows[0].base_unit_id;

            await client.query(
              `INSERT INTO warehouse.inventory_ledger
                 (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reference_id, reason, created_by)
               VALUES ($1, $2, $3, $4, 'issue', $5, $6, 'work_order', $7, 'Material consumed for work order', $8)`,
              [r.item_id, r.warehouse_id, defaultBinId, r.batch_id, -qty, unitId, wo.id, req.user!.id],
            );

            const issueRes = await client.query<{ id: string }>(
              `INSERT INTO planning.material_issues
                 (work_order_id, item_id, batch_id, bin_id, issued_qty, unit_id, issued_by)
               VALUES ($1, $2, $3, $4, $5, $6, $7)
               RETURNING id`,
              [wo.id, r.item_id, r.batch_id, defaultBinId, qty, unitId, req.user!.id],
            );

            await client.query(
              "UPDATE warehouse.stock_reservations SET status = 'consumed', updated_at = NOW() WHERE id = $1",
              [r.id],
            );

            createdIssues.push({
              issueId: issueRes.rows[0].id,
              itemId: r.item_id,
              batchId: r.batch_id,
              issuedQty: qty,
            });
          }

          await client.query(
            "UPDATE planning.work_orders SET status = 'in_progress', updated_at = NOW() WHERE id = $1",
            [wo.id],
          );

          return createdIssues;
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "planning.wo.consume",
          resourceType: "work_order",
          resourceId: woId,
          afterState: { issuesCount: issues.length },
        });

        res.status(200).json({ workOrderId: woId, status: "in_progress", issues });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/work-orders/:id/output",
    authenticate,
    requireRole("production_planner", "warehouse_operator"),
    requirePermission("planning:wo:write"),
    requireIdempotency,
    validateBody(outputWorkOrderSchema),
    async (req, res, next) => {
      try {
        const woId = String(req.params.id);
        const body = req.body as z.infer<typeof outputWorkOrderSchema>;
        const pool = getPool();

        const output = await withTransaction(async (client) => {
          const woRes = await client.query<{
            id: string;
            item_id: string;
            warehouse_id: string;
            planned_qty: string;
            produced_qty: string;
            status: string;
          }>(
            `SELECT id, item_id, warehouse_id, planned_qty, produced_qty, status
             FROM planning.work_orders
             WHERE id = $1
             FOR UPDATE`,
            [woId],
          );
          if (woRes.rows.length === 0) {
            throw new AppError("Work order not found", 404, "NOT_FOUND");
          }

          const wo = woRes.rows[0];
          if (!["released", "in_progress"].includes(wo.status)) {
            throw new AppError(`Cannot record output for work order in status ${wo.status}`, 409, "INVALID_STATE_TRANSITION");
          }

          const itemRes = await client.query<{ base_unit_id: string }>(
            "SELECT base_unit_id FROM warehouse.items WHERE id = $1",
            [wo.item_id],
          );
          const unitId = itemRes.rows[0].base_unit_id;

          const batchRes = await client.query<{ id: string; batch_number: string; qc_status: string }>(
            `INSERT INTO warehouse.batches (batch_number, item_id, manufactured_at, qc_status)
             VALUES ($1, $2, NOW(), 'quarantined')
             RETURNING id, batch_number, qc_status`,
            [body.batchNumber, wo.item_id],
          );
          const batch = batchRes.rows[0];

          const outRes = await client.query<{ id: string }>(
            `INSERT INTO planning.production_outputs
               (work_order_id, item_id, batch_id, bin_id, produced_qty, unit_id, recorded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id`,
            [wo.id, wo.item_id, batch.id, body.binId, body.producedQty, unitId, req.user!.id],
          );

          const ledgerRes = await client.query<{ id: string }>(
            `INSERT INTO warehouse.inventory_ledger
               (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reference_id, reason, created_by)
             VALUES ($1, $2, $3, $4, 'production_output', $5, $6, 'production_output', $7, 'Finished goods output placed in quarantine', $8)
             RETURNING id`,
            [wo.item_id, wo.warehouse_id, body.binId, batch.id, body.producedQty, unitId, outRes.rows[0].id, req.user!.id],
          );

          const inspectionNumber = `QC-${body.batchNumber}`;
          const qcRes = await client.query<{ id: string; inspection_number: string }>(
            `INSERT INTO quality.quality_inspections
               (inspection_number, reference_type, reference_id, batch_id, status)
             VALUES ($1, 'production_output', $2, $3, 'pending')
             RETURNING id, inspection_number`,
            [inspectionNumber, outRes.rows[0].id, batch.id],
          );

          const nextProduced = Number.parseFloat(wo.produced_qty) + body.producedQty;
          const nextStatus =
            nextProduced >= Number.parseFloat(wo.planned_qty) ? "completed" : "in_progress";

          await client.query(
            `UPDATE planning.work_orders
             SET produced_qty = $2, status = $3, updated_at = NOW()
             WHERE id = $1`,
            [wo.id, nextProduced, nextStatus],
          );

          return {
            outputId: outRes.rows[0].id,
            workOrderStatus: nextStatus,
            batchId: batch.id,
            batchNumber: batch.batch_number,
            qcStatus: batch.qc_status,
            qualityInspectionId: qcRes.rows[0].id,
            inspectionNumber: qcRes.rows[0].inspection_number,
            ledgerEntryId: ledgerRes.rows[0].id,
          };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "planning.wo.output",
          resourceType: "work_order",
          resourceId: woId,
          afterState: output,
        });

        res.status(201).json({ output });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

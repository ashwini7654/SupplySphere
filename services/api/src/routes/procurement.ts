import { Router } from "express";
import { z } from "zod";
import { getPool, withTransaction } from "../db/pool";
import { AuthRepository } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import { buildPaginatedResponse, parsePagination } from "../lib/pagination";
import {
  assertApprovalLimit,
  assertSupplierScope,
  assertWarehouseScope,
  authenticate,
  requirePermission,
  requireRole,
} from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { requireIdempotency } from "../middleware/idempotency";
import { validateBody } from "../middleware/validate";

const createSupplierSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(255),
  contactEmail: z.string().email(),
});

const createPoSchema = z.object({
  poNumber: z.string().min(3).max(64),
  supplierId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  currency: z.string().length(3).default("USD"),
  expectedAt: z.string().datetime().optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        unitId: z.string().uuid(),
        orderedQty: z.number().positive(),
        unitPrice: z.number().min(0),
      }),
    )
    .min(1),
});

const createGoodsReceiptSchema = z.object({
  receiptNumber: z.string().min(3).max(64),
  purchaseOrderId: z.string().uuid(),
  lines: z
    .array(
      z.object({
        poLineId: z.string().uuid(),
        binId: z.string().uuid(),
        batchNumber: z.string().min(2).max(64),
        receivedQty: z.number().positive(),
      }),
    )
    .min(1),
});

export function createProcurementRouter(authRepo: AuthRepository = new AuthRepository()): Router {
  const router = Router();

  router.get(
    "/suppliers",
    authenticate,
    requirePermission("procurement:supplier:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
        const countRes = await pool.query<{ total: string }>(
          "SELECT COUNT(*) AS total FROM procurement.suppliers",
        );
        const { rows } = await pool.query(
          `SELECT id, code, name, contact_email AS "contactEmail", status, created_at AS "createdAt"
           FROM procurement.suppliers
           ORDER BY code ASC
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
    "/suppliers",
    authenticate,
    requirePermission("procurement:supplier:write"),
    validateBody(createSupplierSchema),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const { code, name, contactEmail } = req.body as z.infer<typeof createSupplierSchema>;
        const { rows } = await pool.query(
          `INSERT INTO procurement.suppliers (code, name, contact_email)
           VALUES ($1, $2, $3)
           RETURNING id, code, name, contact_email AS "contactEmail", status, created_at AS "createdAt"`,
          [code, name, contactEmail],
        );
        res.status(201).json({ supplier: rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/purchase-orders",
    authenticate,
    requirePermission("procurement:po:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const statusFilter = typeof req.query.status === "string" ? req.query.status : null;
        const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : null;
        let supplierId = typeof req.query.supplierId === "string" ? req.query.supplierId : null;

        if (req.user!.role === "supplier") {
          const scopedSupplier = req.user!.scopes.find((s) => s.scopeType === "supplier");
          if (!scopedSupplier) {
            res.status(200).json(buildPaginatedResponse([], 0, 1, 20));
            return;
          }
          supplierId = scopedSupplier.scopeId;
        }

        const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
        const countRes = await pool.query<{ total: string }>(
          `SELECT COUNT(*) AS total FROM procurement.purchase_orders
           WHERE ($1::text IS NULL OR status = $1)
             AND ($2::uuid IS NULL OR supplier_id = $2::uuid)
             AND ($3::uuid IS NULL OR warehouse_id = $3::uuid)`,
          [statusFilter, supplierId, warehouseId],
        );

        const { rows } = await pool.query(
          `SELECT id, po_number AS "poNumber", supplier_id AS "supplierId", warehouse_id AS "warehouseId",
                  status, total_amount::float8 AS "totalAmount", currency, expected_at AS "expectedAt",
                  created_at AS "createdAt"
           FROM procurement.purchase_orders
           WHERE ($1::text IS NULL OR status = $1)
             AND ($2::uuid IS NULL OR supplier_id = $2::uuid)
             AND ($3::uuid IS NULL OR warehouse_id = $3::uuid)
           ORDER BY created_at DESC
           LIMIT $4 OFFSET $5`,
          [statusFilter, supplierId, warehouseId, limit, offset],
        );
        res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/purchase-orders",
    authenticate,
    requirePermission("procurement:po:write"),
    validateBody(createPoSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createPoSchema>;
        const totalAmount = body.lines.reduce(
          (sum, line) => sum + line.orderedQty * line.unitPrice,
          0,
        );

        const pool = getPool();
        const created = await withTransaction(async (client) => {
          const poRes = await client.query<{
            id: string;
            po_number: string;
            supplier_id: string;
            warehouse_id: string;
            status: string;
            total_amount: string;
            currency: string;
          }>(
            `INSERT INTO procurement.purchase_orders
               (po_number, supplier_id, warehouse_id, status, total_amount, currency, expected_at, created_by)
             VALUES ($1, $2, $3, 'draft', $4, $5, $6, $7)
             RETURNING id, po_number, supplier_id, warehouse_id, status, total_amount, currency`,
            [
              body.poNumber,
              body.supplierId,
              body.warehouseId,
              totalAmount,
              body.currency,
              body.expectedAt ?? null,
              req.user!.id,
            ],
          );
          const po = poRes.rows[0];

          const lines = [];
          for (const line of body.lines) {
            const lineRes = await client.query(
              `INSERT INTO procurement.purchase_order_lines
                 (purchase_order_id, item_id, unit_id, ordered_qty, unit_price)
               VALUES ($1, $2, $3, $4, $5)
               RETURNING id, item_id AS "itemId", unit_id AS "unitId",
                         ordered_qty::float8 AS "orderedQty", received_qty::float8 AS "receivedQty",
                         unit_price::float8 AS "unitPrice"`,
              [po.id, line.itemId, line.unitId, line.orderedQty, line.unitPrice],
            );
            lines.push(lineRes.rows[0]);
          }

          return {
            id: po.id,
            poNumber: po.po_number,
            supplierId: po.supplier_id,
            warehouseId: po.warehouse_id,
            status: po.status,
            totalAmount: Number.parseFloat(po.total_amount),
            currency: po.currency,
            lines,
          };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "procurement.po.create",
          resourceType: "purchase_order",
          resourceId: created.id,
          afterState: { poNumber: created.poNumber, totalAmount: created.totalAmount },
        });

        res.status(201).json({ purchaseOrder: created });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/purchase-orders/:id",
    authenticate,
    requirePermission("procurement:po:read"),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const poId = String(req.params.id);
        const { rows } = await pool.query<{
          id: string;
          po_number: string;
          supplier_id: string;
          warehouse_id: string;
          status: string;
          total_amount: string;
          currency: string;
        }>(
          `SELECT id, po_number, supplier_id, warehouse_id, status, total_amount, currency
           FROM procurement.purchase_orders
           WHERE id = $1`,
          [poId],
        );

        if (rows.length === 0) {
          throw new AppError("Purchase order not found", 404, "NOT_FOUND");
        }

        const po = rows[0];
        assertSupplierScope(req.user!, po.supplier_id);

        const linesRes = await pool.query(
          `SELECT id, item_id AS "itemId", unit_id AS "unitId",
                  ordered_qty::float8 AS "orderedQty", received_qty::float8 AS "receivedQty",
                  unit_price::float8 AS "unitPrice"
           FROM procurement.purchase_order_lines
           WHERE purchase_order_id = $1`,
          [poId],
        );

        res.status(200).json({
          purchaseOrder: {
            id: po.id,
            poNumber: po.po_number,
            supplierId: po.supplier_id,
            warehouseId: po.warehouse_id,
            status: po.status,
            totalAmount: Number.parseFloat(po.total_amount),
            currency: po.currency,
            lines: linesRes.rows,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/purchase-orders/:id/submit",
    authenticate,
    requirePermission("procurement:po:write"),
    async (req, res, next) => {
      try {
        const poId = String(req.params.id);
        const pool = getPool();
        const { rows } = await pool.query<{ id: string; status: string }>(
          `UPDATE procurement.purchase_orders
           SET status = 'pending_approval', updated_at = NOW()
           WHERE id = $1 AND status = 'draft'
           RETURNING id, status`,
          [poId],
        );

        if (rows.length === 0) {
          throw new AppError("Purchase order not found or not in draft status", 409, "INVALID_STATE_TRANSITION");
        }

        res.status(200).json({ id: rows[0].id, status: rows[0].status });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/purchase-orders/:id/approve",
    authenticate,
    requireRole("finance_officer", "procurement_officer"),
    requirePermission("procurement:po:approve"),
    async (req, res, next) => {
      try {
        const poId = String(req.params.id);
        const pool = getPool();
        const result = await withTransaction(async (client) => {
          const { rows } = await client.query<{
            id: string;
            po_number: string;
            status: string;
            total_amount: string;
          }>(
            `SELECT id, po_number, status, total_amount
             FROM procurement.purchase_orders
             WHERE id = $1
             FOR UPDATE`,
            [poId],
          );

          if (rows.length === 0) {
            throw new AppError("Purchase order not found", 404, "NOT_FOUND");
          }

          const po = rows[0];
          if (po.status !== "pending_approval" && po.status !== "draft") {
            throw new AppError(
              `Cannot approve PO in status ${po.status}`,
              409,
              "INVALID_STATE_TRANSITION",
            );
          }

          const amount = Number.parseFloat(po.total_amount);
          await assertApprovalLimit(authRepo, req.user!, amount, "purchase_order");

          const updated = await client.query<{ id: string; status: string }>(
            `UPDATE procurement.purchase_orders
             SET status = 'approved', approved_by = $2, approved_at = NOW(), updated_at = NOW()
             WHERE id = $1
             RETURNING id, status`,
            [po.id, req.user!.id],
          );

          return {
            before: { status: po.status, totalAmount: amount },
            after: { status: updated.rows[0].status, approvedBy: req.user!.id },
          };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "procurement.po.approve",
          resourceType: "purchase_order",
          resourceId: poId,
          beforeState: result.before,
          afterState: result.after,
        });

        res.status(200).json({ id: poId, status: "approved" });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/purchase-orders/:id/close",
    authenticate,
    requirePermission("procurement:po:write"),
    async (req, res, next) => {
      try {
        const poId = String(req.params.id);
        const pool = getPool();
        const { rows } = await pool.query<{ id: string; status: string }>(
          `UPDATE procurement.purchase_orders
           SET status = 'closed', updated_at = NOW()
           WHERE id = $1 AND status IN ('approved', 'partially_received', 'received')
           RETURNING id, status`,
          [poId],
        );

        if (rows.length === 0) {
          throw new AppError("Purchase order cannot be closed from its current state", 409, "INVALID_STATE_TRANSITION");
        }

        res.status(200).json({ id: rows[0].id, status: rows[0].status });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/goods-receipts",
    authenticate,
    requireRole("warehouse_operator", "procurement_officer"),
    requirePermission("warehouse:receipt:write"),
    requireIdempotency,
    validateBody(createGoodsReceiptSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createGoodsReceiptSchema>;
        const pool = getPool();

        const created = await withTransaction(async (client) => {
          const poRes = await client.query<{
            id: string;
            po_number: string;
            supplier_id: string;
            warehouse_id: string;
            status: string;
          }>(
            `SELECT id, po_number, supplier_id, warehouse_id, status
             FROM procurement.purchase_orders
             WHERE id = $1
             FOR UPDATE`,
            [body.purchaseOrderId],
          );

          if (poRes.rows.length === 0) {
            throw new AppError("Purchase order not found", 404, "NOT_FOUND");
          }

          const po = poRes.rows[0];
          if (!["approved", "partially_received"].includes(po.status)) {
            throw new AppError(
              `Purchase order must be approved before receiving (current: ${po.status})`,
              409,
              "INVALID_STATE_TRANSITION",
            );
          }

          assertWarehouseScope(req.user!, po.warehouse_id);

          const grRes = await client.query<{ id: string; receipt_number: string }>(
            `INSERT INTO procurement.goods_receipts
               (receipt_number, purchase_order_id, warehouse_id, received_by, status)
             VALUES ($1, $2, $3, $4, 'posted')
             RETURNING id, receipt_number`,
            [body.receiptNumber, po.id, po.warehouse_id, req.user!.id],
          );
          const gr = grRes.rows[0];

          const createdLines = [];
          for (const line of body.lines) {
            const poLineRes = await client.query<{
              id: string;
              item_id: string;
              unit_id: string;
              ordered_qty: string;
              received_qty: string;
            }>(
              `SELECT id, item_id, unit_id, ordered_qty, received_qty
               FROM procurement.purchase_order_lines
               WHERE id = $1 AND purchase_order_id = $2
               FOR UPDATE`,
              [line.poLineId, po.id],
            );

            if (poLineRes.rows.length === 0) {
              throw new AppError(`PO line ${line.poLineId} not found`, 404, "NOT_FOUND");
            }

            const poLine = poLineRes.rows[0];
            const orderedQty = Number.parseFloat(poLine.ordered_qty);
            const alreadyReceived = Number.parseFloat(poLine.received_qty);
            if (alreadyReceived + line.receivedQty > orderedQty) {
              throw new AppError(
                `Received quantity exceeds ordered quantity for PO line ${line.poLineId}`,
                409,
                "OVER_RECEIPT",
              );
            }

            await client.query(
              `UPDATE procurement.purchase_order_lines
               SET received_qty = received_qty + $2
               WHERE id = $1`,
              [poLine.id, line.receivedQty],
            );

            const batchRes = await client.query<{ id: string; batch_number: string }>(
              `INSERT INTO warehouse.batches (batch_number, item_id, supplier_id, qc_status)
               VALUES ($1, $2, $3, 'pending')
               ON CONFLICT (batch_number) DO UPDATE SET item_id = EXCLUDED.item_id
               RETURNING id, batch_number`,
              [line.batchNumber, poLine.item_id, po.supplier_id],
            );
            const batch = batchRes.rows[0];

            await client.query(
              `INSERT INTO procurement.goods_receipt_lines
                 (goods_receipt_id, po_line_id, item_id, bin_id, batch_number, received_qty, unit_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                gr.id,
                poLine.id,
                poLine.item_id,
                line.binId,
                batch.batch_number,
                line.receivedQty,
                poLine.unit_id,
              ],
            );

            const ledgerRes = await client.query<{ id: string }>(
              `INSERT INTO warehouse.inventory_ledger
                 (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reference_id, reason, created_by)
               VALUES ($1, $2, $3, $4, 'receipt', $5, $6, 'goods_receipt', $7, $8, $9)
               RETURNING id`,
              [
                poLine.item_id,
                po.warehouse_id,
                line.binId,
                batch.id,
                line.receivedQty,
                poLine.unit_id,
                gr.id,
                `Goods receipt ${gr.receipt_number} for ${po.po_number}`,
                req.user!.id,
              ],
            );

            createdLines.push({
              poLineId: poLine.id,
              itemId: poLine.item_id,
              batchId: batch.id,
              batchNumber: batch.batch_number,
              receivedQty: line.receivedQty,
              ledgerEntryId: ledgerRes.rows[0].id,
            });
          }

          const remainingRes = await client.query<{ remaining: string }>(
            `SELECT COALESCE(SUM(ordered_qty - received_qty), 0) AS remaining
             FROM procurement.purchase_order_lines
             WHERE purchase_order_id = $1`,
            [po.id],
          );
          const nextPoStatus =
            Number.parseFloat(remainingRes.rows[0].remaining) === 0
              ? "received"
              : "partially_received";

          await client.query(
            "UPDATE procurement.purchase_orders SET status = $2, updated_at = NOW() WHERE id = $1",
            [po.id, nextPoStatus],
          );

          return {
            id: gr.id,
            receiptNumber: gr.receipt_number,
            purchaseOrderId: po.id,
            poStatus: nextPoStatus,
            lines: createdLines,
          };
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "procurement.goods_receipt.create",
          resourceType: "goods_receipt",
          resourceId: created.id,
          afterState: { receiptNumber: created.receiptNumber, poStatus: created.poStatus },
        });

        res.status(201).json({ goodsReceipt: created });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

import { Router } from "express";
import { getPool, withTransaction } from "../db/pool";
import { AuthRepository } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import {
  assertApprovalLimit,
  assertSupplierScope,
  assertWarehouseScope,
  authenticate,
  requirePermission,
  requireRole,
} from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

export function createDomainRouter(authRepo: AuthRepository = new AuthRepository()): Router {
  const router = Router();

  router.get(
    "/procurement/purchase-orders/:id",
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

        res.status(200).json({
          purchaseOrder: {
            id: po.id,
            poNumber: po.po_number,
            supplierId: po.supplier_id,
            warehouseId: po.warehouse_id,
            status: po.status,
            totalAmount: Number.parseFloat(po.total_amount),
            currency: po.currency,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/procurement/purchase-orders/:id/approve",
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
    "/warehouse/adjustments",
    authenticate,
    requireRole("warehouse_operator"),
    requirePermission("warehouse:stock:adjust"),
    async (req, res, next) => {
      try {
        const { itemId, warehouseId, binId, unitId, deltaQty, reason } = req.body as {
          itemId?: string;
          warehouseId?: string;
          binId?: string;
          unitId?: string;
          deltaQty?: number;
          reason?: string;
        };

        if (!itemId || !warehouseId || !binId || !unitId || !deltaQty || deltaQty === 0) {
          throw new AppError("Invalid stock adjustment payload", 400, "VALIDATION_ERROR");
        }

        assertWarehouseScope(req.user!, warehouseId);

        const pool = getPool();
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO warehouse.inventory_ledger
             (item_id, warehouse_id, bin_id, movement_type, delta_qty, unit_id, reference_type, reason, created_by)
           VALUES ($1, $2, $3, 'adjustment', $4, $5, 'manual_adjustment', $6, $7)
           RETURNING id`,
          [itemId, warehouseId, binId, deltaQty, unitId, reason ?? "", req.user!.id],
        );

        await recordAuditLog(authRepo, req, {
          action: "warehouse.stock.adjust",
          resourceType: "inventory_ledger",
          resourceId: rows[0].id,
          afterState: { itemId, warehouseId, binId, deltaQty, reason: reason ?? "" },
        });

        res.status(201).json({ ledgerEntryId: rows[0].id });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

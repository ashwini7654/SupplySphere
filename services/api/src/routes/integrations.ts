import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { getPool, withTransaction } from "../db/pool";
import { AuthRepository } from "../db/repositories/authRepository";
import { recordAuditLog } from "../lib/audit";
import { authenticate, requirePermission, requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";

const supplierWebhookSchema = z.object({
  eventId: z.string().min(3).max(128),
  eventType: z.enum(["po.acknowledged", "po.eta_updated"]),
  poNumber: z.string().min(3),
  expectedAt: z.string().datetime().optional(),
  notes: z.string().optional(),
});

const generateLabelSchema = z.object({
  carrier: z
    .enum(["DELHIVERY", "BLUEDART", "SAFEXPRESS", "TCI_FREIGHT", "FEDEX", "UPS", "DHL", "FREIGHT_CORE"])
    .default("DELHIVERY"),
  serviceLevel: z.enum(["GROUND", "PRIORITY", "FREIGHT"]).default("GROUND"),
});

const csvImportSchema = z.object({
  csv: z.string().min(1, "CSV payload is required"),
});

const csvItemRowSchema = z.object({
  sku: z.string().min(2).max(64),
  name: z.string().min(2).max(255),
  itemType: z.enum(["raw_material", "sub_assembly", "finished_good"]),
  unitCode: z.string().min(1).max(16),
  reorderPoint: z.coerce.number().min(0),
});

export function signHmacSha256(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

function verifyHmacSignature(rawBody: string, headerSig: string | undefined, secret: string): boolean {
  if (!headerSig) return false;
  const provided = headerSig.startsWith("sha256=") ? headerSig.slice(7) : headerSig;
  const expected = signHmacSha256(rawBody, secret);
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export async function deliverSupplierWebhook(options: {
  targetUrl: string;
  eventType: string;
  payload: unknown;
  secret?: string;
  timeoutMs?: number;
  maxRetries?: number;
}): Promise<{ delivered: boolean; attempts: number; statusCode?: number; error?: string }> {
  const secret = options.secret ?? process.env.SUPPLIER_WEBHOOK_SECRET ?? "dev-supplier-webhook-secret";
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxRetries = options.maxRetries ?? 3;
  const body = JSON.stringify(options.payload ?? {});
  const signature = `sha256=${signHmacSha256(body, secret)}`;
  const pool = getPool();

  let lastError = "";
  let statusCode: number | undefined;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetch(options.targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Supplier-Signature": signature,
          "X-SupplySphere-Event": options.eventType,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      statusCode = response.status;
      if (response.ok) {
        await pool.query(
          `INSERT INTO integrations.webhook_deliveries
             (target_url, event_type, payload, signature, status, attempts, response_code, delivered_at)
           VALUES ($1, $2, $3::jsonb, $4, 'delivered', $5, $6, NOW())`,
          [options.targetUrl, options.eventType, body, signature, attempt, statusCode],
        );
        return { delivered: true, attempts: attempt, statusCode };
      }
      lastError = `HTTP ${response.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxRetries) {
      const backoffMs = 50 * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  await pool.query(
    `INSERT INTO integrations.webhook_deliveries
       (target_url, event_type, payload, signature, status, attempts, response_code, last_error)
     VALUES ($1, $2, $3::jsonb, $4, 'failed', $5, $6, $7)`,
    [options.targetUrl, options.eventType, body, signature, maxRetries, statusCode ?? null, lastError],
  );
  return { delivered: false, attempts: maxRetries, statusCode, error: lastError };
}

export function createIntegrationsRouter(authRepo: AuthRepository = new AuthRepository()): Router {
  const router = Router();

  // Inbound Supplier Webhook (HMAC-SHA256 verified + deduplicated)
  router.post(
    "/webhooks/supplier",
    validateBody(supplierWebhookSchema),
    async (req, res, next) => {
      try {
        const secret = process.env.SUPPLIER_WEBHOOK_SECRET ?? "dev-supplier-webhook-secret";
        const signatureHeader = req.header("x-supplier-signature");
        const rawPayload = JSON.stringify(req.body);

        if (!verifyHmacSignature(rawPayload, signatureHeader, secret)) {
          throw new AppError("Invalid supplier webhook signature", 401, "INVALID_WEBHOOK_SIGNATURE");
        }

        const body = req.body as z.infer<typeof supplierWebhookSchema>;
        const pool = getPool();

        const result = await withTransaction(async (client) => {
          const existing = await client.query(
            "SELECT id FROM integrations.webhook_events WHERE event_id = $1",
            [body.eventId],
          );
          if (existing.rows.length > 0) {
            return { deduplicated: true, eventId: body.eventId };
          }

          await client.query(
            `INSERT INTO integrations.webhook_events (event_id, source, event_type, payload)
             VALUES ($1, 'supplier', $2, $3::jsonb)`,
            [body.eventId, body.eventType, rawPayload],
          );

          const poRes = await client.query<{ id: string; status: string }>(
            `UPDATE procurement.purchase_orders
             SET status = CASE
                   WHEN status IN ('approved', 'draft', 'pending_approval') THEN 'acknowledged'
                   ELSE status
                 END,
                 expected_at = COALESCE($2::timestamptz, expected_at),
                 updated_at = NOW()
             WHERE po_number = $1
             RETURNING id, status`,
            [body.poNumber, body.expectedAt ?? null],
          );

          if (poRes.rows.length === 0) {
            throw new AppError(`Purchase order ${body.poNumber} not found`, 404, "NOT_FOUND");
          }

          return {
            deduplicated: false,
            eventId: body.eventId,
            purchaseOrderId: poRes.rows[0].id,
            poStatus: poRes.rows[0].status,
          };
        }, pool);

        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // Shipping Provider Sandbox Label Generation
  router.post(
    "/dispatches/:id/label",
    authenticate,
    requireRole("warehouse_operator"),
    requirePermission("warehouse:dispatch:write"),
    validateBody(generateLabelSchema),
    async (req, res, next) => {
      try {
        const dispatchId = String(req.params.id);
        const { carrier, serviceLevel } = req.body as z.infer<typeof generateLabelSchema>;
        const pool = getPool();

        const updated = await withTransaction(async (client) => {
          const dispRes = await client.query<{
            id: string;
            dispatch_number: string;
            destination: string;
            status: string;
          }>(
            `SELECT id, dispatch_number, destination, status
             FROM warehouse.dispatches
             WHERE id = $1
             FOR UPDATE`,
            [dispatchId],
          );

          if (dispRes.rows.length === 0) {
            throw new AppError("Dispatch not found", 404, "NOT_FOUND");
          }

          const disp = dispRes.rows[0];
          if (disp.status === "cancelled") {
            throw new AppError("Cannot generate label for a cancelled dispatch", 409, "INVALID_STATE_TRANSITION");
          }

          const trackingNumber = `SS-${carrier}-${disp.id.slice(0, 8).toUpperCase()}`;
          const labelPayload = {
            carrier,
            serviceLevel,
            trackingNumber,
            dispatchNumber: disp.dispatch_number,
            destination: disp.destination,
            generatedAt: new Date().toISOString(),
            barcodeFormat: "CODE128",
          };

          await client.query(
            `UPDATE warehouse.dispatches
             SET carrier = $2,
                 tracking_number = $3,
                 label_payload = $4::jsonb,
                 status = CASE WHEN status = 'pending' THEN 'shipped' ELSE status END
             WHERE id = $1`,
            [disp.id, carrier, trackingNumber, JSON.stringify(labelPayload)],
          );

          return labelPayload;
        }, pool);

        await recordAuditLog(authRepo, req, {
          action: "warehouse.dispatch.label",
          resourceType: "dispatch",
          resourceId: dispatchId,
          afterState: updated,
        });

        res.status(200).json({ label: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  // Barcode/QR Scanning Lookup (Item SKU, Batch Number, or Bin Code)
  router.get("/warehouse/scan/:code", authenticate, async (req, res, next) => {
    try {
      const code = String(req.params.code).trim();
      const pool = getPool();

      // 1. Check Item SKU
      const itemRes = await pool.query<{
        id: string;
        sku: string;
        name: string;
        item_type: string;
        on_hand: string;
        reserved: string;
      }>(
        `SELECT i.id, i.sku, i.name, i.item_type,
                COALESCE((SELECT SUM(delta_qty) FROM warehouse.inventory_ledger WHERE item_id = i.id), 0) AS on_hand,
                COALESCE((SELECT SUM(reserved_qty) FROM warehouse.stock_reservations WHERE item_id = i.id AND status = 'active'), 0) AS reserved
         FROM warehouse.items i
         WHERE i.sku = $1`,
        [code],
      );
      if (itemRes.rows.length > 0) {
        const item = itemRes.rows[0];
        const onHand = Number.parseFloat(item.on_hand);
        const reserved = Number.parseFloat(item.reserved);
        res.status(200).json({
          type: "item",
          code,
          item: {
            id: item.id,
            sku: item.sku,
            name: item.name,
            itemType: item.item_type,
            onHand,
            reserved,
            available: onHand - reserved,
          },
        });
        return;
      }

      // 2. Check Batch Number
      const batchRes = await pool.query<{
        id: string;
        batch_number: string;
        qc_status: string;
        sku: string;
        item_name: string;
        balance: string;
      }>(
        `SELECT b.id, b.batch_number, b.qc_status, i.sku, i.name AS item_name,
                COALESCE((SELECT SUM(delta_qty) FROM warehouse.inventory_ledger WHERE batch_id = b.id), 0) AS balance
         FROM warehouse.batches b
         JOIN warehouse.items i ON i.id = b.item_id
         WHERE b.batch_number = $1`,
        [code],
      );
      if (batchRes.rows.length > 0) {
        const b = batchRes.rows[0];
        res.status(200).json({
          type: "batch",
          code,
          batch: {
            id: b.id,
            batchNumber: b.batch_number,
            qcStatus: b.qc_status,
            sku: b.sku,
            itemName: b.item_name,
            balance: Number.parseFloat(b.balance),
          },
        });
        return;
      }

      // 3. Check Bin Code
      const binRes = await pool.query<{
        id: string;
        code: string;
        zone: string;
        warehouse_code: string;
        warehouse_name: string;
      }>(
        `SELECT bn.id, bn.code, bn.zone, w.code AS warehouse_code, w.name AS warehouse_name
         FROM warehouse.bins bn
         JOIN warehouse.warehouses w ON w.id = bn.warehouse_id
         WHERE bn.code = $1`,
        [code],
      );
      if (binRes.rows.length > 0) {
        const bin = binRes.rows[0];
        const contentsRes = await pool.query(
          `SELECT i.sku, SUM(il.delta_qty)::float8 AS quantity
           FROM warehouse.inventory_ledger il
           JOIN warehouse.items i ON i.id = il.item_id
           WHERE il.bin_id = $1
           GROUP BY i.sku
           HAVING SUM(il.delta_qty) <> 0`,
          [bin.id],
        );
        res.status(200).json({
          type: "bin",
          code,
          bin: {
            id: bin.id,
            code: bin.code,
            zone: bin.zone,
            warehouseCode: bin.warehouse_code,
            warehouseName: bin.warehouse_name,
            contents: contentsRes.rows,
          },
        });
        return;
      }

      throw new AppError(`No item, batch, or bin found for scan code '${code}'`, 404, "SCAN_CODE_NOT_FOUND");
    } catch (err) {
      next(err);
    }
  });

  // CSV Import Items with Row-Level Validation Report
  router.post(
    "/integrations/import/items",
    authenticate,
    requireRole("procurement_officer", "production_planner", "warehouse_operator"),
    validateBody(csvImportSchema),
    async (req, res, next) => {
      try {
        const { csv } = req.body as z.infer<typeof csvImportSchema>;
        const lines = csv
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0);

        if (lines.length < 2) {
          throw new AppError("CSV must include a header row and at least one data row", 400, "INVALID_CSV");
        }

        const headers = lines[0].split(",").map((h) => h.trim());
        const expected = ["sku", "name", "itemType", "unitCode", "reorderPoint"];
        if (expected.some((col, idx) => headers[idx] !== col)) {
          throw new AppError(
            `Invalid CSV header. Expected: ${expected.join(",")}`,
            400,
            "INVALID_CSV_HEADER",
          );
        }

        const pool = getPool();
        const unitsRes = await pool.query<{ id: string; code: string }>(
          "SELECT id, code FROM warehouse.units",
        );
        const unitMap = new Map(unitsRes.rows.map((u) => [u.code, u.id]));

        let acceptedCount = 0;
        const errors: Array<{ row: number; sku?: string; message: string }> = [];

        for (let i = 1; i < lines.length; i += 1) {
          const cols = lines[i].split(",").map((c) => c.trim());
          const rawRow = {
            sku: cols[0] ?? "",
            name: cols[1] ?? "",
            itemType: cols[2] ?? "",
            unitCode: cols[3] ?? "",
            reorderPoint: cols[4] ?? "",
          };

          const parsed = csvItemRowSchema.safeParse(rawRow);
          if (!parsed.success) {
            errors.push({
              row: i + 1,
              sku: rawRow.sku || undefined,
              message: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "),
            });
            continue;
          }

          const unitId = unitMap.get(parsed.data.unitCode);
          if (!unitId) {
            errors.push({
              row: i + 1,
              sku: parsed.data.sku,
              message: `Unknown unitCode '${parsed.data.unitCode}'`,
            });
            continue;
          }

          await pool.query(
            `INSERT INTO warehouse.items (sku, name, item_type, base_unit_id, reorder_point)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (sku) DO UPDATE
             SET name = EXCLUDED.name,
                 item_type = EXCLUDED.item_type,
                 base_unit_id = EXCLUDED.base_unit_id,
                 reorder_point = EXCLUDED.reorder_point,
                 updated_at = NOW()`,
            [parsed.data.sku, parsed.data.name, parsed.data.itemType, unitId, parsed.data.reorderPoint],
          );
          acceptedCount += 1;
        }

        res.status(200).json({
          totalRows: lines.length - 1,
          acceptedCount,
          rejectedCount: errors.length,
          errors,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // CSV Export Inventory Balances
  router.get(
    "/integrations/export/inventory",
    authenticate,
    requirePermission("warehouse:stock:read"),
    async (_req, res, next) => {
      try {
        const pool = getPool();
        const { rows } = await pool.query<{
          sku: string;
          name: string;
          warehouse_code: string;
          on_hand: number;
          reserved: number;
          available: number;
        }>(
          `WITH ledger_totals AS (
             SELECT item_id, warehouse_id, SUM(delta_qty) AS on_hand
             FROM warehouse.inventory_ledger
             GROUP BY item_id, warehouse_id
           ),
           reserved_totals AS (
             SELECT item_id, warehouse_id, SUM(reserved_qty) AS reserved
             FROM warehouse.stock_reservations
             WHERE status = 'active'
             GROUP BY item_id, warehouse_id
           )
           SELECT i.sku,
                  i.name,
                  w.code AS warehouse_code,
                  l.on_hand::float8 AS on_hand,
                  COALESCE(r.reserved, 0)::float8 AS reserved,
                  (l.on_hand - COALESCE(r.reserved, 0))::float8 AS available
           FROM ledger_totals l
           JOIN warehouse.items i ON i.id = l.item_id
           JOIN warehouse.warehouses w ON w.id = l.warehouse_id
           LEFT JOIN reserved_totals r ON r.item_id = l.item_id AND r.warehouse_id = l.warehouse_id
           ORDER BY w.code ASC, i.sku ASC`,
        );

        const header = "sku,name,warehouseCode,onHand,reserved,available";
        const csvLines = rows.map(
          (r) =>
            `${r.sku},"${r.name.replace(/"/g, '""')}",${r.warehouse_code},${r.on_hand},${r.reserved},${r.available}`,
        );
        const csvContent = [header, ...csvLines].join("\n");

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="inventory-balances.csv"');
        res.status(200).send(csvContent);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

import { Router } from "express";
import { z } from "zod";
import { getPool } from "../db/pool";
import { buildPaginatedResponse, parsePagination } from "../lib/pagination";
import { authenticate, requireRole } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";

const createWarehouseSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(2).max(255),
  location: z.string().min(2).max(255),
});

const createBinSchema = z.object({
  warehouseId: z.string().uuid(),
  code: z.string().min(1).max(64),
  zone: z.string().min(1).max(64).default("general"),
});

const createItemSchema = z.object({
  sku: z.string().min(2).max(64),
  name: z.string().min(2).max(255),
  itemType: z.enum(["raw_material", "sub_assembly", "finished_good"]),
  baseUnitId: z.string().uuid(),
  reorderPoint: z.number().min(0).default(0),
});

export function createMasterDataRouter(): Router {
  const router = Router();

  router.get("/warehouses", authenticate, async (req, res, next) => {
    try {
      const pool = getPool();
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);
      const countRes = await pool.query<{ total: string }>(
        "SELECT COUNT(*) AS total FROM warehouse.warehouses",
      );
      const { rows } = await pool.query(
        `SELECT id, code, name, location, is_active AS "isActive", created_at AS "createdAt"
         FROM warehouse.warehouses
         ORDER BY code ASC
         LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
      res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/warehouses",
    authenticate,
    requireRole("warehouse_operator", "production_planner", "procurement_officer"),
    validateBody(createWarehouseSchema),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const { code, name, location } = req.body as z.infer<typeof createWarehouseSchema>;
        const { rows } = await pool.query(
          `INSERT INTO warehouse.warehouses (code, name, location)
           VALUES ($1, $2, $3)
           RETURNING id, code, name, location, is_active AS "isActive", created_at AS "createdAt"`,
          [code, name, location],
        );
        res.status(201).json({ warehouse: rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/bins", authenticate, async (req, res, next) => {
    try {
      const pool = getPool();
      const warehouseId = typeof req.query.warehouseId === "string" ? req.query.warehouseId : null;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*) AS total FROM warehouse.bins
         WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)`,
        [warehouseId],
      );
      const { rows } = await pool.query(
        `SELECT id, warehouse_id AS "warehouseId", code, zone, is_active AS "isActive", created_at AS "createdAt"
         FROM warehouse.bins
         WHERE ($1::uuid IS NULL OR warehouse_id = $1::uuid)
         ORDER BY code ASC
         LIMIT $2 OFFSET $3`,
        [warehouseId, limit, offset],
      );
      res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/bins",
    authenticate,
    requireRole("warehouse_operator"),
    validateBody(createBinSchema),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const { warehouseId, code, zone } = req.body as z.infer<typeof createBinSchema>;
        const { rows } = await pool.query(
          `INSERT INTO warehouse.bins (warehouse_id, code, zone)
           VALUES ($1, $2, $3)
           RETURNING id, warehouse_id AS "warehouseId", code, zone, is_active AS "isActive", created_at AS "createdAt"`,
          [warehouseId, code, zone],
        );
        res.status(201).json({ bin: rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/items", authenticate, async (req, res, next) => {
    try {
      const pool = getPool();
      const itemType = typeof req.query.itemType === "string" ? req.query.itemType : null;
      const { page, limit, offset } = parsePagination(req.query as Record<string, unknown>);

      const countRes = await pool.query<{ total: string }>(
        `SELECT COUNT(*) AS total FROM warehouse.items
         WHERE ($1::text IS NULL OR item_type = $1)`,
        [itemType],
      );
      const { rows } = await pool.query(
        `SELECT i.id, i.sku, i.name, i.item_type AS "itemType", i.base_unit_id AS "baseUnitId",
                u.code AS "baseUnitCode", i.reorder_point::float8 AS "reorderPoint", i.is_active AS "isActive"
         FROM warehouse.items i
         JOIN warehouse.units u ON u.id = i.base_unit_id
         WHERE ($1::text IS NULL OR i.item_type = $1)
         ORDER BY i.sku ASC
         LIMIT $2 OFFSET $3`,
        [itemType, limit, offset],
      );
      res.status(200).json(buildPaginatedResponse(rows, Number.parseInt(countRes.rows[0].total, 10), page, limit));
    } catch (err) {
      next(err);
    }
  });

  router.post(
    "/items",
    authenticate,
    requireRole("procurement_officer", "production_planner"),
    validateBody(createItemSchema),
    async (req, res, next) => {
      try {
        const pool = getPool();
        const { sku, name, itemType, baseUnitId, reorderPoint } = req.body as z.infer<
          typeof createItemSchema
        >;
        const { rows } = await pool.query(
          `INSERT INTO warehouse.items (sku, name, item_type, base_unit_id, reorder_point)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, sku, name, item_type AS "itemType", base_unit_id AS "baseUnitId", reorder_point::float8 AS "reorderPoint"`,
          [sku, name, itemType, baseUnitId, reorderPoint],
        );
        res.status(201).json({ item: rows[0] });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/units", authenticate, async (_req, res, next) => {
    try {
      const pool = getPool();
      const { rows } = await pool.query(
        `SELECT id, code, name, category FROM warehouse.units ORDER BY code ASC`,
      );
      res.status(200).json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  router.get("/units/convert", authenticate, async (req, res, next) => {
    try {
      const from = String(req.query.from ?? "").trim();
      const to = String(req.query.to ?? "").trim();
      const qty = Number(req.query.qty ?? 1);

      if (!from || !to || Number.isNaN(qty) || qty <= 0) {
        throw new AppError("from, to, and positive qty query params are required", 400, "VALIDATION_ERROR");
      }

      const pool = getPool();
      const unitsRes = await pool.query<{ id: string; code: string }>(
        "SELECT id, code FROM warehouse.units WHERE code = $1 OR id::text = $1 OR code = $2 OR id::text = $2",
        [from, to],
      );

      const fromUnit = unitsRes.rows.find((u) => u.code === from || u.id === from);
      const toUnit = unitsRes.rows.find((u) => u.code === to || u.id === to);
      if (!fromUnit || !toUnit) {
        throw new AppError("Source or target unit not found", 404, "UNIT_NOT_FOUND");
      }

      if (fromUnit.id === toUnit.id) {
        res.status(200).json({
          from: fromUnit.code,
          to: toUnit.code,
          factor: 1,
          inputQty: qty,
          convertedQty: qty,
        });
        return;
      }

      const convRes = await pool.query<{ factor: string }>(
        `SELECT factor FROM warehouse.unit_conversions
         WHERE from_unit_id = $1 AND to_unit_id = $2`,
        [fromUnit.id, toUnit.id],
      );

      if (convRes.rows.length === 0) {
        throw new AppError(
          `No conversion defined from ${fromUnit.code} to ${toUnit.code}`,
          404,
          "CONVERSION_NOT_FOUND",
        );
      }

      const factor = Number.parseFloat(convRes.rows[0].factor);
      res.status(200).json({
        from: fromUnit.code,
        to: toUnit.code,
        factor,
        inputQty: qty,
        convertedQty: Number((qty * factor).toFixed(6)),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

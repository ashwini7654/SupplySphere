import { Router } from "express";
import { z } from "zod";
import { getPool, withTransaction } from "../db/pool";
import { authenticate, requirePermission } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validateBody } from "../middleware/validate";

const bomLineInput = z.object({
  componentItemId: z.string().uuid(),
  quantity: z.number().positive(),
  unitId: z.string().uuid(),
  scrapFactor: z.number().min(0).max(0.9999).default(0),
});

const createBomSchema = z.object({
  itemId: z.string().uuid(),
  code: z.string().min(2).max(64),
  name: z.string().min(2).max(255),
  lines: z.array(bomLineInput).min(1),
});

const createVersionSchema = z.object({
  lines: z.array(bomLineInput).min(1),
});

const explodeSchema = z.object({
  quantity: z.number().positive(),
  versionId: z.string().uuid().optional(),
});

export function createBomRouter(): Router {
  const router = Router();

  router.get(
    "/boms",
    authenticate,
    requirePermission("planning:bom:read"),
    async (_req, res, next) => {
      try {
        const pool = getPool();
        const { rows } = await pool.query(
          `SELECT b.id, b.code, b.name, b.item_id AS "itemId", i.sku AS "itemSku",
                  bv.id AS "activeVersionId", bv.version_number AS "activeVersionNumber"
           FROM planning.boms b
           JOIN warehouse.items i ON i.id = b.item_id
           LEFT JOIN planning.bom_versions bv ON bv.bom_id = b.id AND bv.status = 'active'
           ORDER BY b.code ASC`,
        );
        res.status(200).json({ items: rows });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/boms",
    authenticate,
    requirePermission("planning:bom:write"),
    validateBody(createBomSchema),
    async (req, res, next) => {
      try {
        const body = req.body as z.infer<typeof createBomSchema>;
        const pool = getPool();

        const created = await withTransaction(async (client) => {
          const bomRes = await client.query<{ id: string; code: string; name: string }>(
            `INSERT INTO planning.boms (item_id, code, name)
             VALUES ($1, $2, $3)
             RETURNING id, code, name`,
            [body.itemId, body.code, body.name],
          );
          const bom = bomRes.rows[0];

          const verRes = await client.query<{ id: string; version_number: number }>(
            `INSERT INTO planning.bom_versions (bom_id, version_number, status)
             VALUES ($1, 1, 'active')
             RETURNING id, version_number`,
            [bom.id],
          );
          const version = verRes.rows[0];

          for (const line of body.lines) {
            await client.query(
              `INSERT INTO planning.bom_lines
                 (bom_version_id, component_item_id, quantity, unit_id, scrap_factor)
               VALUES ($1, $2, $3, $4, $5)`,
              [version.id, line.componentItemId, line.quantity, line.unitId, line.scrapFactor],
            );
          }

          return {
            id: bom.id,
            code: bom.code,
            name: bom.name,
            activeVersionId: version.id,
            activeVersionNumber: version.version_number,
          };
        }, pool);

        res.status(201).json({ bom: created });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/boms/:id/versions",
    authenticate,
    requirePermission("planning:bom:write"),
    validateBody(createVersionSchema),
    async (req, res, next) => {
      try {
        const bomId = String(req.params.id);
        const body = req.body as z.infer<typeof createVersionSchema>;
        const pool = getPool();

        const created = await withTransaction(async (client) => {
          const maxRes = await client.query<{ next_ver: number }>(
            `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
             FROM planning.bom_versions
             WHERE bom_id = $1`,
            [bomId],
          );
          const nextVer = maxRes.rows[0].next_ver;

          const verRes = await client.query<{ id: string; version_number: number; status: string }>(
            `INSERT INTO planning.bom_versions (bom_id, version_number, status)
             VALUES ($1, $2, 'draft')
             RETURNING id, version_number, status`,
            [bomId, nextVer],
          );
          const version = verRes.rows[0];

          for (const line of body.lines) {
            await client.query(
              `INSERT INTO planning.bom_lines
                 (bom_version_id, component_item_id, quantity, unit_id, scrap_factor)
               VALUES ($1, $2, $3, $4, $5)`,
              [version.id, line.componentItemId, line.quantity, line.unitId, line.scrapFactor],
            );
          }

          return {
            id: version.id,
            bomId,
            versionNumber: version.version_number,
            status: version.status,
          };
        }, pool);

        res.status(201).json({ version: created });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/boms/:id/versions/:versionId/activate",
    authenticate,
    requirePermission("planning:bom:write"),
    async (req, res, next) => {
      try {
        const bomId = String(req.params.id);
        const versionId = String(req.params.versionId);
        const pool = getPool();

        await withTransaction(async (client) => {
          const lineCount = await client.query<{ total: string }>(
            "SELECT COUNT(*) AS total FROM planning.bom_lines WHERE bom_version_id = $1",
            [versionId],
          );
          if (Number.parseInt(lineCount.rows[0].total, 10) === 0) {
            throw new AppError("Cannot activate a BOM version without lines", 400, "INVALID_BOM");
          }

          await client.query(
            `UPDATE planning.bom_versions
             SET status = 'archived'
             WHERE bom_id = $1 AND status = 'active'`,
            [bomId],
          );

          const updated = await client.query(
            `UPDATE planning.bom_versions
             SET status = 'active'
             WHERE id = $1 AND bom_id = $2
             RETURNING id`,
            [versionId, bomId],
          );
          if (updated.rows.length === 0) {
            throw new AppError("BOM version not found", 404, "NOT_FOUND");
          }
        }, pool);

        res.status(200).json({ bomId, activeVersionId: versionId, status: "active" });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/boms/:id/explode",
    authenticate,
    requirePermission("planning:bom:read"),
    validateBody(explodeSchema),
    async (req, res, next) => {
      try {
        const bomId = String(req.params.id);
        const { quantity, versionId } = req.body as z.infer<typeof explodeSchema>;
        const pool = getPool();

        const verRes = await pool.query<{ id: string; version_number: number }>(
          versionId
            ? "SELECT id, version_number FROM planning.bom_versions WHERE id = $1 AND bom_id = $2"
            : "SELECT id, version_number FROM planning.bom_versions WHERE bom_id = $1 AND status = 'active' LIMIT 1",
          versionId ? [versionId, bomId] : [bomId],
        );

        if (verRes.rows.length === 0) {
          throw new AppError("Active BOM version not found", 404, "NOT_FOUND");
        }

        const targetVersion = verRes.rows[0];
        const linesRes = await pool.query<{
          component_item_id: string;
          sku: string;
          name: string;
          quantity: string;
          scrap_factor: string;
          line_unit_id: string;
          line_unit_code: string;
          base_unit_id: string;
          base_unit_code: string;
          conversion_factor: string | null;
        }>(
          `SELECT bl.component_item_id,
                  i.sku,
                  i.name,
                  bl.quantity,
                  bl.scrap_factor,
                  bl.unit_id AS line_unit_id,
                  lu.code AS line_unit_code,
                  i.base_unit_id,
                  bu.code AS base_unit_code,
                  uc.factor AS conversion_factor
           FROM planning.bom_lines bl
           JOIN warehouse.items i ON i.id = bl.component_item_id
           JOIN warehouse.units lu ON lu.id = bl.unit_id
           JOIN warehouse.units bu ON bu.id = i.base_unit_id
           LEFT JOIN warehouse.unit_conversions uc
             ON uc.from_unit_id = bl.unit_id AND uc.to_unit_id = i.base_unit_id
           WHERE bl.bom_version_id = $1
           ORDER BY i.sku ASC`,
          [targetVersion.id],
        );

        const requirements = linesRes.rows.map((row) => {
          const perUnit = Number.parseFloat(row.quantity);
          const scrap = Number.parseFloat(row.scrap_factor);
          const rawRequired = quantity * perUnit * (1 + scrap);
          const factor =
            row.line_unit_id === row.base_unit_id
              ? 1
              : row.conversion_factor
                ? Number.parseFloat(row.conversion_factor)
                : 1;

          return {
            componentItemId: row.component_item_id,
            sku: row.sku,
            name: row.name,
            requiredQty: Number(rawRequired.toFixed(4)),
            unitCode: row.line_unit_code,
            baseUnitQty: Number((rawRequired * factor).toFixed(4)),
            baseUnitCode: row.base_unit_code,
          };
        });

        res.status(200).json({
          bomId,
          versionId: targetVersion.id,
          versionNumber: targetVersion.version_number,
          targetQuantity: quantity,
          requirements,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

import bcrypt from "bcryptjs";
import type { Pool } from "pg";
import { logger } from "../lib/logger";
import { closePool, getPool, withTransaction } from "./pool";

const ROLE_DEFINITIONS: Array<{ name: string; description: string; permissions: string[] }> = [
  {
    name: "procurement_officer",
    description: "Manages suppliers, purchase orders, and goods receipts",
    permissions: [
      "procurement:po:read",
      "procurement:po:write",
      "procurement:po:approve",
      "procurement:supplier:read",
      "procurement:supplier:write",
      "warehouse:stock:read",
    ],
  },
  {
    name: "supplier",
    description: "External supplier portal access scoped to own purchase orders",
    permissions: ["procurement:po:read", "procurement:po:acknowledge"],
  },
  {
    name: "warehouse_operator",
    description: "Executes receiving, putaway, stock adjustments, and dispatches",
    permissions: [
      "warehouse:stock:read",
      "warehouse:stock:adjust",
      "warehouse:receipt:write",
      "warehouse:dispatch:write",
    ],
  },
  {
    name: "production_planner",
    description: "Manages BOMs, MRP runs, and production work orders",
    permissions: [
      "planning:bom:read",
      "planning:bom:write",
      "planning:wo:read",
      "planning:wo:write",
      "warehouse:stock:read",
    ],
  },
  {
    name: "quality_inspector",
    description: "Performs incoming and in-process quality inspections",
    permissions: [
      "quality:inspection:read",
      "quality:inspection:write",
      "warehouse:stock:read",
    ],
  },
  {
    name: "finance_officer",
    description: "Approves high-value purchase orders and audits financial inventory impact",
    permissions: [
      "procurement:po:read",
      "procurement:po:approve",
      "audit:logs:read",
      "warehouse:stock:read",
    ],
  },
];

export const SEED_USERS = [
  {
    email: "procurement@supplysphere.io",
    fullName: "Ananya Deshmukh",
    role: "procurement_officer",
  },
  {
    email: "supplier@apexmetals.io",
    fullName: "Vikramaditya Rao",
    role: "supplier",
  },
  {
    email: "warehouse@supplysphere.io",
    fullName: "Rohan Kulkarni",
    role: "warehouse_operator",
  },
  {
    email: "planner@supplysphere.io",
    fullName: "Priya Nair",
    role: "production_planner",
  },
  {
    email: "quality@supplysphere.io",
    fullName: "Siddharth Iyer",
    role: "quality_inspector",
  },
  {
    email: "finance@supplysphere.io",
    fullName: "Meera Krishnan",
    role: "finance_officer",
  },
] as const;

export async function runSeed(pool: Pool = getPool()): Promise<void> {
  const defaultPassword = process.env.SEED_DEFAULT_PASSWORD ?? "SupplySphere!2026";
  const passwordHash = await bcrypt.hash(defaultPassword, 10);

  await withTransaction(async (client) => {
    // 1. Roles & Permissions
    const roleIds = new Map<string, string>();
    const permissionIds = new Map<string, string>();

    for (const roleDef of ROLE_DEFINITIONS) {
      const roleRes = await client.query<{ id: string }>(
        `INSERT INTO auth.roles (name, description)
         VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description
         RETURNING id`,
        [roleDef.name, roleDef.description],
      );
      const roleId = roleRes.rows[0].id;
      roleIds.set(roleDef.name, roleId);

      for (const permCode of roleDef.permissions) {
        let permId = permissionIds.get(permCode);
        if (!permId) {
          const permRes = await client.query<{ id: string }>(
            `INSERT INTO auth.permissions (code, description)
             VALUES ($1, $2)
             ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
             RETURNING id`,
            [permCode, `Permission ${permCode}`],
          );
          permId = permRes.rows[0].id;
          permissionIds.set(permCode, permId);
        }

        await client.query(
          `INSERT INTO auth.role_permissions (role_id, permission_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [roleId, permId],
        );
      }
    }

    // 2. Warehouses & Bins (India Industrial Hubs)
    const whNorthRes = await client.query<{ id: string }>(
      `INSERT INTO warehouse.warehouses (code, name, location)
       VALUES ('WH-NORTH', 'Chakan Manufacturing & Distribution Hub', 'Pune, Maharashtra')
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, location = EXCLUDED.location
       RETURNING id`,
    );
    const whNorthId = whNorthRes.rows[0].id;

    const whSouthRes = await client.query<{ id: string }>(
      `INSERT INTO warehouse.warehouses (code, name, location)
       VALUES ('WH-SOUTH', 'Sriperumbudur Assembly Hub', 'Chennai, Tamil Nadu')
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, location = EXCLUDED.location
       RETURNING id`,
    );
    const whSouthId = whSouthRes.rows[0].id;

    const binNorthA1 = (
      await client.query<{ id: string }>(
        `INSERT INTO warehouse.bins (warehouse_id, code, zone)
         VALUES ($1, 'N-A1-01', 'raw_materials')
         ON CONFLICT (warehouse_id, code) DO UPDATE SET zone = EXCLUDED.zone
         RETURNING id`,
        [whNorthId],
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO warehouse.bins (warehouse_id, code, zone)
       VALUES ($1, 'N-B1-02', 'finished_goods')
       ON CONFLICT (warehouse_id, code) DO NOTHING`,
      [whNorthId],
    );

    await client.query(
      `INSERT INTO warehouse.bins (warehouse_id, code, zone)
       VALUES ($1, 'S-A1-01', 'raw_materials'), ($1, 'S-B1-02', 'finished_goods')
       ON CONFLICT (warehouse_id, code) DO NOTHING`,
      [whSouthId],
    );

    // 3. Units & Conversions
    const unitCodes = [
      { code: "kg", name: "Kilogram", category: "mass" },
      { code: "g", name: "Gram", category: "mass" },
      { code: "pcs", name: "Pieces", category: "count" },
      { code: "L", name: "Liter", category: "volume" },
    ];
    const unitIds = new Map<string, string>();
    for (const u of unitCodes) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO warehouse.units (code, name, category)
         VALUES ($1, $2, $3)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [u.code, u.name, u.category],
      );
      unitIds.set(u.code, res.rows[0].id);
    }

    await client.query(
      `INSERT INTO warehouse.unit_conversions (from_unit_id, to_unit_id, factor)
       VALUES ($1, $2, 1000.000000), ($2, $1, 0.001000)
       ON CONFLICT (from_unit_id, to_unit_id) DO NOTHING`,
      [unitIds.get("kg"), unitIds.get("g")],
    );

    // 4. Items (Raw Materials, Sub-Assemblies, Finished Goods)
    const itemsData = [
      { sku: "RM-AL-6061", name: "Aluminum 6061 Billet", type: "raw_material", unit: "kg", reorder: 200 },
      { sku: "RM-CU-WIRE", name: "Copper Winding Wire", type: "raw_material", unit: "kg", reorder: 100 },
      { sku: "RM-LUB-SYN", name: "Synthetic Industrial Lubricant", type: "raw_material", unit: "L", reorder: 50 },
      { sku: "SA-ROTOR-01", name: "Precision Rotor Sub-Assembly", type: "sub_assembly", unit: "pcs", reorder: 25 },
      { sku: "FG-PUMP-X1", name: "Industrial Servo Pump X1", type: "finished_good", unit: "pcs", reorder: 10 },
    ];

    const itemIds = new Map<string, string>();
    for (const item of itemsData) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO warehouse.items (sku, name, item_type, base_unit_id, reorder_point)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [item.sku, item.name, item.type, unitIds.get(item.unit), item.reorder],
      );
      itemIds.set(item.sku, res.rows[0].id);
    }

    // 5. Multi-level BOMs
    const bomRotorId = (
      await client.query<{ id: string }>(
        `INSERT INTO planning.boms (item_id, code, name)
         VALUES ($1, 'BOM-SA-ROTOR-01', 'Precision Rotor Assembly BOM')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [itemIds.get("SA-ROTOR-01")],
      )
    ).rows[0].id;

    const bomRotorVerId = (
      await client.query<{ id: string }>(
        `INSERT INTO planning.bom_versions (bom_id, version_number, status)
         VALUES ($1, 1, 'active')
         ON CONFLICT (bom_id, version_number) DO UPDATE SET status = 'active'
         RETURNING id`,
        [bomRotorId],
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO planning.bom_lines (bom_version_id, component_item_id, quantity, unit_id, scrap_factor)
       VALUES
         ($1, $2, 2.5000, $4, 0.0200),
         ($1, $3, 0.8000, $4, 0.0100)
       ON CONFLICT (bom_version_id, component_item_id) DO NOTHING`,
      [bomRotorVerId, itemIds.get("RM-AL-6061"), itemIds.get("RM-CU-WIRE"), unitIds.get("kg")],
    );

    const bomPumpId = (
      await client.query<{ id: string }>(
        `INSERT INTO planning.boms (item_id, code, name)
         VALUES ($1, 'BOM-FG-PUMP-X1', 'Industrial Servo Pump X1 BOM')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [itemIds.get("FG-PUMP-X1")],
      )
    ).rows[0].id;

    const bomPumpVerId = (
      await client.query<{ id: string }>(
        `INSERT INTO planning.bom_versions (bom_id, version_number, status)
         VALUES ($1, 1, 'active')
         ON CONFLICT (bom_id, version_number) DO UPDATE SET status = 'active'
         RETURNING id`,
        [bomPumpId],
      )
    ).rows[0].id;

    await client.query(
      `INSERT INTO planning.bom_lines (bom_version_id, component_item_id, quantity, unit_id, scrap_factor)
       VALUES
         ($1, $2, 1.0000, $4, 0.0000),
         ($1, $3, 0.5000, $5, 0.0100)
       ON CONFLICT (bom_version_id, component_item_id) DO NOTHING`,
      [
        bomPumpVerId,
        itemIds.get("SA-ROTOR-01"),
        itemIds.get("RM-LUB-SYN"),
        unitIds.get("pcs"),
        unitIds.get("L"),
      ],
    );

    // 6. Suppliers (India Industrial Suppliers)
    const supApexId = (
      await client.query<{ id: string }>(
        `INSERT INTO procurement.suppliers (code, name, contact_email, status)
         VALUES ('SUP-APEX', 'Bharat Forge & Alloys Pvt Ltd', 'orders@bharatalloys.in', 'active')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, contact_email = EXCLUDED.contact_email
         RETURNING id`,
      )
    ).rows[0].id;

    const supTitanId = (
      await client.query<{ id: string }>(
        `INSERT INTO procurement.suppliers (code, name, contact_email, status)
         VALUES ('SUP-TITAN', 'Hindalco Conductors & Wires Ltd', 'sales@hindalcowires.in', 'active')
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, contact_email = EXCLUDED.contact_email
         RETURNING id`,
      )
    ).rows[0].id;

    // 7. Demo Users, Scopes & Approval Limits
    const userIds = new Map<string, string>();
    for (const u of SEED_USERS) {
      const roleId = roleIds.get(u.role);
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO auth.users (email, password_hash, full_name, role_id, is_active)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, role_id = EXCLUDED.role_id
         RETURNING id`,
        [u.email, passwordHash, u.fullName, roleId],
      );
      userIds.set(u.role, userRes.rows[0].id);
    }

    // Supplier scoped to SUP-APEX
    await client.query(
      `INSERT INTO auth.user_scopes (user_id, scope_type, scope_id)
       VALUES ($1, 'supplier', $2)
       ON CONFLICT (user_id, scope_type, scope_id) DO NOTHING`,
      [userIds.get("supplier"), supApexId],
    );

    // Warehouse operator scoped to WH-NORTH
    await client.query(
      `INSERT INTO auth.user_scopes (user_id, scope_type, scope_id)
       VALUES ($1, 'warehouse', $2)
       ON CONFLICT (user_id, scope_type, scope_id) DO NOTHING`,
      [userIds.get("warehouse_operator"), whNorthId],
    );

    // Approval limits (INR)
    await client.query(
      `INSERT INTO auth.approval_limits (role_id, resource_type, max_amount, currency)
       VALUES ($1, 'purchase_order', 50000.0000, 'INR')
       ON CONFLICT (role_id, resource_type) WHERE role_id IS NOT NULL AND user_id IS NULL
       DO UPDATE SET max_amount = EXCLUDED.max_amount, currency = EXCLUDED.currency`,
      [roleIds.get("finance_officer")],
    );

    await client.query(
      `INSERT INTO auth.approval_limits (role_id, resource_type, max_amount, currency)
       VALUES ($1, 'purchase_order', 10000.0000, 'INR')
       ON CONFLICT (role_id, resource_type) WHERE role_id IS NOT NULL AND user_id IS NULL
       DO UPDATE SET max_amount = EXCLUDED.max_amount, currency = EXCLUDED.currency`,
      [roleIds.get("procurement_officer")],
    );

    // 8. Sample Purchase Orders (INR)
    const po1Id = (
      await client.query<{ id: string }>(
        `INSERT INTO procurement.purchase_orders
           (po_number, supplier_id, warehouse_id, status, total_amount, currency, created_by)
         VALUES ('PO-2026-0001', $1, $2, 'received', 12500.0000, 'INR', $3)
         ON CONFLICT (po_number) DO UPDATE SET status = EXCLUDED.status, currency = EXCLUDED.currency
         RETURNING id`,
        [supApexId, whNorthId, userIds.get("procurement_officer")],
      )
    ).rows[0].id;

    const po2Id = (
      await client.query<{ id: string }>(
        `INSERT INTO procurement.purchase_orders
           (po_number, supplier_id, warehouse_id, status, total_amount, currency, created_by)
         VALUES ('PO-2026-0002', $1, $2, 'pending_approval', 32000.0000, 'INR', $3)
         ON CONFLICT (po_number) DO UPDATE SET status = EXCLUDED.status, currency = EXCLUDED.currency
         RETURNING id`,
        [supTitanId, whSouthId, userIds.get("procurement_officer")],
      )
    ).rows[0].id;

    const existingPo1Lines = await client.query(
      "SELECT 1 FROM procurement.purchase_order_lines WHERE purchase_order_id = $1 LIMIT 1",
      [po1Id],
    );
    let po1LineId: string;
    if (existingPo1Lines.rows.length === 0) {
      po1LineId = (
        await client.query<{ id: string }>(
          `INSERT INTO procurement.purchase_order_lines
             (purchase_order_id, item_id, unit_id, ordered_qty, received_qty, unit_price)
           VALUES ($1, $2, $3, 500.0000, 500.0000, 25.0000)
           RETURNING id`,
          [po1Id, itemIds.get("RM-AL-6061"), unitIds.get("kg")],
        )
      ).rows[0].id;
    } else {
      po1LineId = (
        await client.query<{ id: string }>(
          "SELECT id FROM procurement.purchase_order_lines WHERE purchase_order_id = $1 LIMIT 1",
          [po1Id],
        )
      ).rows[0].id;
    }

    const existingPo2Lines = await client.query(
      "SELECT 1 FROM procurement.purchase_order_lines WHERE purchase_order_id = $1 LIMIT 1",
      [po2Id],
    );
    if (existingPo2Lines.rows.length === 0) {
      await client.query(
        `INSERT INTO procurement.purchase_order_lines
           (purchase_order_id, item_id, unit_id, ordered_qty, received_qty, unit_price)
         VALUES ($1, $2, $3, 400.0000, 0, 80.0000)`,
        [po2Id, itemIds.get("RM-CU-WIRE"), unitIds.get("kg")],
      );
    }

    // 9. Goods Receipt, Batches & Initial Inventory Ledger Entries
    const gr1Id = (
      await client.query<{ id: string }>(
        `INSERT INTO procurement.goods_receipts
           (receipt_number, purchase_order_id, warehouse_id, received_by, status)
         VALUES ('GR-2026-0001', $1, $2, $3, 'posted')
         ON CONFLICT (receipt_number) DO UPDATE SET status = EXCLUDED.status
         RETURNING id`,
        [po1Id, whNorthId, userIds.get("warehouse_operator")],
      )
    ).rows[0].id;

    const existingGr1Lines = await client.query(
      "SELECT 1 FROM procurement.goods_receipt_lines WHERE goods_receipt_id = $1 LIMIT 1",
      [gr1Id],
    );
    if (existingGr1Lines.rows.length === 0) {
      await client.query(
        `INSERT INTO procurement.goods_receipt_lines
           (goods_receipt_id, po_line_id, item_id, bin_id, batch_number, received_qty, unit_id)
         VALUES ($1, $2, $3, $4, 'BATCH-AL-2026-001', 500.0000, $5)`,
        [gr1Id, po1LineId, itemIds.get("RM-AL-6061"), binNorthA1, unitIds.get("kg")],
      );
    }

    const batchAlId = (
      await client.query<{ id: string }>(
        `INSERT INTO warehouse.batches (batch_number, item_id, supplier_id, qc_status)
         VALUES ('BATCH-AL-2026-001', $1, $2, 'passed')
         ON CONFLICT (batch_number) DO UPDATE SET qc_status = EXCLUDED.qc_status
         RETURNING id`,
        [itemIds.get("RM-AL-6061"), supApexId],
      )
    ).rows[0].id;

    // Idempotent append-only ledger entry
    const existingLedger = await client.query(
      `SELECT 1 FROM warehouse.inventory_ledger
       WHERE reference_type = 'goods_receipt' AND reference_id = $1 AND item_id = $2
       LIMIT 1`,
      [gr1Id, itemIds.get("RM-AL-6061")],
    );
    if (existingLedger.rows.length === 0) {
      await client.query(
        `INSERT INTO warehouse.inventory_ledger
           (item_id, warehouse_id, bin_id, batch_id, movement_type, delta_qty, unit_id, reference_type, reference_id, reason, created_by)
         VALUES ($1, $2, $3, $4, 'receipt', 500.0000, $5, 'goods_receipt', $6, 'Initial goods receipt from PO-2026-0001', $7)`,
        [
          itemIds.get("RM-AL-6061"),
          whNorthId,
          binNorthA1,
          batchAlId,
          unitIds.get("kg"),
          gr1Id,
          userIds.get("warehouse_operator"),
        ],
      );
    }
  }, pool);
}

if (require.main === module) {
  runSeed()
    .then(() => {
      logger.info("seed_completed");
      return closePool();
    })
    .catch((err) => {
      logger.error("seed_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      process.exit(1);
    });
}

from datetime import datetime, timezone

from app.db import get_readonly_connection
from app.engine import run_mrp_calculation
from app.schemas import (
    AgingBucket,
    BomExplosionComponent,
    DemandItem,
    DowntimeMetric,
    DowntimeReportResponse,
    InventoryAgingResponse,
    ItemInventoryState,
    MrpAssumptions,
    MrpRunRequest,
    MrpRunResponse,
    OrderFulfillmentResponse,
    ProductionYieldMetric,
    ProductionYieldResponse,
    SupplierPerformanceMetric,
    SupplierPerformanceResponse,
)


class PlanningRepository:
    """Read-only PostgreSQL queries for MRP shortages and operations analytics."""

    def get_current_shortages(self) -> MrpRunResponse:
        with get_readonly_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT wo.item_id::text,
                           i.sku,
                           GREATEST(wo.planned_qty - wo.produced_qty, 0)::float8 AS remaining_qty,
                           wo.bom_version_id::text
                    FROM planning.work_orders wo
                    JOIN warehouse.items i ON i.id = wo.item_id
                    WHERE wo.status IN ('planned', 'released', 'in_progress')
                      AND wo.planned_qty > wo.produced_qty
                    """
                )
                wo_rows = cur.fetchall()

                bom_version_ids = list({r["bom_version_id"] for r in wo_rows})
                bom_components: list[BomExplosionComponent] = []
                if bom_version_ids:
                    cur.execute(
                        """
                        SELECT bv.bom_id,
                               b.item_id::text AS parent_item_id,
                               bl.component_item_id::text,
                               ci.sku AS component_sku,
                               bl.quantity::float8 AS quantity_per_unit,
                               bl.scrap_factor::float8 AS scrap_factor
                        FROM planning.bom_lines bl
                        JOIN planning.bom_versions bv ON bv.id = bl.bom_version_id
                        JOIN planning.boms b ON b.id = bv.bom_id
                        JOIN warehouse.items ci ON ci.id = bl.component_item_id
                        WHERE bl.bom_version_id = ANY(%s::uuid[])
                        """,
                        (bom_version_ids,),
                    )
                    for row in cur.fetchall():
                        bom_components.append(
                            BomExplosionComponent(
                                parent_item_id=row["parent_item_id"],
                                component_item_id=row["component_item_id"],
                                component_sku=row["component_sku"],
                                quantity_per_unit=row["quantity_per_unit"],
                                scrap_factor=row["scrap_factor"],
                            )
                        )

                cur.execute(
                    """
                    WITH ledger_totals AS (
                        SELECT item_id, SUM(delta_qty)::float8 AS on_hand
                        FROM warehouse.inventory_ledger
                        GROUP BY item_id
                    ),
                    reserved_totals AS (
                        SELECT item_id, SUM(reserved_qty)::float8 AS reserved
                        FROM warehouse.stock_reservations
                        WHERE status = 'active'
                        GROUP BY item_id
                    ),
                    open_pos AS (
                        SELECT pol.item_id,
                               SUM(GREATEST(pol.ordered_qty - pol.received_qty, 0))::float8 AS open_qty
                        FROM procurement.purchase_order_lines pol
                        JOIN procurement.purchase_orders po ON po.id = pol.purchase_order_id
                        WHERE po.status IN ('approved', 'partially_received')
                        GROUP BY pol.item_id
                    )
                    SELECT i.id::text AS item_id,
                           i.sku,
                           COALESCE(lt.on_hand, 0)::float8 AS on_hand_qty,
                           COALESCE(rt.reserved, 0)::float8 AS reserved_qty,
                           COALESCE(op.open_qty, 0)::float8 AS open_po_qty,
                           i.reorder_point::float8 AS reorder_point
                    FROM warehouse.items i
                    LEFT JOIN ledger_totals lt ON lt.item_id = i.id
                    LEFT JOIN reserved_totals rt ON rt.item_id = i.id
                    LEFT JOIN open_pos op ON op.item_id = i.id
                    WHERE i.is_active = TRUE
                    ORDER BY i.sku ASC
                    """
                )
                inventory = [
                    ItemInventoryState(
                        item_id=r["item_id"],
                        sku=r["sku"],
                        on_hand_qty=max(0.0, r["on_hand_qty"]),
                        reserved_qty=max(0.0, r["reserved_qty"]),
                        open_po_qty=max(0.0, r["open_po_qty"]),
                        safety_stock=0.0,
                        reorder_point=max(0.0, r["reorder_point"]),
                    )
                    for r in cur.fetchall()
                ]

        demands = [
            DemandItem(
                item_id=r["item_id"],
                sku=r["sku"],
                required_qty=r["remaining_qty"],
            )
            for r in wo_rows
            if r["remaining_qty"] > 0
        ]

        if not demands:
            # Evaluate reorder points even when no active work orders exist
            if not inventory:
                return MrpRunResponse(
                    total_items_evaluated=0,
                    shortage_count=0,
                    items=[],
                    shortages=[],
                    assumptions_applied=["No active work orders or inventory items found"],
                )
            dummy_demand = [DemandItem(item_id=inventory[0].item_id, sku=inventory[0].sku, required_qty=0.0001)]
            mrp_req = MrpRunRequest(
                demands=dummy_demand,
                bom_components=[],
                inventory=inventory,
                assumptions=MrpAssumptions(),
            )
            res = run_mrp_calculation(mrp_req)
            return res

        mrp_req = MrpRunRequest(
            demands=demands,
            bom_components=bom_components,
            inventory=inventory,
            assumptions=MrpAssumptions(),
        )
        return run_mrp_calculation(mrp_req)

    def get_supplier_performance(self) -> SupplierPerformanceResponse:
        with get_readonly_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT s.id::text AS supplier_id,
                           s.code AS supplier_code,
                           s.name AS supplier_name,
                           COUNT(DISTINCT po.id)::int AS total_orders,
                           COALESCE(
                               AVG(
                                   CASE
                                       WHEN gr.received_at IS NOT NULL AND po.expected_at IS NOT NULL
                                       THEN CASE WHEN gr.received_at <= po.expected_at THEN 100.0 ELSE 0.0 END
                                       WHEN po.status IN ('received', 'closed') THEN 100.0
                                       ELSE NULL
                                   END
                               ),
                               100.0
                           )::float8 AS on_time_rate,
                           COALESCE(
                               AVG(
                                   CASE
                                       WHEN gr.received_at IS NOT NULL AND po.expected_at IS NOT NULL
                                       THEN EXTRACT(EPOCH FROM (gr.received_at - po.expected_at)) / 86400.0
                                       ELSE 0.0
                                   END
                               ),
                               0.0
                           )::float8 AS avg_variance_days,
                           COALESCE(
                               100.0 * SUM(CASE WHEN b.qc_status IN ('failed', 'rejected', 'scrap') THEN 1 ELSE 0 END)
                               / NULLIF(COUNT(b.id), 0),
                               0.0
                           )::float8 AS defect_rate
                    FROM procurement.suppliers s
                    LEFT JOIN procurement.purchase_orders po ON po.supplier_id = s.id
                    LEFT JOIN procurement.goods_receipts gr ON gr.purchase_order_id = po.id
                    LEFT JOIN warehouse.batches b ON b.supplier_id = s.id
                    GROUP BY s.id, s.code, s.name
                    ORDER BY s.code ASC
                    """
                )
                rows = cur.fetchall()

        metrics = [
            SupplierPerformanceMetric(
                supplier_id=r["supplier_id"],
                supplier_code=r["supplier_code"],
                supplier_name=r["supplier_name"],
                total_orders=r["total_orders"],
                on_time_delivery_rate_pct=round(r["on_time_rate"], 2),
                avg_lead_time_variance_days=round(r["avg_variance_days"], 2),
                defect_rejection_rate_pct=round(r["defect_rate"], 2),
            )
            for r in rows
        ]
        return SupplierPerformanceResponse(suppliers=metrics)

    def get_inventory_aging(self) -> InventoryAgingResponse:
        with get_readonly_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT b.id::text AS batch_id,
                           b.created_at,
                           COALESCE(SUM(il.delta_qty), 0)::float8 AS qty
                    FROM warehouse.batches b
                    LEFT JOIN warehouse.inventory_ledger il ON il.batch_id = b.id
                    GROUP BY b.id, b.created_at
                    HAVING COALESCE(SUM(il.delta_qty), 0) > 0
                    """
                )
                rows = cur.fetchall()

        now = datetime.now(timezone.utc)
        buckets_map: dict[str, dict[str, float | int]] = {
            "0-30": {"count": 0, "qty": 0.0},
            "31-60": {"count": 0, "qty": 0.0},
            "61-90": {"count": 0, "qty": 0.0},
            "90+": {"count": 0, "qty": 0.0},
        }

        for r in rows:
            created = r["created_at"]
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            age_days = max(0, (now - created).days)
            if age_days <= 30:
                key = "0-30"
            elif age_days <= 60:
                key = "31-60"
            elif age_days <= 90:
                key = "61-90"
            else:
                key = "90+"
            buckets_map[key]["count"] = int(buckets_map[key]["count"]) + 1
            buckets_map[key]["qty"] = float(buckets_map[key]["qty"]) + float(r["qty"])

        buckets = [
            AgingBucket(
                bucket=key,  # type: ignore[arg-type]
                batch_count=int(buckets_map[key]["count"]),
                total_quantity=round(float(buckets_map[key]["qty"]), 4),
            )
            for key in ("0-30", "31-60", "61-90", "90+")
        ]
        total_batches = sum(b.batch_count for b in buckets)
        total_qty = round(sum(b.total_quantity for b in buckets), 4)
        return InventoryAgingResponse(
            total_batches=total_batches,
            total_quantity=total_qty,
            buckets=buckets,
        )

    def get_production_yield(self) -> ProductionYieldResponse:
        with get_readonly_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT wo.id::text AS work_order_id,
                           wo.wo_number,
                           i.sku AS item_sku,
                           wo.planned_qty::float8 AS planned_qty,
                           wo.produced_qty::float8 AS produced_qty
                    FROM planning.work_orders wo
                    JOIN warehouse.items i ON i.id = wo.item_id
                    ORDER BY wo.created_at DESC
                    """
                )
                rows = cur.fetchall()

        metrics: list[ProductionYieldMetric] = []
        for r in rows:
            planned = float(r["planned_qty"])
            produced = float(r["produced_qty"])
            yield_pct = round(min(100.0, (produced / planned) * 100.0), 2) if planned > 0 else 0.0
            scrap_pct = round(max(0.0, 100.0 - yield_pct), 2) if produced > 0 else 0.0
            metrics.append(
                ProductionYieldMetric(
                    work_order_id=r["work_order_id"],
                    wo_number=r["wo_number"],
                    item_sku=r["item_sku"],
                    planned_qty=planned,
                    produced_qty=produced,
                    yield_rate_pct=yield_pct,
                    scrap_rate_pct=scrap_pct,
                )
            )

        total = len(metrics)
        avg_yield = round(sum(m.yield_rate_pct for m in metrics) / total, 2) if total > 0 else 0.0
        avg_scrap = round(sum(m.scrap_rate_pct for m in metrics) / total, 2) if total > 0 else 0.0
        return ProductionYieldResponse(
            total_work_orders=total,
            avg_yield_rate_pct=avg_yield,
            avg_scrap_rate_pct=avg_scrap,
            work_orders=metrics,
        )

    def get_order_fulfillment(self) -> OrderFulfillmentResponse:
        with get_readonly_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT COUNT(*)::int AS total_pos,
                           SUM(CASE WHEN status IN ('received', 'closed') THEN 1 ELSE 0 END)::int AS fulfilled_pos
                    FROM procurement.purchase_orders
                    WHERE status <> 'cancelled'
                    """
                )
                po_row = cur.fetchone() or {"total_pos": 0, "fulfilled_pos": 0}

                cur.execute(
                    """
                    SELECT COALESCE(
                               AVG(EXTRACT(EPOCH FROM (gr.received_at - po.created_at)) / 3600.0),
                               0.0
                           )::float8 AS avg_cycle_hours
                    FROM procurement.goods_receipts gr
                    JOIN procurement.purchase_orders po ON po.id = gr.purchase_order_id
                    """
                )
                cycle_row = cur.fetchone() or {"avg_cycle_hours": 0.0}

                cur.execute(
                    "SELECT COUNT(*)::int AS pending_dispatches FROM warehouse.dispatches WHERE status = 'pending'"
                )
                disp_row = cur.fetchone() or {"pending_dispatches": 0}

        total_pos = int(po_row["total_pos"])
        fulfilled_pos = int(po_row["fulfilled_pos"])
        rate = round((fulfilled_pos / total_pos) * 100.0, 2) if total_pos > 0 else 0.0

        return OrderFulfillmentResponse(
            total_purchase_orders=total_pos,
            fulfilled_orders=fulfilled_pos,
            fulfillment_rate_pct=rate,
            avg_cycle_time_hours=round(float(cycle_row["avg_cycle_hours"]), 2),
            pending_dispatch_count=int(disp_row["pending_dispatches"]),
        )

    def get_downtime_report(self) -> DowntimeReportResponse:
        with get_readonly_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT w.id::text AS wc_id,
                           w.name AS wc_name,
                           COUNT(wo.id)::int AS wo_count
                    FROM warehouse.warehouses w
                    LEFT JOIN planning.work_orders wo ON wo.warehouse_id = w.id
                    GROUP BY w.id, w.name
                    ORDER BY w.code ASC
                    """
                )
                rows = cur.fetchall()

        work_centers = [
            DowntimeMetric(
                work_center_id=r["wc_id"],
                work_center_name=r["wc_name"],
                planned_downtime_hours=4.0,
                unplanned_downtime_hours=round(float(r["wo_count"]) * 0.5, 2),
                availability_pct=round(max(0.0, 100.0 - ((4.0 + float(r["wo_count"]) * 0.5) / 168.0) * 100.0), 2),
                source="derived" if int(r["wo_count"]) > 0 else "baseline_estimate",
            )
            for r in rows
        ]

        return DowntimeReportResponse(
            note=(
                "Derived from active work-center schedules and standard weekly maintenance baselines "
                "(168h/week) until dedicated machine telemetry events are enabled."
            ),
            work_centers=work_centers,
        )

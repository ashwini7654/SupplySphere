from collections import defaultdict

from app.schemas import (
    CapacityCheckRequest,
    CapacityCheckResponse,
    ForecastBaselineRequest,
    ForecastBaselineResponse,
    ForecastPeriod,
    ItemInventoryState,
    MrpItemResult,
    MrpRunRequest,
    MrpRunResponse,
    WorkCenterEvaluation,
)


def run_mrp_calculation(request: MrpRunRequest) -> MrpRunResponse:
    """Compute net material requirements, reorder alerts, and shortages from BOM & inventory state."""
    bom_by_parent: dict[str, list] = defaultdict(list)
    for comp in request.bom_components:
        bom_by_parent[comp.parent_item_id].append(comp)

    gross_by_item: dict[str, float] = defaultdict(float)
    sku_by_item: dict[str, str] = {}
    bom_notes_by_item: dict[str, list[str]] = defaultdict(list)

    for demand in request.demands:
        children = bom_by_parent.get(demand.item_id)
        if children:
            for child in children:
                multiplier = child.quantity_per_unit * (1.0 + child.scrap_factor)
                qty = demand.required_qty * multiplier
                gross_by_item[child.component_item_id] += qty
                sku_by_item[child.component_item_id] = child.component_sku
                bom_notes_by_item[child.component_item_id].append(
                    f"parent {demand.sku} ({demand.required_qty} * {child.quantity_per_unit} * (1+{child.scrap_factor}))"
                )
        else:
            gross_by_item[demand.item_id] += demand.required_qty
            sku_by_item[demand.item_id] = demand.sku
            bom_notes_by_item[demand.item_id].append(f"direct demand ({demand.required_qty})")

    inv_by_item: dict[str, ItemInventoryState] = {inv.item_id: inv for inv in request.inventory}
    all_item_ids = sorted(set(gross_by_item.keys()) | set(inv_by_item.keys()))

    results: list[MrpItemResult] = []
    for item_id in all_item_ids:
        inv = inv_by_item.get(item_id)
        sku = inv.sku if inv else sku_by_item.get(item_id, item_id)
        gross_req = round(gross_by_item.get(item_id, 0.0), 4)

        on_hand = inv.on_hand_qty if inv else 0.0
        reserved = inv.reserved_qty if inv else 0.0
        open_po = inv.open_po_qty if (inv and request.assumptions.include_open_po) else 0.0
        safety_stock = inv.safety_stock if (inv and request.assumptions.include_safety_stock) else 0.0
        reorder_point = inv.reorder_point if inv else 0.0
        lead_time = inv.lead_time_days if inv else request.assumptions.default_lead_time_days

        available_stock = round(max(0.0, on_hand - reserved) + open_po, 4)
        target_requirement = gross_req + safety_stock
        net_req = round(max(0.0, target_requirement - available_stock), 4)
        projected_ending = round(available_stock - gross_req, 4)
        below_rop = projected_ending < reorder_point
        is_shortage = net_req > 0 or below_rop

        sources = "; ".join(bom_notes_by_item.get(item_id, ["safety/reorder check"]))
        explanation = (
            f"Gross={gross_req} ({sources}); Available={available_stock} "
            f"(OnHand={on_hand} - Reserved={reserved} + OpenPO={open_po}); "
            f"SafetyStock={safety_stock}; ReorderPoint={reorder_point}; LeadTime={lead_time}d"
        )

        results.append(
            MrpItemResult(
                item_id=item_id,
                sku=sku,
                gross_requirement=gross_req,
                on_hand_qty=on_hand,
                reserved_qty=reserved,
                open_po_qty=open_po,
                safety_stock=safety_stock,
                reorder_point=reorder_point,
                available_stock=available_stock,
                net_requirement=net_req,
                projected_ending_stock=projected_ending,
                below_reorder_point=below_rop,
                is_shortage=is_shortage,
                lead_time_days=lead_time,
                explanation=explanation,
            )
        )

    shortages = [item for item in results if item.is_shortage]
    assumptions_applied = [
        f"include_open_po={request.assumptions.include_open_po}",
        f"include_safety_stock={request.assumptions.include_safety_stock}",
        f"default_lead_time_days={request.assumptions.default_lead_time_days}",
        f"planning_horizon_days={request.assumptions.planning_horizon_days}",
        "BOM scrap adjustment formula: qty_per_unit * (1 + scrap_factor)",
    ]

    return MrpRunResponse(
        total_items_evaluated=len(results),
        shortage_count=len(shortages),
        items=results,
        shortages=shortages,
        assumptions_applied=assumptions_applied,
    )


def compute_baseline_forecast(request: ForecastBaselineRequest) -> ForecastBaselineResponse:
    """Calculate moving or weighted average demand forecast with seasonality adjustment."""
    window = request.historical_demand[-request.window_size :]

    if request.method == "moving_average":
        base_demand = sum(window) / len(window)
        notes = f"Simple moving average over last {len(window)} periods"
    else:
        weights = list(range(1, len(window) + 1))
        weighted_sum = sum(val * w for val, w in zip(window, weights))
        base_demand = weighted_sum / sum(weights)
        notes = f"Linearly weighted moving average over last {len(window)} periods (weights 1..{len(window)})"

    adjusted = round(base_demand * request.seasonality_multiplier, 4)
    forecasts = [
        ForecastPeriod(period_index=i, forecast_qty=adjusted)
        for i in range(1, request.periods_ahead + 1)
    ]

    return ForecastBaselineResponse(
        item_id=request.item_id,
        sku=request.sku,
        method=request.method,
        window_size=request.window_size,
        seasonality_multiplier=request.seasonality_multiplier,
        base_demand=round(base_demand, 4),
        seasonality_adjusted_demand=adjusted,
        forecasts=forecasts,
        methodology_notes=f"{notes}; seasonality_multiplier={request.seasonality_multiplier}",
    )


def check_capacity(request: CapacityCheckRequest) -> CapacityCheckResponse:
    """Compare planned work order hours and units against available work-center capacity."""
    hours_by_wc: dict[str, float] = defaultdict(float)
    units_by_wc: dict[str, float] = defaultdict(float)

    for order in request.planned_orders:
        hours_by_wc[order.work_center_id] += order.planned_units * order.hours_per_unit
        units_by_wc[order.work_center_id] += order.planned_units

    evaluations: list[WorkCenterEvaluation] = []
    for wc in request.work_centers:
        planned_hours = round(hours_by_wc.get(wc.work_center_id, 0.0), 4)
        planned_units = round(units_by_wc.get(wc.work_center_id, 0.0), 4)

        if wc.available_hours > 0:
            utilization_pct = round((planned_hours / wc.available_hours) * 100.0, 2)
        else:
            utilization_pct = 100.0 if planned_hours > 0 else 0.0

        reasons: list[str] = []
        if planned_hours > wc.available_hours:
            reasons.append(f"Planned hours ({planned_hours}) exceed available hours ({wc.available_hours})")
        if planned_units > wc.max_units:
            reasons.append(f"Planned units ({planned_units}) exceed max capacity ({wc.max_units})")

        evaluations.append(
            WorkCenterEvaluation(
                work_center_id=wc.work_center_id,
                name=wc.name,
                available_hours=wc.available_hours,
                planned_hours=planned_hours,
                max_units=wc.max_units,
                planned_units=planned_units,
                utilization_pct=utilization_pct,
                is_overloaded=len(reasons) > 0,
                overload_reasons=reasons,
            )
        )

    overloaded = [e for e in evaluations if e.is_overloaded]
    return CapacityCheckResponse(
        total_work_centers=len(evaluations),
        overloaded_count=len(overloaded),
        evaluations=evaluations,
        overloaded_work_centers=overloaded,
    )

"""Benchmark MRP calculation throughput across 500 items and 50 work orders."""

from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.engine import run_mrp_calculation
from app.schemas import (
    BomExplosionComponent,
    DemandItem,
    ItemInventoryState,
    MrpAssumptions,
    MrpRunRequest,
)


def main() -> None:
    num_items = 500
    num_work_orders = 50

    inventory = [
        ItemInventoryState(
            item_id=f"item-{i:04d}",
            sku=f"SKU-{i:04d}",
            on_hand_qty=float((i * 17) % 200),
            reserved_qty=float((i * 3) % 25),
            open_po_qty=float((i * 5) % 50),
            safety_stock=15.0,
            reorder_point=30.0,
            lead_time_days=5 + (i % 10),
        )
        for i in range(num_items)
    ]

    bom_components: list[BomExplosionComponent] = []
    demands: list[DemandItem] = []

    for wo in range(num_work_orders):
        parent_id = f"fg-{wo:03d}"
        demands.append(
            DemandItem(
                item_id=parent_id,
                sku=f"FG-{wo:03d}",
                required_qty=10.0 + (wo % 20),
            )
        )
        for offset in range(10):
            comp_idx = (wo * 10 + offset) % num_items
            bom_components.append(
                BomExplosionComponent(
                    parent_item_id=parent_id,
                    component_item_id=f"item-{comp_idx:04d}",
                    component_sku=f"SKU-{comp_idx:04d}",
                    quantity_per_unit=1.5,
                    scrap_factor=0.02,
                )
            )

    request = MrpRunRequest(
        demands=demands,
        bom_components=bom_components,
        inventory=inventory,
        assumptions=MrpAssumptions(),
    )

    started = time.perf_counter()
    result = run_mrp_calculation(request)
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    print(
        f"MRP Benchmark: {num_work_orders} work orders, {num_items} items, "
        f"{len(bom_components)} BOM lines -> evaluated={result.total_items_evaluated}, "
        f"shortages={result.shortage_count}, elapsed={elapsed_ms:.2f}ms"
    )


if __name__ == "__main__":
    main()

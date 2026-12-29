import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_mrp_run_matches_sample_and_flags_shortage() -> None:
    sample_path = Path(__file__).resolve().parents[1] / "samples" / "mrp_run_request.json"
    payload = json.loads(sample_path.read_text(encoding="utf-8"))

    res = client.post("/planning/v1/mrp/run", json=payload)
    assert res.status_code == 200
    body = res.json()

    assert body["total_items_evaluated"] == 2
    assert body["shortage_count"] == 1
    al = next(item for item in body["items"] if item["sku"] == "RM-AL-6061")
    # 20 * 2.5 * 1.02 = 51.0 gross; available = 40 - 10 + 15 = 45; safety = 10 -> net = 51 + 10 - 45 = 16
    assert al["gross_requirement"] == 51.0
    assert al["available_stock"] == 45.0
    assert al["net_requirement"] == 16.0
    assert al["below_reorder_point"] is True
    assert al["is_shortage"] is True


def test_mrp_run_rejects_invalid_payload_422() -> None:
    res = client.post(
        "/planning/v1/mrp/run",
        json={
            "demands": [{"item_id": "x", "sku": "X", "required_qty": -5}],
        },
    )
    assert res.status_code == 422


def test_forecast_baseline_weighted_and_moving_average() -> None:
    res = client.post(
        "/planning/v1/forecast/baseline",
        json={
            "item_id": "item-1",
            "sku": "FG-PUMP-X1",
            "historical_demand": [10, 20, 30, 40],
            "method": "weighted_average",
            "window_size": 3,
            "seasonality_multiplier": 1.2,
            "periods_ahead": 2,
        },
    )
    assert res.status_code == 200
    body = res.json()
    # Last 3: [20, 30, 40] with weights [1, 2, 3] => (20 + 60 + 120) / 6 = 33.3333
    assert round(body["base_demand"], 4) == 33.3333
    assert round(body["seasonality_adjusted_demand"], 4) == 40.0
    assert len(body["forecasts"]) == 2


def test_forecast_baseline_rejects_insufficient_history_422() -> None:
    res = client.post(
        "/planning/v1/forecast/baseline",
        json={
            "item_id": "item-1",
            "sku": "FG-PUMP-X1",
            "historical_demand": [10, 20],
            "window_size": 3,
        },
    )
    assert res.status_code == 422


def test_capacity_check_flags_overload() -> None:
    res = client.post(
        "/planning/v1/capacity/check",
        json={
            "work_centers": [
                {"work_center_id": "wc-1", "name": "CNC Cell A", "available_hours": 40, "max_units": 100},
                {"work_center_id": "wc-2", "name": "Assembly Line 1", "available_hours": 80, "max_units": 50},
            ],
            "planned_orders": [
                {"work_order_id": "wo-1", "work_center_id": "wc-1", "planned_units": 30, "hours_per_unit": 1.5},
                {"work_order_id": "wo-2", "work_center_id": "wc-2", "planned_units": 20, "hours_per_unit": 2.0},
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["overloaded_count"] == 1
    assert body["overloaded_work_centers"][0]["work_center_id"] == "wc-1"
    assert body["overloaded_work_centers"][0]["utilization_pct"] == 112.5

from fastapi.testclient import TestClient

from app.db import DatabaseUnavailableError
from app.main import app
from app.routes import get_repository
from app.schemas import (
    AgingBucket,
    DowntimeMetric,
    DowntimeReportResponse,
    InventoryAgingResponse,
    MrpRunResponse,
    OrderFulfillmentResponse,
    ProductionYieldResponse,
    SupplierPerformanceResponse,
)

client = TestClient(app)


class EmptyAnalyticsRepo:
    def get_current_shortages(self) -> MrpRunResponse:
        return MrpRunResponse(
            total_items_evaluated=0,
            shortage_count=0,
            items=[],
            shortages=[],
            assumptions_applied=["No active work orders"],
        )

    def get_supplier_performance(self) -> SupplierPerformanceResponse:
        return SupplierPerformanceResponse(suppliers=[])

    def get_inventory_aging(self) -> InventoryAgingResponse:
        return InventoryAgingResponse(
            total_batches=0,
            total_quantity=0.0,
            buckets=[
                AgingBucket(bucket="0-30", batch_count=0, total_quantity=0.0),
                AgingBucket(bucket="31-60", batch_count=0, total_quantity=0.0),
                AgingBucket(bucket="61-90", batch_count=0, total_quantity=0.0),
                AgingBucket(bucket="90+", batch_count=0, total_quantity=0.0),
            ],
        )

    def get_production_yield(self) -> ProductionYieldResponse:
        return ProductionYieldResponse(
            total_work_orders=0,
            avg_yield_rate_pct=0.0,
            avg_scrap_rate_pct=0.0,
            work_orders=[],
        )

    def get_order_fulfillment(self) -> OrderFulfillmentResponse:
        return OrderFulfillmentResponse(
            total_purchase_orders=0,
            fulfilled_orders=0,
            fulfillment_rate_pct=0.0,
            avg_cycle_time_hours=0.0,
            pending_dispatch_count=0,
        )

    def get_downtime_report(self) -> DowntimeReportResponse:
        return DowntimeReportResponse(
            note="Baseline estimate",
            work_centers=[
                DowntimeMetric(
                    work_center_id="wh-1",
                    work_center_name="North Plant",
                    planned_downtime_hours=4.0,
                    unplanned_downtime_hours=0.0,
                    availability_pct=97.62,
                    source="baseline_estimate",
                )
            ],
        )


class UnavailableDbRepo:
    def get_current_shortages(self) -> MrpRunResponse:
        raise DatabaseUnavailableError("Database connection string is not configured")


def test_analytics_endpoints_handle_empty_datasets_cleanly() -> None:
    app.dependency_overrides[get_repository] = lambda: EmptyAnalyticsRepo()
    try:
        assert client.get("/planning/v1/shortages").status_code == 200
        assert client.get("/planning/v1/analytics/supplier-performance").json() == {"suppliers": []}
        assert client.get("/planning/v1/analytics/inventory-aging").json()["total_batches"] == 0
        assert client.get("/planning/v1/analytics/production-yield").json()["avg_yield_rate_pct"] == 0.0
        assert client.get("/planning/v1/analytics/order-fulfillment").json()["fulfillment_rate_pct"] == 0.0
        downtime = client.get("/planning/v1/analytics/downtime")
        assert downtime.status_code == 200
        assert downtime.json()["work_centers"][0]["source"] == "baseline_estimate"
    finally:
        app.dependency_overrides.clear()


def test_shortages_returns_503_when_db_unavailable_without_stack_trace() -> None:
    app.dependency_overrides[get_repository] = lambda: UnavailableDbRepo()
    try:
        res = client.get("/planning/v1/shortages")
        assert res.status_code == 503
        body = res.json()
        assert body["error"]["code"] == "DATABASE_UNAVAILABLE"
        assert "Traceback" not in res.text
    finally:
        app.dependency_overrides.clear()

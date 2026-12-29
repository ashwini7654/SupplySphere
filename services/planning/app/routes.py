from fastapi import APIRouter, Depends

from app.engine import check_capacity, compute_baseline_forecast, run_mrp_calculation
from app.repository import PlanningRepository
from app.schemas import (
    CapacityCheckRequest,
    CapacityCheckResponse,
    DowntimeReportResponse,
    ForecastBaselineRequest,
    ForecastBaselineResponse,
    InventoryAgingResponse,
    MrpRunRequest,
    MrpRunResponse,
    OrderFulfillmentResponse,
    ProductionYieldResponse,
    SupplierPerformanceResponse,
)


def get_repository() -> PlanningRepository:
    return PlanningRepository()


router = APIRouter(prefix="/planning/v1", tags=["Planning & Analytics"])


@router.post("/mrp/run", response_model=MrpRunResponse)
async def mrp_run(payload: MrpRunRequest) -> MrpRunResponse:
    return run_mrp_calculation(payload)


@router.post("/forecast/baseline", response_model=ForecastBaselineResponse)
async def forecast_baseline(payload: ForecastBaselineRequest) -> ForecastBaselineResponse:
    return compute_baseline_forecast(payload)


@router.post("/capacity/check", response_model=CapacityCheckResponse)
async def capacity_check(payload: CapacityCheckRequest) -> CapacityCheckResponse:
    return check_capacity(payload)


@router.get("/shortages", response_model=MrpRunResponse)
async def current_shortages(
    repo: PlanningRepository = Depends(get_repository),
) -> MrpRunResponse:
    return repo.get_current_shortages()


@router.get("/analytics/supplier-performance", response_model=SupplierPerformanceResponse)
async def analytics_supplier_performance(
    repo: PlanningRepository = Depends(get_repository),
) -> SupplierPerformanceResponse:
    return repo.get_supplier_performance()


@router.get("/analytics/inventory-aging", response_model=InventoryAgingResponse)
async def analytics_inventory_aging(
    repo: PlanningRepository = Depends(get_repository),
) -> InventoryAgingResponse:
    return repo.get_inventory_aging()


@router.get("/analytics/production-yield", response_model=ProductionYieldResponse)
async def analytics_production_yield(
    repo: PlanningRepository = Depends(get_repository),
) -> ProductionYieldResponse:
    return repo.get_production_yield()


@router.get("/analytics/order-fulfillment", response_model=OrderFulfillmentResponse)
async def analytics_order_fulfillment(
    repo: PlanningRepository = Depends(get_repository),
) -> OrderFulfillmentResponse:
    return repo.get_order_fulfillment()


@router.get("/analytics/downtime", response_model=DowntimeReportResponse)
async def analytics_downtime(
    repo: PlanningRepository = Depends(get_repository),
) -> DowntimeReportResponse:
    return repo.get_downtime_report()

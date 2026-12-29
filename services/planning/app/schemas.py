from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class HealthResponse(BaseModel):
    status: Literal["healthy", "degraded", "unhealthy"]
    service: str
    version: str
    timestamp: datetime
    uptime_seconds: float


class DependencyCheck(BaseModel):
    name: str
    status: Literal["up", "down"]
    details: str | None = None


class ReadinessResponse(BaseModel):
    ready: bool
    service: str
    timestamp: datetime
    checks: list[DependencyCheck]


# --- MRP Models ---


class DemandItem(BaseModel):
    item_id: str = Field(min_length=1)
    sku: str = Field(min_length=1)
    required_qty: float = Field(gt=0)
    due_date: str | None = None


class BomExplosionComponent(BaseModel):
    parent_item_id: str = Field(min_length=1)
    component_item_id: str = Field(min_length=1)
    component_sku: str = Field(min_length=1)
    quantity_per_unit: float = Field(gt=0)
    scrap_factor: float = Field(default=0.0, ge=0.0, lt=1.0)


class ItemInventoryState(BaseModel):
    item_id: str = Field(min_length=1)
    sku: str = Field(min_length=1)
    on_hand_qty: float = Field(ge=0.0)
    reserved_qty: float = Field(default=0.0, ge=0.0)
    open_po_qty: float = Field(default=0.0, ge=0.0)
    safety_stock: float = Field(default=0.0, ge=0.0)
    reorder_point: float = Field(default=0.0, ge=0.0)
    lead_time_days: int = Field(default=7, ge=0)


class MrpAssumptions(BaseModel):
    include_open_po: bool = True
    include_safety_stock: bool = True
    default_lead_time_days: int = Field(default=7, ge=0)
    planning_horizon_days: int = Field(default=30, ge=1)


class MrpRunRequest(BaseModel):
    demands: list[DemandItem] = Field(min_length=1)
    bom_components: list[BomExplosionComponent] = Field(default_factory=list)
    inventory: list[ItemInventoryState] = Field(default_factory=list)
    assumptions: MrpAssumptions = Field(default_factory=MrpAssumptions)


class MrpItemResult(BaseModel):
    item_id: str
    sku: str
    gross_requirement: float
    on_hand_qty: float
    reserved_qty: float
    open_po_qty: float
    safety_stock: float
    reorder_point: float
    available_stock: float
    net_requirement: float
    projected_ending_stock: float
    below_reorder_point: bool
    is_shortage: bool
    lead_time_days: int
    explanation: str


class MrpRunResponse(BaseModel):
    total_items_evaluated: int
    shortage_count: int
    items: list[MrpItemResult]
    shortages: list[MrpItemResult]
    assumptions_applied: list[str]


# --- Forecast Baseline Models ---


class ForecastBaselineRequest(BaseModel):
    item_id: str = Field(min_length=1)
    sku: str = Field(min_length=1)
    historical_demand: list[float] = Field(min_length=3)
    method: Literal["moving_average", "weighted_average"] = "weighted_average"
    window_size: int = Field(default=3, ge=2, le=24)
    seasonality_multiplier: float = Field(default=1.0, gt=0.0, le=5.0)
    periods_ahead: int = Field(default=3, ge=1, le=12)

    @model_validator(mode="after")
    def validate_history_length(self) -> "ForecastBaselineRequest":
        if any(v < 0 for v in self.historical_demand):
            raise ValueError("historical_demand values must be non-negative")
        if len(self.historical_demand) < self.window_size:
            raise ValueError(
                f"historical_demand length ({len(self.historical_demand)}) must be >= window_size ({self.window_size})"
            )
        return self


class ForecastPeriod(BaseModel):
    period_index: int
    forecast_qty: float


class ForecastBaselineResponse(BaseModel):
    item_id: str
    sku: str
    method: str
    window_size: int
    seasonality_multiplier: float
    base_demand: float
    seasonality_adjusted_demand: float
    forecasts: list[ForecastPeriod]
    methodology_notes: str


# --- Capacity Check Models ---


class WorkCenterCapacity(BaseModel):
    work_center_id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    available_hours: float = Field(ge=0.0)
    max_units: float = Field(ge=0.0)


class PlannedWorkOrderLoad(BaseModel):
    work_order_id: str = Field(min_length=1)
    work_center_id: str = Field(min_length=1)
    planned_units: float = Field(gt=0.0)
    hours_per_unit: float = Field(gt=0.0)


class CapacityCheckRequest(BaseModel):
    work_centers: list[WorkCenterCapacity] = Field(min_length=1)
    planned_orders: list[PlannedWorkOrderLoad] = Field(default_factory=list)


class WorkCenterEvaluation(BaseModel):
    work_center_id: str
    name: str
    available_hours: float
    planned_hours: float
    max_units: float
    planned_units: float
    utilization_pct: float
    is_overloaded: bool
    overload_reasons: list[str]


class CapacityCheckResponse(BaseModel):
    total_work_centers: int
    overloaded_count: int
    evaluations: list[WorkCenterEvaluation]
    overloaded_work_centers: list[WorkCenterEvaluation]


# --- Operations Analytics Models ---


class SupplierPerformanceMetric(BaseModel):
    supplier_id: str
    supplier_code: str
    supplier_name: str
    total_orders: int
    on_time_delivery_rate_pct: float
    avg_lead_time_variance_days: float
    defect_rejection_rate_pct: float


class SupplierPerformanceResponse(BaseModel):
    suppliers: list[SupplierPerformanceMetric]


class AgingBucket(BaseModel):
    bucket: Literal["0-30", "31-60", "61-90", "90+"]
    batch_count: int
    total_quantity: float


class InventoryAgingResponse(BaseModel):
    total_batches: int
    total_quantity: float
    buckets: list[AgingBucket]


class ProductionYieldMetric(BaseModel):
    work_order_id: str
    wo_number: str
    item_sku: str
    planned_qty: float
    produced_qty: float
    yield_rate_pct: float
    scrap_rate_pct: float


class ProductionYieldResponse(BaseModel):
    total_work_orders: int
    avg_yield_rate_pct: float
    avg_scrap_rate_pct: float
    work_orders: list[ProductionYieldMetric]


class OrderFulfillmentResponse(BaseModel):
    total_purchase_orders: int
    fulfilled_orders: int
    fulfillment_rate_pct: float
    avg_cycle_time_hours: float
    pending_dispatch_count: int


class DowntimeMetric(BaseModel):
    work_center_id: str
    work_center_name: str
    planned_downtime_hours: float
    unplanned_downtime_hours: float
    availability_pct: float
    source: Literal["derived", "baseline_estimate"]


class DowntimeReportResponse(BaseModel):
    note: str
    work_centers: list[DowntimeMetric]

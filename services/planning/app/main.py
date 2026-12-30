from contextlib import asynccontextmanager
from datetime import datetime, timezone
import time

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse, PlainTextResponse

from app.config import settings
from app.db import DatabaseUnavailableError
from app.routes import router as planning_router
from app.schemas import DependencyCheck, HealthResponse, ReadinessResponse

_started_at = time.monotonic()
_is_shutting_down = False
_metrics = {"requests_total": 0, "errors_total": 0, "total_duration_ms": 0.0}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _is_shutting_down
    _is_shutting_down = False
    yield
    _is_shutting_down = True


app = FastAPI(
    title="SupplySphere Production Planning & Analytics Service",
    version=settings.service_version,
    lifespan=lifespan,
)


@app.exception_handler(DatabaseUnavailableError)
async def db_unavailable_handler(
    _request: Request, exc: DatabaseUnavailableError
) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "error": {
                "code": "DATABASE_UNAVAILABLE",
                "message": str(exc),
            }
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, _exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected error occurred in the planning service",
            }
        },
    )


app.include_router(planning_router)


@app.middleware("http")
async def record_metrics_middleware(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    _metrics["requests_total"] += 1
    _metrics["total_duration_ms"] += elapsed_ms
    if response.status_code >= 400:
        _metrics["errors_total"] += 1
    return response


@app.get("/metrics", response_class=PlainTextResponse, tags=["Observability"])
async def metrics() -> PlainTextResponse:
    total = int(_metrics["requests_total"])
    avg_ms = round(_metrics["total_duration_ms"] / total, 2) if total > 0 else 0.0
    db_configured = 1 if settings.database_url else 0
    lines = [
        "# HELP supplysphere_planning_http_requests_total Total HTTP requests handled",
        "# TYPE supplysphere_planning_http_requests_total counter",
        f"supplysphere_planning_http_requests_total {total}",
        "# HELP supplysphere_planning_http_errors_total Total HTTP 4xx/5xx responses",
        "# TYPE supplysphere_planning_http_errors_total counter",
        f"supplysphere_planning_http_errors_total {int(_metrics['errors_total'])}",
        "# HELP supplysphere_planning_http_avg_duration_ms Average latency in ms",
        "# TYPE supplysphere_planning_http_avg_duration_ms gauge",
        f"supplysphere_planning_http_avg_duration_ms {avg_ms}",
        "# HELP supplysphere_planning_db_configured Whether DATABASE_URL is configured",
        "# TYPE supplysphere_planning_db_configured gauge",
        f"supplysphere_planning_db_configured {db_configured}",
        "",
    ]
    return PlainTextResponse(
        content="\n".join(lines),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


@app.get("/health", response_model=HealthResponse, tags=["Health"])
async def health_check() -> HealthResponse:
    return HealthResponse(
        status="healthy",
        service=settings.service_name,
        version=settings.service_version,
        timestamp=datetime.now(timezone.utc),
        uptime_seconds=round(time.monotonic() - _started_at, 2),
    )


@app.get("/ready", response_model=ReadinessResponse, tags=["Health"])
async def readiness_check() -> JSONResponse | ReadinessResponse:
    if _is_shutting_down:
        payload = ReadinessResponse(
            ready=False,
            service=settings.service_name,
            timestamp=datetime.now(timezone.utc),
            checks=[DependencyCheck(name="lifecycle", status="down", details="shutting_down")],
        )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=payload.model_dump(mode="json"),
        )

    checks = [
        DependencyCheck(name="runtime", status="up"),
        DependencyCheck(
            name="configuration",
            status="up",
            details=f"environment={settings.environment}",
        ),
    ]
    return ReadinessResponse(
        ready=True,
        service=settings.service_name,
        timestamp=datetime.now(timezone.utc),
        checks=checks,
    )

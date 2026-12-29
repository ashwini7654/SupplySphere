from contextlib import asynccontextmanager
from datetime import datetime, timezone
import time

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse

from app.config import settings
from app.db import DatabaseUnavailableError
from app.routes import router as planning_router
from app.schemas import DependencyCheck, HealthResponse, ReadinessResponse

_started_at = time.monotonic()
_is_shutting_down = False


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

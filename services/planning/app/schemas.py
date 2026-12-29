from datetime import datetime
from typing import Literal

from pydantic import BaseModel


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

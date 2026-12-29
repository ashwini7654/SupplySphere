import os
from pydantic import BaseModel


class Settings(BaseModel):
    service_name: str = "supplysphere-planning"
    service_version: str = "0.1.0"
    environment: str = os.getenv("PLANNING_ENVIRONMENT", os.getenv("NODE_ENV", "development"))
    port: int = int(os.getenv("PLANNING_PORT", "8000"))
    database_url: str = os.getenv("PLANNING_DATABASE_URL", os.getenv("DATABASE_URL", ""))
    redis_url: str = os.getenv("PLANNING_REDIS_URL", os.getenv("REDIS_URL", ""))


settings = Settings()

from collections.abc import Iterator
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

from app.config import settings


class DatabaseUnavailableError(Exception):
    """Raised when PostgreSQL is not configured or cannot be reached."""


@contextmanager
def get_readonly_connection() -> Iterator[psycopg.Connection]:
    if not settings.database_url:
        raise DatabaseUnavailableError("Database connection string is not configured")

    try:
        conn = psycopg.connect(
            settings.database_url,
            row_factory=dict_row,
            connect_timeout=5,
            options="-c default_transaction_read_only=on",
        )
    except psycopg.Error as exc:
        raise DatabaseUnavailableError("Unable to connect to PostgreSQL") from exc

    try:
        yield conn
    finally:
        conn.close()

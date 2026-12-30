#!/usr/bin/env bash
set -euo pipefail

CONTAINER_NAME="${POSTGRES_CONTAINER:-supplysphere-postgres-prod}"
DB_NAME="${POSTGRES_DB:-supplysphere}"
DB_USER="${POSTGRES_USER:-supplysphere}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/supplysphere_${DB_NAME}_${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"

echo "Creating compressed PostgreSQL backup from ${CONTAINER_NAME} (${DB_NAME})..."
docker exec "${CONTAINER_NAME}" pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc > "${OUT_FILE}"

echo "Verifying archive integrity..."
pg_restore --list "${OUT_FILE}" >/dev/null 2>&1 || docker exec -i "${CONTAINER_NAME}" pg_restore --list < "${OUT_FILE}" >/dev/null

echo "Backup completed: ${OUT_FILE}"

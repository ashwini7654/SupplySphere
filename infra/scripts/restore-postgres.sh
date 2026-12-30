#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-backup.dump>"
  exit 1
fi

BACKUP_FILE="$1"
CONTAINER_NAME="${POSTGRES_CONTAINER:-supplysphere-postgres-prod}"
DB_NAME="${POSTGRES_DB:-supplysphere}"
DB_USER="${POSTGRES_USER:-supplysphere}"

if [ ! -f "${BACKUP_FILE}" ]; then
  echo "Backup file not found: ${BACKUP_FILE}"
  exit 1
fi

echo "Restoring ${BACKUP_FILE} into ${CONTAINER_NAME} (${DB_NAME})..."
docker exec -i "${CONTAINER_NAME}" pg_restore -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists --no-owner < "${BACKUP_FILE}"

echo "Restore completed successfully."

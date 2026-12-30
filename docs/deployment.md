# SupplySphere Production Deployment Guide

## 1. Architecture & Network Isolation

- **Public Ingress**: Only `nginx` exposes ports `80` (HTTP redirect to HTTPS) and `443` (TLS 1.2/1.3).
- **Private Services**: `web`, `api`, `planning`, `worker`, `postgres`, and `redis` communicate exclusively over the `supplysphere_private` Docker bridge network.
- **Database Access**: PostgreSQL 16 and Redis 7 have no host port bindings in `infra/docker-compose.prod.yml`. Administrative access is performed via `docker exec` or an SSH/VPN bastion.

## 2. DNS & TLS/HTTPS Setup

1. Point your domain (`A`/`AAAA` record) to the host running `nginx`.
2. Provision TLS certificates (e.g. Let's Encrypt `certbot`) and place `fullchain.pem` and `privkey.pem` inside `${TLS_CERTS_DIR:-./certs}`.
3. Configure `CORS_ORIGIN` in `.env` to match `https://<your-domain>`.
4. Start the production stack:
   ```bash
   docker compose -f infra/docker-compose.prod.yml --env-file .env up --build -d
   ```

## 3. Migration Order

Run numbered migrations inside `services/api` **before** rolling out new application containers:

1. `001_schemas_and_auth.sql` — Schemas, RBAC, audit logs, idempotency keys
2. `002_master_data_and_procurement.sql` — Warehouses, items, suppliers, POs, goods receipts
3. `003_inventory_ledger.sql` — Batches, append-only ledger, stock reservations
4. `004_production_and_quality.sql` — BOMs, work orders, QC inspections, dispatches
5. `005_phase3_workflow_statuses.sql` — Workflow status constraints
6. `006_integrations_and_jobs.sql` — Integration jobs, webhook deliveries/events, carrier labels

Execute via:
```bash
docker compose -f infra/docker-compose.prod.yml exec api npm run migrate
```

## 4. Observability & Health Checks

- **Liveness**: `GET /api/health`, `GET /planning/health`, `GET /api/health` (Next.js)
- **Readiness**: `GET /api/ready`, `GET /planning/ready`
- **Prometheus Metrics**:
  - `GET /api/metrics` (request totals, error counts, average latency, DB connectivity, integration job counts by status)
  - `GET /planning/metrics` (request totals, error counts, average latency, DB configuration status)

## 5. Backup & Restore

- **Create compressed backup**:
  ```bash
  ./infra/scripts/backup-postgres.sh
  ```
- **Restore from backup**:
  ```bash
  ./infra/scripts/restore-postgres.sh ./backups/supplysphere_supplysphere_<timestamp>.dump
  ```

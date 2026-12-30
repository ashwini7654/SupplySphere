# SupplySphere

SupplySphere is a full-stack procurement, warehouse management, production planning, and quality management platform.

## Architecture Overview

- **`apps/web`** — Next.js App Router (TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod) operations UI and executive dashboard
- **`services/api`** — Express.js + TypeScript core domain API owning `auth`, `procurement`, `warehouse`, `quality`, and `integrations` schemas
- **`services/planning`** — Python 3 + FastAPI + Pydantic MRP calculation, demand forecasting, capacity checking, and read-only PostgreSQL analytics service
- **`services/worker`** — Node.js + BullMQ background worker processing `csv-import`, `webhook-delivery`, and `mrp-recalc` queues with exponential backoff retries
- **`packages/shared`** — Shared TypeScript types and OpenAPI 3.1 contract (`openapi/supplysphere-v1.yaml`)
- **`infra/`** — Local & production Docker Compose stacks, Nginx HTTP/TLS reverse proxy, PostgreSQL init scripts, and backup/restore scripts
- **`docs/`** — Architecture, ER diagram, data flow, deployment guide, incident runbooks, and Postman collection

## Feature Matrix

| Capability | Implementation Mode | Details |
| --- | --- | --- |
| Identity, RBAC & Scoping | Live (PostgreSQL + JWT + bcrypt) | 6 roles, `user_scopes`, `approval_limits`, refresh token rotation, immutable `audit_logs` |
| Procurement & Goods Receipts | Live (PostgreSQL) | PO lifecycle, approval limits, idempotent receiving, batch creation |
| Inventory Ledger & Traceability | Live (PostgreSQL) | Append-only `inventory_ledger`, `SELECT ... FOR UPDATE` reservations, barcode/QR scan, CSV import/export |
| Production & Quality Gate | Live (PostgreSQL) | Multi-level BOM explosion, transactional work orders, quarantine hold, QC release/reject, dispatch gate |
| MRP, Forecasting & Analytics | Live (FastAPI + Read-Only PG) | MRP net requirements, moving/weighted forecasts, capacity checks, supplier/aging/yield/fulfillment analytics |
| Supplier Webhooks & Carrier Labels | Sandbox / Mocked | HMAC-SHA256 signed webhooks with deduplication; mock carrier tracking & label payloads |
| Machine Downtime Telemetry | Derived / Baseline Estimate | Derived from active work-center schedules and weekly maintenance baselines |

## Prerequisites

- **Docker** & **Docker Compose** (v2+)
- **Node.js** 22+ and **npm** 10+
- **Python** 3.12+ and **pip**

## Quickstart

1. Copy `.env.example` to `.env` and update placeholder secrets:
   ```bash
   cp .env.example .env
   ```
2. Validate and start the local stack:
   ```bash
   docker compose -f infra/docker-compose.yml config
   docker compose -f infra/docker-compose.yml --env-file .env up --build -d
   ```
3. Run database migrations and seed data:
   ```bash
   cd services/api && npm run migrate && npm run seed
   ```

## Service Ports & Routing

PostgreSQL and Redis are internal to the Docker network and are not exposed on host ports.

| Service | Internal Port | Public Route (via Nginx `:80`) | Observability |
| --- | --- | --- | --- |
| `nginx` | `80` / `443` | `http://localhost` | TLS termination in `nginx.prod.conf` |
| `web` | `3000` | `/` | `/api/health` |
| `api` | `4000` | `/api/*` | `/health`, `/ready`, `/metrics` |
| `planning` | `8000` | `/planning/*` | `/health`, `/ready`, `/metrics` |
| `worker` | — | Internal only | BullMQ + `integrations.integration_jobs` |
| `postgres` | `5432` | Internal only | `pg_isready` |
| `redis` | `6379` | Internal only | `redis-cli ping` |

## Test & Verification Commands

```bash
# Docker Compose validation
docker compose -f infra/docker-compose.yml config

# Node builds & frontend checks
cd packages/shared && npm run build
cd services/worker && npm run build
cd apps/web && npm run typecheck && npm test && npm run build

# API build & integration tests (requires PostgreSQL DATABASE_URL)
cd services/api && npm run build && npm run migrate && npm run seed && npm test

# Python planning & analytics tests
cd services/planning && python -m pytest -v
```

## Documentation

- [Architecture](docs/architecture.md)
- [ER Diagram](docs/er-diagram.md)
- [Data Flow](docs/data-flow.md)
- [Production Deployment Guide](docs/deployment.md)
- [Incident Response Runbooks](docs/incident-runbooks.md)

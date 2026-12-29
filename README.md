# SupplySphere

SupplySphere is a full-stack procurement, warehouse management, production planning, and quality management platform.

## Prerequisites

- **Docker** & **Docker Compose** (v2+)
- **Node.js** 22+ and **npm** 10+ (for local TypeScript development)
- **Python** 3.12+ and **pip** (for local `services/planning` development)

## Repository Structure

```text
.
├── apps/
│   └── web/            # Next.js App Router frontend (TypeScript, Tailwind CSS)
├── services/
│   ├── api/            # Express.js core domain API (TypeScript)
│   ├── planning/       # FastAPI + Pydantic production planning service (Python 3)
│   └── worker/         # BullMQ background job worker (Node.js)
├── packages/
│   └── shared/         # Shared TypeScript types and OpenAPI contracts
├── infra/
│   ├── docker-compose.yml
│   ├── nginx/          # Reverse proxy configuration
│   └── postgres/       # Database initialization scripts
└── docs/               # Architecture, ER diagrams, and data-flow documentation
```

## Local Setup

1. Copy the environment template:
   ```bash
   cp .env.example .env
   ```
2. Update placeholder passwords in `.env` for your local environment.

## Docker Compose Stack

Validate the Compose configuration:

```bash
docker compose -f infra/docker-compose.yml config
```

Build and start all services:

```bash
docker compose -f infra/docker-compose.yml --env-file .env up --build -d
```

Stop the stack:

```bash
docker compose -f infra/docker-compose.yml down
```

To remove persistent volumes as well:

```bash
docker compose -f infra/docker-compose.yml down -v
```

## Service Ports & Routing

PostgreSQL and Redis remain internal to the `supplysphere_internal` Docker network and are not exposed on host ports.

| Service | Internal Port | Public Route (via Nginx `:80`) | Health / Readiness Endpoints |
| --- | --- | --- | --- |
| `nginx` | `80` | `http://localhost` | Proxies all public traffic |
| `web` | `3000` | `/` | `/api/health` |
| `api` | `4000` | `/api/*` | `/health`, `/ready` |
| `planning` | `8000` | `/planning/*` | `/health`, `/ready` |
| `worker` | — | Internal only | Connected to Redis |
| `postgres` | `5432` | Internal only | `pg_isready` |
| `redis` | `6379` | Internal only | `redis-cli ping` |

## Service Ownership Boundaries

- **`apps/web`**: Operations UI, navigation, and client workflows; delegates all business logic to `api` and `planning`.
- **`services/api`**: Owns `procurement`, `warehouse`, and `quality` schemas; enforces authentication, validation, and request tracing (`x-request-id`).
- **`services/planning`**: Owns the `planning` schema; executes MRP calculations, BOM explosions, and capacity scheduling.
- **`services/worker`**: Processes asynchronous background jobs from Redis/BullMQ queues (`procurement-sync`, `inventory-reconcile`, `mrp-planning`, `quality-notifications`).
- **`packages/shared`**: Single source of truth for cross-service TypeScript types and OpenAPI contracts.

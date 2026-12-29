# SupplySphere Architecture

SupplySphere is a modular monorepo platform unifying procurement, warehouse management, production planning, and quality management.

## Service Boundaries & Data Ownership

| Service / App | Runtime | Primary Responsibilities | Data Ownership |
| --- | --- | --- | --- |
| `apps/web` | Next.js (App Router, TypeScript) | Operations UI, dashboards, SSR/client workflows | Stateless UI (no direct DB ownership) |
| `services/api` | Node.js + Express (TypeScript) | Core domain REST APIs: Procurement, Warehouse, Quality, Auth, RBAC | Owns `procurement`, `warehouse`, and `quality` PostgreSQL schemas |
| `services/planning` | Python 3 + FastAPI + Pydantic | MRP engine, BOM explosion, capacity & production scheduling | Owns `planning` PostgreSQL schema |
| `services/worker` | Node.js + BullMQ | Asynchronous job processing, notifications, inventory reconciliation, MRP triggers | Ephemeral job state in Redis |
| `packages/shared` | TypeScript + OpenAPI | Shared contracts, domain event types, API DTOs | Versioned contract artifacts |
| `infra/nginx` | Nginx | Unified HTTP ingress, path-based routing (`/`, `/api/`, `/planning/`) | Stateless reverse proxy |

## Cross-Service Communication

1. **Synchronous HTTP**: External traffic enters through `nginx`, which routes UI requests to `web`, transactional domain requests to `api`, and optimization/MRP requests to `planning`.
2. **Asynchronous Jobs**: `services/api` and `services/planning` enqueue background work into Redis-backed BullMQ queues consumed by `services/worker`.
3. **Schema Isolation**: All services share a single PostgreSQL 16 instance in local/containerized environments, with strict logical isolation via domain schemas (`procurement`, `warehouse`, `planning`, `quality`). Services must only read/write their own schema and communicate cross-domain changes via APIs or domain events.

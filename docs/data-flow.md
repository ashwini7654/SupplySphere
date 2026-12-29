# SupplySphere Data Flow

This diagram illustrates request routing, synchronous service calls, and asynchronous background job execution across SupplySphere.

```mermaid
flowchart LR
    User["Operations User / Browser"] -->|"HTTP :80"| Nginx["Nginx Reverse Proxy"]

    Nginx -->|"/"| Web["apps/web (Next.js)"]
    Nginx -->|"/api/*"| Api["services/api (Express)"]
    Nginx -->|"/planning/*"| Planning["services/planning (FastAPI)"]

    Web -->|"REST /api/*"| Nginx
    Api -->|"SQL (procurement, warehouse, quality)"| Postgres[("PostgreSQL 16")]
    Planning -->|"SQL (planning)"| Postgres

    Api -->|"Enqueue Jobs"| Redis[("Redis 7 / BullMQ")]
    Planning -->|"Enqueue MRP Jobs"| Redis
    Redis -->|"Consume Jobs"| Worker["services/worker (BullMQ)"]
    Worker -->|"Callbacks / Updates"| Api
```

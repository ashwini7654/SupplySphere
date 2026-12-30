# SupplySphere Incident Response Runbooks

## Incident 1: Stock Ledger Mismatch

- **Symptoms**: Reported on-hand quantity differs from physical cycle count or `inventory/balances` appears inconsistent.
- **Root-Cause Investigation**:
  1. Inspect `warehouse.inventory_ledger` for the affected `(item_id, warehouse_id)` ordered by `created_at ASC`.
  2. Verify active reservations in `warehouse.stock_reservations` (`status = 'active'`).
  3. Cross-check `auth.audit_logs` for `warehouse.stock.adjust` entries.
- **SQL/API Mitigation**:
  - Never attempt `UPDATE` or `DELETE` on `warehouse.inventory_ledger` (blocked by trigger).
  - Record a compensating adjustment via `POST /api/v1/warehouse/adjustments` with `Idempotency-Key` and a cycle-count audit reason.
- **Prevention**: Enforce `requireIdempotency` on all ledger-mutating endpoints and schedule regular cycle counts.

## Incident 2: Failed Work Order Mid-Transaction

- **Symptoms**: `POST /work-orders/:id/reserve` or `/consume` returns `500` or `409` due to lock contention or downstream failure.
- **Root-Cause Investigation**:
  1. Check `services/api` structured logs by `requestId` (`x-request-id`).
  2. Verify work order status in `planning.work_orders` and active reservations in `warehouse.stock_reservations`.
- **SQL/API Mitigation**:
  - All state transitions execute inside `withTransaction` with `SELECT ... FOR UPDATE`; partial writes automatically roll back.
  - Retry the idempotent request with the same `Idempotency-Key` once the transient issue is resolved.
- **Prevention**: Deterministic lock ordering (`ORDER BY component_item_id ASC`) prevents deadlocks across concurrent work orders.

## Incident 3: Incorrect BOM Version Causing Bad Material Calculation

- **Symptoms**: MRP or work order reserves unexpected component quantities.
- **Root-Cause Investigation**:
  1. Query `planning.bom_versions` for the item's `bom_id` to inspect active vs. archived versions.
  2. Check `planning.work_orders.bom_version_id` to confirm which version the work order is pinned to.
- **SQL/API Mitigation**:
  - Activate the corrected BOM version via `POST /api/v1/boms/:id/versions/:versionId/activate`.
  - For unstarted `planned` work orders, cancel and recreate against the newly activated `bomVersionId`.
- **Prevention**: Work orders pin `bom_version_id` at creation time; BOM version changes never mutate existing in-flight work orders.

## Incident 4: Supplier Delay Impacting MRP Shortages

- **Symptoms**: Supplier sends `po.eta_updated` webhook or misses `expected_at`, triggering material shortages.
- **Root-Cause Investigation**:
  1. Run `GET /planning/v1/shortages` and `GET /planning/v1/analytics/supplier-performance`.
  2. Inspect `integrations.webhook_events` for the supplier's ETA update.
- **SQL/API Mitigation**:
  - Issue an expedited PO to an alternate supplier via `POST /api/v1/purchase-orders` or re-prioritize `planned` work orders.
- **Prevention**: Maintain safety stock buffers and dual-sourced suppliers in `procurement.suppliers`.

## Incident 5: Duplicate Goods Receipt Event

- **Symptoms**: Warehouse client or integration retries `POST /api/v1/goods-receipts` after a network timeout.
- **Root-Cause Investigation**:
  1. Query `auth.idempotency_keys` by `idempotency_key`.
  2. Verify `warehouse.inventory_ledger` has only one `receipt` entry for `reference_id = goods_receipt.id`.
- **SQL/API Mitigation**:
  - Replaying with the same `Idempotency-Key` returns the cached `201` response (`x-idempotent-replay: true`) without duplicating ledger rows.
  - If a duplicate was submitted with a *different* key, post a compensating negative `adjustment` via `POST /api/v1/warehouse/adjustments`.
- **Prevention**: Require `Idempotency-Key` on all goods receipt, consume, output, adjustment, and dispatch mutations.

## Incident 6: Production Queue / BullMQ Worker Backlog

- **Symptoms**: `supplysphere_integration_jobs_total{status="failed"}` or `dead_letter` rises in `/metrics`.
- **Root-Cause Investigation**:
  1. Query `GET /api/v1/jobs?status=dead_letter` or `status=failed` to inspect `lastError`.
  2. Check Redis health (`redis-cli ping`) and worker logs.
- **SQL/API Mitigation**:
  - Resolve the downstream dependency (e.g. supplier webhook endpoint or planning service), then replay failed jobs via `POST /api/v1/jobs/:id/retry`.
- **Prevention**: Exponential backoff (`attempts: 5`), timeouts on outbound HTTP calls, and `/metrics` alerting on `dead_letter` counts.

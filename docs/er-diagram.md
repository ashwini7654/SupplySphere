# SupplySphere Entity-Relationship Diagram

The following Mermaid ER diagram models the SupplySphere PostgreSQL schema across the five domain schemas (`auth`, `procurement`, `warehouse`, `planning`, and `quality`).

```mermaid
erDiagram
    %% Identity, Access & Governance (auth)
    ROLES ||--o{ USERS : assigns
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : included_in
    USERS ||--o{ USER_SCOPES : scoped_to
    USERS ||--o{ APPROVAL_LIMITS : bounded_by
    ROLES ||--o{ APPROVAL_LIMITS : defaults_to
    USERS ||--o{ REFRESH_TOKENS : holds
    USERS ||--o{ AUDIT_LOGS : performs
    USERS ||--o{ IDEMPOTENCY_KEYS : submits

    %% Master Data & Procurement (warehouse / procurement)
    WAREHOUSES ||--o{ BINS : contains
    UNITS ||--o{ UNIT_CONVERSIONS : converts_from
    UNITS ||--o{ ITEMS : measures
    SUPPLIERS ||--o{ PURCHASE_ORDERS : fulfills
    WAREHOUSES ||--o{ PURCHASE_ORDERS : receives_at
    PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_LINES : contains
    ITEMS ||--o{ PURCHASE_ORDER_LINES : ordered_in
    PURCHASE_ORDERS ||--o{ GOODS_RECEIPTS : receives
    GOODS_RECEIPTS ||--|{ GOODS_RECEIPT_LINES : records
    BINS ||--o{ GOODS_RECEIPT_LINES : stores_into

    %% Inventory Ledger (warehouse)
    ITEMS ||--o{ BATCHES : tracked_as
    SUPPLIERS ||--o{ BATCHES : supplied_by
    ITEMS ||--o{ INVENTORY_LEDGER : records_movement
    WAREHOUSES ||--o{ INVENTORY_LEDGER : located_in
    BINS ||--o{ INVENTORY_LEDGER : binned_in
    BATCHES ||--o{ INVENTORY_LEDGER : lot_tracked
    ITEMS ||--o{ STOCK_RESERVATIONS : reserves
    WAREHOUSES ||--o{ STOCK_RESERVATIONS : held_in
    WORK_ORDERS ||--o{ STOCK_RESERVATIONS : allocated_for

    %% Production & Quality (planning / quality / warehouse)
    ITEMS ||--o{ BOMS : defines
    BOMS ||--|{ BOM_VERSIONS : versions
    BOM_VERSIONS ||--|{ BOM_LINES : requires
    ITEMS ||--o{ BOM_LINES : consumes_component
    BOM_VERSIONS ||--o{ WORK_ORDERS : schedules
    WAREHOUSES ||--o{ WORK_ORDERS : executes_at
    WORK_ORDERS ||--o{ MATERIAL_ISSUES : issues
    WORK_ORDERS ||--o{ PRODUCTION_OUTPUTS : produces
    BATCHES ||--o{ QUALITY_INSPECTIONS : inspected_via
    WAREHOUSES ||--o{ DISPATCHES : ships_from
    BATCHES ||--o{ DISPATCHES : ships_lot

    USERS {
        uuid id PK
        string email UK
        string password_hash
        string full_name
        uuid role_id FK
        boolean is_active
    }

    ROLES {
        uuid id PK
        string name UK
    }

    PERMISSIONS {
        uuid id PK
        string code UK
    }

    USER_SCOPES {
        uuid id PK
        uuid user_id FK
        string scope_type
        uuid scope_id
    }

    APPROVAL_LIMITS {
        uuid id PK
        uuid user_id FK
        uuid role_id FK
        string resource_type
        numeric max_amount
        string currency
    }

    REFRESH_TOKENS {
        uuid id PK
        uuid user_id FK
        string token_hash UK
        uuid family_id
        timestamp expires_at
        timestamp revoked_at
    }

    AUDIT_LOGS {
        uuid id PK
        uuid actor_id FK
        string actor_role
        string action
        string resource_type
        uuid resource_id
        jsonb before_state
        jsonb after_state
    }

    WAREHOUSES {
        uuid id PK
        string code UK
        string name
        string location
    }

    BINS {
        uuid id PK
        uuid warehouse_id FK
        string code
        string zone
    }

    ITEMS {
        uuid id PK
        string sku UK
        string name
        string item_type
        uuid base_unit_id FK
        numeric reorder_point
    }

    SUPPLIERS {
        uuid id PK
        string code UK
        string name
        string status
    }

    PURCHASE_ORDERS {
        uuid id PK
        string po_number UK
        uuid supplier_id FK
        uuid warehouse_id FK
        string status
        numeric total_amount
    }

    BATCHES {
        uuid id PK
        string batch_number UK
        uuid item_id FK
        string qc_status
    }

    INVENTORY_LEDGER {
        uuid id PK
        uuid item_id FK
        uuid warehouse_id FK
        uuid bin_id FK
        uuid batch_id FK
        string movement_type
        numeric delta_qty
    }

    WORK_ORDERS {
        uuid id PK
        string wo_number UK
        uuid item_id FK
        uuid bom_version_id FK
        string status
        numeric planned_qty
    }

    QUALITY_INSPECTIONS {
        uuid id PK
        string inspection_number UK
        string reference_type
        uuid reference_id
        uuid batch_id FK
        string status
    }

    INTEGRATION_JOBS {
        uuid id PK
        string queue_name
        string job_key UK
        string status
        int attempts
    }

    WEBHOOK_EVENTS {
        uuid id PK
        string event_id UK
        string source
        string event_type
    }
```

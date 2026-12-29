# SupplySphere Entity-Relationship Outline

The following Mermaid ER diagram outlines the core domain entities across the four SupplySphere PostgreSQL schemas (`procurement`, `warehouse`, `planning`, `quality`).

```mermaid
erDiagram
    SUPPLIER ||--o{ PURCHASE_ORDER : supplies
    PURCHASE_ORDER ||--|{ PURCHASE_ORDER_LINE : contains
    ITEM ||--o{ PURCHASE_ORDER_LINE : ordered_in

    WAREHOUSE ||--o{ BIN_LOCATION : has
    BIN_LOCATION ||--o{ INVENTORY_LOT : stores
    ITEM ||--o{ INVENTORY_LOT : tracked_as

    ITEM ||--o{ BILL_OF_MATERIALS : defines
    BILL_OF_MATERIALS ||--|{ BOM_COMPONENT : requires
    PRODUCTION_ORDER ||--|{ MATERIAL_ALLOCATION : consumes
    ITEM ||--o{ PRODUCTION_ORDER : produces

    INVENTORY_LOT ||--o{ QUALITY_INSPECTION : undergoes
    QUALITY_INSPECTION ||--o{ NON_CONFORMANCE_REPORT : triggers
    NON_CONFORMANCE_REPORT ||--o{ CAPA_ACTION : resolves

    SUPPLIER {
        uuid id PK
        string code UK
        string name
        string status
    }

    PURCHASE_ORDER {
        uuid id PK
        string po_number UK
        uuid supplier_id FK
        string status
        timestamp expected_at
    }

    ITEM {
        uuid id PK
        string sku UK
        string name
        string uom
    }

    WAREHOUSE {
        uuid id PK
        string code UK
        string name
    }

    BIN_LOCATION {
        uuid id PK
        uuid warehouse_id FK
        string code
    }

    INVENTORY_LOT {
        uuid id PK
        uuid item_id FK
        uuid bin_id FK
        string lot_number
        numeric quantity_on_hand
    }

    PRODUCTION_ORDER {
        uuid id PK
        string order_number UK
        uuid item_id FK
        numeric planned_qty
        string status
    }

    QUALITY_INSPECTION {
        uuid id PK
        uuid lot_id FK
        string result
        timestamp inspected_at
    }

    NON_CONFORMANCE_REPORT {
        uuid id PK
        uuid inspection_id FK
        string severity
        string status
    }
```

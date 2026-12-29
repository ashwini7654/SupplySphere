-- 002_master_data_and_procurement.sql
-- Master data (warehouses, bins, units, items, suppliers) and procurement lifecycle.

CREATE TABLE IF NOT EXISTS warehouse.warehouses (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code       VARCHAR(32) NOT NULL UNIQUE,
    name       VARCHAR(255) NOT NULL,
    location   VARCHAR(255) NOT NULL,
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warehouse.bins (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id UUID NOT NULL REFERENCES warehouse.warehouses(id) ON DELETE CASCADE,
    code         VARCHAR(64) NOT NULL,
    zone         VARCHAR(64) NOT NULL DEFAULT 'general',
    is_active    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (warehouse_id, code)
);

CREATE INDEX IF NOT EXISTS idx_bins_warehouse_id ON warehouse.bins(warehouse_id);

CREATE TABLE IF NOT EXISTS warehouse.units (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code       VARCHAR(16) NOT NULL UNIQUE,
    name       VARCHAR(64) NOT NULL,
    category   VARCHAR(32) NOT NULL CHECK (category IN ('mass', 'volume', 'count', 'length')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warehouse.unit_conversions (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_unit_id UUID NOT NULL REFERENCES warehouse.units(id) ON DELETE CASCADE,
    to_unit_id   UUID NOT NULL REFERENCES warehouse.units(id) ON DELETE CASCADE,
    factor       NUMERIC(18, 6) NOT NULL CHECK (factor > 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (from_unit_id, to_unit_id),
    CHECK (from_unit_id <> to_unit_id)
);

CREATE TABLE IF NOT EXISTS warehouse.items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sku           VARCHAR(64) NOT NULL UNIQUE,
    name          VARCHAR(255) NOT NULL,
    item_type     VARCHAR(32) NOT NULL CHECK (item_type IN ('raw_material', 'sub_assembly', 'finished_good')),
    base_unit_id  UUID NOT NULL REFERENCES warehouse.units(id),
    reorder_point NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
    is_active     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_items_item_type ON warehouse.items(item_type);

CREATE TABLE IF NOT EXISTS procurement.suppliers (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code          VARCHAR(32) NOT NULL UNIQUE,
    name          VARCHAR(255) NOT NULL,
    contact_email VARCHAR(255) NOT NULL,
    status        VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS procurement.purchase_orders (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    po_number    VARCHAR(64) NOT NULL UNIQUE,
    supplier_id  UUID NOT NULL REFERENCES procurement.suppliers(id),
    warehouse_id UUID NOT NULL REFERENCES warehouse.warehouses(id),
    status       VARCHAR(32) NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'pending_approval', 'approved', 'partially_received', 'received', 'cancelled')),
    total_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    currency     CHAR(3) NOT NULL DEFAULT 'USD',
    approved_by  UUID REFERENCES auth.users(id),
    approved_at  TIMESTAMPTZ,
    expected_at  TIMESTAMPTZ,
    created_by   UUID REFERENCES auth.users(id),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_po_supplier_id ON procurement.purchase_orders(supplier_id);
CREATE INDEX IF NOT EXISTS idx_po_warehouse_id ON procurement.purchase_orders(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_po_status ON procurement.purchase_orders(status);

CREATE TABLE IF NOT EXISTS procurement.purchase_order_lines (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_order_id UUID NOT NULL REFERENCES procurement.purchase_orders(id) ON DELETE CASCADE,
    item_id           UUID NOT NULL REFERENCES warehouse.items(id),
    unit_id           UUID NOT NULL REFERENCES warehouse.units(id),
    ordered_qty       NUMERIC(18, 4) NOT NULL CHECK (ordered_qty > 0),
    received_qty      NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0 AND received_qty <= ordered_qty),
    unit_price        NUMERIC(18, 4) NOT NULL CHECK (unit_price >= 0),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_po_lines_po_id ON procurement.purchase_order_lines(purchase_order_id);
CREATE INDEX IF NOT EXISTS idx_po_lines_item_id ON procurement.purchase_order_lines(item_id);

CREATE TABLE IF NOT EXISTS procurement.goods_receipts (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_number    VARCHAR(64) NOT NULL UNIQUE,
    purchase_order_id UUID NOT NULL REFERENCES procurement.purchase_orders(id),
    warehouse_id      UUID NOT NULL REFERENCES warehouse.warehouses(id),
    received_by       UUID REFERENCES auth.users(id),
    received_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status            VARCHAR(32) NOT NULL DEFAULT 'posted' CHECK (status IN ('draft', 'posted', 'cancelled')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gr_po_id ON procurement.goods_receipts(purchase_order_id);

CREATE TABLE IF NOT EXISTS procurement.goods_receipt_lines (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    goods_receipt_id UUID NOT NULL REFERENCES procurement.goods_receipts(id) ON DELETE CASCADE,
    po_line_id       UUID NOT NULL REFERENCES procurement.purchase_order_lines(id),
    item_id          UUID NOT NULL REFERENCES warehouse.items(id),
    bin_id           UUID NOT NULL REFERENCES warehouse.bins(id),
    batch_number     VARCHAR(64) NOT NULL,
    received_qty     NUMERIC(18, 4) NOT NULL CHECK (received_qty > 0),
    unit_id          UUID NOT NULL REFERENCES warehouse.units(id),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gr_lines_gr_id ON procurement.goods_receipt_lines(goods_receipt_id);

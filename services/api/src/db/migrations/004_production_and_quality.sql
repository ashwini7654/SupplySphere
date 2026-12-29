-- 004_production_and_quality.sql
-- Bills of materials, work orders, material issues, production outputs, quality inspections, and dispatches.

CREATE TABLE IF NOT EXISTS planning.boms (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id    UUID NOT NULL REFERENCES warehouse.items(id),
    code       VARCHAR(64) NOT NULL UNIQUE,
    name       VARCHAR(255) NOT NULL,
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_boms_item_id ON planning.boms(item_id);

CREATE TABLE IF NOT EXISTS planning.bom_versions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bom_id         UUID NOT NULL REFERENCES planning.boms(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    status         VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
    effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bom_id, version_number)
);

CREATE TABLE IF NOT EXISTS planning.bom_lines (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bom_version_id    UUID NOT NULL REFERENCES planning.bom_versions(id) ON DELETE CASCADE,
    component_item_id UUID NOT NULL REFERENCES warehouse.items(id),
    quantity          NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
    unit_id           UUID NOT NULL REFERENCES warehouse.units(id),
    scrap_factor      NUMERIC(5, 4) NOT NULL DEFAULT 0 CHECK (scrap_factor >= 0 AND scrap_factor < 1),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bom_version_id, component_item_id)
);

CREATE INDEX IF NOT EXISTS idx_bom_lines_version_id ON planning.bom_lines(bom_version_id);

CREATE TABLE IF NOT EXISTS planning.work_orders (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wo_number       VARCHAR(64) NOT NULL UNIQUE,
    item_id         UUID NOT NULL REFERENCES warehouse.items(id),
    bom_version_id  UUID NOT NULL REFERENCES planning.bom_versions(id),
    warehouse_id    UUID NOT NULL REFERENCES warehouse.warehouses(id),
    planned_qty     NUMERIC(18, 4) NOT NULL CHECK (planned_qty > 0),
    produced_qty    NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
    status          VARCHAR(32) NOT NULL DEFAULT 'planned'
                    CHECK (status IN ('planned', 'released', 'in_progress', 'completed', 'cancelled')),
    scheduled_start TIMESTAMPTZ,
    scheduled_end   TIMESTAMPTZ,
    created_by      UUID REFERENCES auth.users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_orders_status ON planning.work_orders(status);
CREATE INDEX IF NOT EXISTS idx_work_orders_warehouse_id ON planning.work_orders(warehouse_id);

ALTER TABLE warehouse.stock_reservations
    DROP CONSTRAINT IF EXISTS fk_stock_reservations_work_order;
ALTER TABLE warehouse.stock_reservations
    ADD CONSTRAINT fk_stock_reservations_work_order
    FOREIGN KEY (work_order_id) REFERENCES planning.work_orders(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS planning.material_issues (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_order_id UUID NOT NULL REFERENCES planning.work_orders(id) ON DELETE CASCADE,
    item_id       UUID NOT NULL REFERENCES warehouse.items(id),
    batch_id      UUID REFERENCES warehouse.batches(id),
    bin_id        UUID NOT NULL REFERENCES warehouse.bins(id),
    issued_qty    NUMERIC(18, 4) NOT NULL CHECK (issued_qty > 0),
    unit_id       UUID NOT NULL REFERENCES warehouse.units(id),
    issued_by     UUID REFERENCES auth.users(id),
    issued_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_material_issues_wo_id ON planning.material_issues(work_order_id);

CREATE TABLE IF NOT EXISTS planning.production_outputs (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_order_id UUID NOT NULL REFERENCES planning.work_orders(id) ON DELETE CASCADE,
    item_id       UUID NOT NULL REFERENCES warehouse.items(id),
    batch_id      UUID REFERENCES warehouse.batches(id),
    bin_id        UUID NOT NULL REFERENCES warehouse.bins(id),
    produced_qty  NUMERIC(18, 4) NOT NULL CHECK (produced_qty > 0),
    unit_id       UUID NOT NULL REFERENCES warehouse.units(id),
    recorded_by   UUID REFERENCES auth.users(id),
    recorded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_production_outputs_wo_id ON planning.production_outputs(work_order_id);

CREATE TABLE IF NOT EXISTS quality.quality_inspections (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inspection_number VARCHAR(64) NOT NULL UNIQUE,
    reference_type    VARCHAR(32) NOT NULL CHECK (reference_type IN ('goods_receipt', 'production_output', 'batch')),
    reference_id      UUID NOT NULL,
    batch_id          UUID REFERENCES warehouse.batches(id),
    inspector_id      UUID REFERENCES auth.users(id),
    status            VARCHAR(32) NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'passed', 'failed', 'conditional')),
    notes             TEXT NOT NULL DEFAULT '',
    inspected_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_qc_inspections_batch_id ON quality.quality_inspections(batch_id);
CREATE INDEX IF NOT EXISTS idx_qc_inspections_status ON quality.quality_inspections(status);

CREATE TABLE IF NOT EXISTS warehouse.dispatches (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispatch_number VARCHAR(64) NOT NULL UNIQUE,
    warehouse_id    UUID NOT NULL REFERENCES warehouse.warehouses(id),
    item_id         UUID NOT NULL REFERENCES warehouse.items(id),
    batch_id        UUID REFERENCES warehouse.batches(id),
    dispatched_qty  NUMERIC(18, 4) NOT NULL CHECK (dispatched_qty > 0),
    unit_id         UUID NOT NULL REFERENCES warehouse.units(id),
    destination     VARCHAR(255) NOT NULL,
    status          VARCHAR(32) NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'shipped', 'delivered', 'cancelled')),
    dispatched_by   UUID REFERENCES auth.users(id),
    dispatched_at   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispatches_warehouse_id ON warehouse.dispatches(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_dispatches_status ON warehouse.dispatches(status);

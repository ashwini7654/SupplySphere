-- 003_inventory_ledger.sql
-- Batches, append-only inventory ledger, and stock reservations.

CREATE TABLE IF NOT EXISTS warehouse.batches (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_number    VARCHAR(64) NOT NULL UNIQUE,
    item_id         UUID NOT NULL REFERENCES warehouse.items(id),
    supplier_id     UUID REFERENCES procurement.suppliers(id),
    manufactured_at TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ,
    qc_status       VARCHAR(32) NOT NULL DEFAULT 'pending'
                    CHECK (qc_status IN ('pending', 'passed', 'failed', 'quarantined')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_batches_item_id ON warehouse.batches(item_id);
CREATE INDEX IF NOT EXISTS idx_batches_qc_status ON warehouse.batches(qc_status);

CREATE TABLE IF NOT EXISTS warehouse.inventory_ledger (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id        UUID NOT NULL REFERENCES warehouse.items(id),
    warehouse_id   UUID NOT NULL REFERENCES warehouse.warehouses(id),
    bin_id         UUID NOT NULL REFERENCES warehouse.bins(id),
    batch_id       UUID REFERENCES warehouse.batches(id),
    movement_type  VARCHAR(32) NOT NULL CHECK (
        movement_type IN (
            'receipt',
            'issue',
            'transfer_in',
            'transfer_out',
            'production_output',
            'adjustment',
            'dispatch'
        )
    ),
    delta_qty      NUMERIC(18, 4) NOT NULL CHECK (
        delta_qty <> 0 AND (
            (movement_type IN ('receipt', 'transfer_in', 'production_output') AND delta_qty > 0) OR
            (movement_type IN ('issue', 'transfer_out', 'dispatch') AND delta_qty < 0) OR
            (movement_type = 'adjustment')
        )
    ),
    unit_id        UUID NOT NULL REFERENCES warehouse.units(id),
    reference_type VARCHAR(64) NOT NULL,
    reference_id   UUID,
    reason         TEXT NOT NULL DEFAULT '',
    created_by     UUID REFERENCES auth.users(id),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_item_wh_created
    ON warehouse.inventory_ledger(item_id, warehouse_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_batch_id
    ON warehouse.inventory_ledger(batch_id);
CREATE INDEX IF NOT EXISTS idx_ledger_reference
    ON warehouse.inventory_ledger(reference_type, reference_id);

CREATE OR REPLACE FUNCTION warehouse.prevent_inventory_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'warehouse.inventory_ledger is append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_inventory_ledger_mutation ON warehouse.inventory_ledger;
CREATE TRIGGER trg_prevent_inventory_ledger_mutation
    BEFORE UPDATE OR DELETE ON warehouse.inventory_ledger
    FOR EACH STATEMENT EXECUTE FUNCTION warehouse.prevent_inventory_ledger_mutation();

CREATE TABLE IF NOT EXISTS warehouse.stock_reservations (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id       UUID NOT NULL REFERENCES warehouse.items(id),
    warehouse_id  UUID NOT NULL REFERENCES warehouse.warehouses(id),
    batch_id      UUID REFERENCES warehouse.batches(id),
    work_order_id UUID,
    reserved_qty  NUMERIC(18, 4) NOT NULL CHECK (reserved_qty > 0),
    status        VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'released')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reservations_item_wh_status
    ON warehouse.stock_reservations(item_id, warehouse_id, status);

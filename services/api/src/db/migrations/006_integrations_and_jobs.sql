-- 006_integrations_and_jobs.sql
-- Integration jobs, webhook deliveries/events, dispatch carrier labels, and PO acknowledged state.

CREATE SCHEMA IF NOT EXISTS integrations;

CREATE TABLE IF NOT EXISTS integrations.integration_jobs (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    queue_name     VARCHAR(64) NOT NULL,
    job_key        VARCHAR(128) UNIQUE,
    payload        JSONB NOT NULL DEFAULT '{}'::jsonb,
    status         VARCHAR(32) NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')),
    attempts       INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts   INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
    last_error     TEXT,
    next_retry_at  TIMESTAMPTZ,
    completed_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_integration_jobs_status
    ON integrations.integration_jobs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_jobs_queue
    ON integrations.integration_jobs(queue_name, status);

CREATE TABLE IF NOT EXISTS integrations.webhook_deliveries (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_url     TEXT NOT NULL,
    event_type     VARCHAR(64) NOT NULL,
    payload        JSONB NOT NULL,
    signature      VARCHAR(128) NOT NULL,
    status         VARCHAR(32) NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'delivered', 'failed')),
    attempts       INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    response_code  INTEGER,
    last_error     TEXT,
    delivered_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status
    ON integrations.webhook_deliveries(status, created_at DESC);

CREATE TABLE IF NOT EXISTS integrations.webhook_events (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id       VARCHAR(128) NOT NULL UNIQUE,
    source         VARCHAR(64) NOT NULL,
    event_type     VARCHAR(64) NOT NULL,
    payload        JSONB NOT NULL,
    processed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE warehouse.dispatches
    ADD COLUMN IF NOT EXISTS carrier VARCHAR(64),
    ADD COLUMN IF NOT EXISTS tracking_number VARCHAR(128),
    ADD COLUMN IF NOT EXISTS label_payload JSONB;

ALTER TABLE procurement.purchase_orders
    DROP CONSTRAINT IF EXISTS purchase_orders_status_check;
ALTER TABLE procurement.purchase_orders
    ADD CONSTRAINT purchase_orders_status_check
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'acknowledged', 'partially_received', 'received', 'closed', 'cancelled'));

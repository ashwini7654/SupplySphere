-- 005_phase3_workflow_statuses.sql
-- Expand status CHECK constraints for Phase 3 procurement, quality, and batch release workflows.

ALTER TABLE procurement.purchase_orders
    DROP CONSTRAINT IF EXISTS purchase_orders_status_check;
ALTER TABLE procurement.purchase_orders
    ADD CONSTRAINT purchase_orders_status_check
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'partially_received', 'received', 'closed', 'cancelled'));

ALTER TABLE warehouse.batches
    DROP CONSTRAINT IF EXISTS batches_qc_status_check;
ALTER TABLE warehouse.batches
    ADD CONSTRAINT batches_qc_status_check
    CHECK (qc_status IN ('pending', 'passed', 'failed', 'quarantined', 'released', 'rejected', 'scrap'));

ALTER TABLE quality.quality_inspections
    DROP CONSTRAINT IF EXISTS quality_inspections_status_check;
ALTER TABLE quality.quality_inspections
    ADD CONSTRAINT quality_inspections_status_check
    CHECK (status IN ('pending', 'passed', 'failed', 'conditional', 'released', 'rejected', 'scrap'));

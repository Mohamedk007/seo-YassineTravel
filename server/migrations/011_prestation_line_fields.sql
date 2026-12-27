-- Prestation fields on proforma and invoice lines.
-- Apply only through the explicit checksum-verified migration command.
-- Existing lines are backfilled with zero direct cost and their current TTC margin.

ALTER TABLE proforma_lines
  ADD COLUMN service_date DATE NULL AFTER description,
  ADD COLUMN direct_cost_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER line_total_mad,
  ADD COLUMN margin_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER direct_cost_mad,
  ADD COLUMN prestation_status VARCHAR(24) NOT NULL DEFAULT 'planned' AFTER margin_mad,
  ADD COLUMN print_helper VARCHAR(255) NULL AFTER prestation_status,
  ADD COLUMN invoice_helper VARCHAR(255) NULL AFTER print_helper;

UPDATE proforma_lines
   SET margin_mad = line_total_mad - direct_cost_mad
 WHERE margin_mad = 0.00 AND line_total_mad <> 0.00;

ALTER TABLE proforma_lines
  ADD KEY proforma_lines_service_date_idx (service_date),
  ADD CONSTRAINT proforma_lines_direct_cost_ck CHECK (direct_cost_mad >= 0),
  ADD CONSTRAINT proforma_lines_margin_ck CHECK (margin_mad = line_total_mad - direct_cost_mad),
  ADD CONSTRAINT proforma_lines_prestation_status_ck CHECK (prestation_status IN ('planned', 'confirmed', 'completed', 'cancelled'));

ALTER TABLE invoice_lines
  ADD COLUMN service_date DATE NULL AFTER description,
  ADD COLUMN direct_cost_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER line_total_mad,
  ADD COLUMN margin_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER direct_cost_mad,
  ADD COLUMN prestation_status VARCHAR(24) NOT NULL DEFAULT 'planned' AFTER margin_mad,
  ADD COLUMN print_helper VARCHAR(255) NULL AFTER prestation_status,
  ADD COLUMN invoice_helper VARCHAR(255) NULL AFTER print_helper;

UPDATE invoice_lines
   SET margin_mad = line_total_mad - direct_cost_mad
 WHERE margin_mad = 0.00 AND line_total_mad <> 0.00;

ALTER TABLE invoice_lines
  ADD KEY invoice_lines_service_date_idx (service_date),
  ADD CONSTRAINT invoice_lines_direct_cost_ck CHECK (direct_cost_mad >= 0),
  ADD CONSTRAINT invoice_lines_margin_ck CHECK (margin_mad = line_total_mad - direct_cost_mad),
  ADD CONSTRAINT invoice_lines_prestation_status_ck CHECK (prestation_status IN ('planned', 'confirmed', 'completed', 'cancelled'));

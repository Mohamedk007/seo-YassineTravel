-- Atomic public enquiry -> unnumbered draft proforma support.
-- Apply only through the explicit checksum-verified migration command.

ALTER TABLE leads
  ADD COLUMN enquiry_reference VARCHAR(32) NULL AFTER public_id,
  ADD UNIQUE KEY leads_enquiry_reference_uq (enquiry_reference);

CREATE TABLE IF NOT EXISTS enquiry_counters (
  enquiry_year SMALLINT UNSIGNED NOT NULL PRIMARY KEY,
  last_number BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT enquiry_counters_year_ck CHECK (enquiry_year BETWEEN 2000 AND 2200)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE proformas
  MODIFY COLUMN proforma_number VARCHAR(24) NULL,
  ADD COLUMN lead_id BIGINT UNSIGNED NULL AFTER customer_id,
  ADD UNIQUE KEY proformas_lead_uq (lead_id),
  ADD CONSTRAINT proformas_lead_fk FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL;

CREATE INDEX leads_enquiry_created_idx ON leads (enquiry_reference, created_at);

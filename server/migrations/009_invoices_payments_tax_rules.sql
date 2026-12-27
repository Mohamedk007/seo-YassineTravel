-- Tax rules, invoices and payments. Apply only through the explicit checksum-verified migration command.
-- This migration does not seed a tax rule or invoice sequence: both require manual confirmation.

ALTER TABLE proformas
  DROP CONSTRAINT proformas_status_ck,
  ADD CONSTRAINT proformas_status_ck CHECK (status IN ('draft', 'issued', 'accepted', 'cancelled'));

CREATE TABLE IF NOT EXISTS tax_rule_versions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  version_label VARCHAR(80) NOT NULL,
  effective_on DATE NOT NULL,
  vat_rates_json JSON NOT NULL,
  exempt_cases_text TEXT NOT NULL,
  zero_rated_cases_text TEXT NOT NULL,
  legal_fields_json JSON NOT NULL,
  rounding_mode VARCHAR(20) NOT NULL,
  invoice_wording TEXT NOT NULL,
  refund_policy VARCHAR(30) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY tax_rule_versions_public_id_uq (public_id),
  KEY tax_rule_versions_active_idx (is_active, effective_on, id),
  CONSTRAINT tax_rule_versions_staff_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT tax_rule_versions_rounding_ck CHECK (rounding_mode IN ('half_up', 'half_even', 'down')),
  CONSTRAINT tax_rule_versions_refund_ck CHECK (refund_policy IN ('credit_note_required', 'refund_record_only', 'accountant_review')),
  CONSTRAINT tax_rule_versions_active_ck CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoice_counters (
  invoice_year SMALLINT UNSIGNED NOT NULL PRIMARY KEY,
  last_number BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT invoice_counters_year_ck CHECK (invoice_year BETWEEN 2000 AND 2200)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  invoice_year SMALLINT UNSIGNED NOT NULL,
  invoice_number BIGINT UNSIGNED NOT NULL,
  invoice_reference VARCHAR(32) NOT NULL,
  proforma_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  tax_rule_version_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'issued',
  currency CHAR(3) NOT NULL DEFAULT 'MAD',
  subtotal_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  tax_total_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  document_snapshot JSON NOT NULL,
  issued_at DATETIME NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY invoices_public_id_uq (public_id),
  UNIQUE KEY invoices_reference_uq (invoice_reference),
  UNIQUE KEY invoices_year_number_uq (invoice_year, invoice_number),
  UNIQUE KEY invoices_proforma_uq (proforma_id),
  KEY invoices_customer_date_idx (customer_id, issued_at, id),
  KEY invoices_status_date_idx (status, issued_at, id),
  CONSTRAINT invoices_proforma_fk FOREIGN KEY (proforma_id) REFERENCES proformas(id) ON DELETE RESTRICT,
  CONSTRAINT invoices_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
  CONSTRAINT invoices_tax_rule_fk FOREIGN KEY (tax_rule_version_id) REFERENCES tax_rule_versions(id) ON DELETE RESTRICT,
  CONSTRAINT invoices_created_by_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT invoices_status_ck CHECK (status IN ('issued', 'cancelled', 'credited')),
  CONSTRAINT invoices_currency_ck CHECK (currency = 'MAD'),
  CONSTRAINT invoices_amounts_ck CHECK (subtotal_mad >= 0 AND tax_total_mad >= 0 AND total_mad = subtotal_mad + tax_total_mad)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoice_lines (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  invoice_id BIGINT UNSIGNED NOT NULL,
  description VARCHAR(500) NOT NULL,
  quantity DECIMAL(8,2) NOT NULL,
  unit_price_ht_mad DECIMAL(12,2) NOT NULL,
  vat_rate DECIMAL(5,2) NOT NULL,
  tax_treatment VARCHAR(30) NOT NULL,
  vehicle_label_snapshot VARCHAR(180) NULL,
  line_subtotal_mad DECIMAL(12,2) NOT NULL,
  line_tax_mad DECIMAL(12,2) NOT NULL,
  line_total_mad DECIMAL(12,2) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY invoice_lines_public_id_uq (public_id),
  KEY invoice_lines_order_idx (invoice_id, sort_order, id),
  CONSTRAINT invoice_lines_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  CONSTRAINT invoice_lines_quantity_ck CHECK (quantity > 0),
  CONSTRAINT invoice_lines_price_ck CHECK (unit_price_ht_mad >= 0),
  CONSTRAINT invoice_lines_vat_ck CHECK (vat_rate BETWEEN 0 AND 100),
  CONSTRAINT invoice_lines_treatment_ck CHECK (tax_treatment IN ('standard', 'zero_rated')),
  CONSTRAINT invoice_lines_totals_ck CHECK (line_subtotal_mad >= 0 AND line_tax_mad >= 0 AND line_total_mad = line_subtotal_mad + line_tax_mad)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  invoice_id BIGINT UNSIGNED NOT NULL,
  entry_type VARCHAR(12) NOT NULL,
  amount_mad DECIMAL(12,2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'MAD',
  paid_on DATE NOT NULL,
  payment_method VARCHAR(60) NOT NULL,
  reference VARCHAR(160) NULL,
  note VARCHAR(1000) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY payments_public_id_uq (public_id),
  KEY payments_invoice_date_idx (invoice_id, paid_on, id),
  CONSTRAINT payments_invoice_fk FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT,
  CONSTRAINT payments_created_by_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT payments_type_ck CHECK (entry_type IN ('payment', 'refund')),
  CONSTRAINT payments_amount_ck CHECK (amount_mad > 0),
  CONSTRAINT payments_currency_ck CHECK (currency = 'MAD')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

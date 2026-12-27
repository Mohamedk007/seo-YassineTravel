-- Client, proforma and fleet compliance/maintenance milestone.
-- Applied only through the explicit checksum-verified migration command.

ALTER TABLE fleet_vehicles
  ADD COLUMN technical_inspection_expires_on DATE NULL AFTER insurance_expires_on,
  ADD COLUMN vignette_expires_on DATE NULL AFTER technical_inspection_expires_on;

CREATE TABLE IF NOT EXISTS fleet_maintenance (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  vehicle_id BIGINT UNSIGNED NOT NULL,
  occurred_on DATE NOT NULL,
  category VARCHAR(40) NOT NULL,
  description VARCHAR(1000) NOT NULL,
  cost_mad DECIMAL(12,2) NULL,
  odometer_km INT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY fleet_maintenance_public_id_uq (public_id),
  KEY fleet_maintenance_vehicle_date_idx (vehicle_id, occurred_on, id),
  CONSTRAINT fleet_maintenance_vehicle_fk FOREIGN KEY (vehicle_id) REFERENCES fleet_vehicles(id) ON DELETE RESTRICT,
  CONSTRAINT fleet_maintenance_staff_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT fleet_maintenance_cost_ck CHECK (cost_mad IS NULL OR cost_mad >= 0),
  CONSTRAINT fleet_maintenance_odometer_ck CHECK (odometer_km IS NULL OR odometer_km <= 2000000),
  CONSTRAINT fleet_maintenance_category_ck CHECK (category IN ('service', 'repair', 'inspection', 'tires', 'other'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS proforma_counters (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  last_number BIGINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT proforma_counters_singleton_ck CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO proforma_counters (id, last_number) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS proformas (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  proforma_number VARCHAR(24) NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'draft',
  currency CHAR(3) NOT NULL DEFAULT 'MAD',
  subtotal_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  tax_total_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_mad DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  issued_at DATETIME NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY proformas_public_id_uq (public_id),
  UNIQUE KEY proformas_number_uq (proforma_number),
  KEY proformas_customer_date_idx (customer_id, created_at),
  KEY proformas_status_date_idx (status, created_at),
  CONSTRAINT proformas_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT,
  CONSTRAINT proformas_created_by_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT proformas_updated_by_fk FOREIGN KEY (updated_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT proformas_status_ck CHECK (status IN ('draft', 'issued', 'cancelled')),
  CONSTRAINT proformas_currency_ck CHECK (currency = 'MAD'),
  CONSTRAINT proformas_amounts_ck CHECK (subtotal_mad >= 0 AND tax_total_mad >= 0 AND total_mad = subtotal_mad + tax_total_mad)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS proforma_lines (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  proforma_id BIGINT UNSIGNED NOT NULL,
  vehicle_id BIGINT UNSIGNED NULL,
  vehicle_label_snapshot VARCHAR(180) NULL,
  description VARCHAR(500) NOT NULL,
  quantity DECIMAL(8,2) NOT NULL,
  unit_price_ht_mad DECIMAL(12,2) NOT NULL,
  vat_rate DECIMAL(5,2) NOT NULL,
  line_subtotal_mad DECIMAL(12,2) NOT NULL,
  line_tax_mad DECIMAL(12,2) NOT NULL,
  line_total_mad DECIMAL(12,2) NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY proforma_lines_public_id_uq (public_id),
  KEY proforma_lines_order_idx (proforma_id, sort_order, id),
  KEY proforma_lines_vehicle_idx (vehicle_id),
  CONSTRAINT proforma_lines_proforma_fk FOREIGN KEY (proforma_id) REFERENCES proformas(id) ON DELETE CASCADE,
  CONSTRAINT proforma_lines_vehicle_fk FOREIGN KEY (vehicle_id) REFERENCES fleet_vehicles(id) ON DELETE RESTRICT,
  CONSTRAINT proforma_lines_quantity_ck CHECK (quantity > 0),
  CONSTRAINT proforma_lines_price_ck CHECK (unit_price_ht_mad >= 0),
  CONSTRAINT proforma_lines_vat_ck CHECK (vat_rate BETWEEN 0 AND 100),
  CONSTRAINT proforma_lines_totals_ck CHECK (line_subtotal_mad >= 0 AND line_tax_mad >= 0 AND line_total_mad = line_subtotal_mad + line_tax_mad)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

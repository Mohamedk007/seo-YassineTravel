-- Current vehicle register. Fleet rows are intentionally seeded here so the
-- first manual application creates the supplied inventory without fake values.
CREATE TABLE IF NOT EXISTS fleet_vehicles (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  source_code VARCHAR(20) NOT NULL,
  make VARCHAR(80) NOT NULL,
  registration VARCHAR(32) NOT NULL,
  passenger_capacity SMALLINT UNSIGNED NOT NULL,
  model_year SMALLINT UNSIGNED NOT NULL,
  usual_driver VARCHAR(120) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  odometer_km INT UNSIGNED NULL,
  insurance_expires_on DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY fleet_vehicles_public_id_uq (public_id),
  UNIQUE KEY fleet_vehicles_registration_uq (registration),
  UNIQUE KEY fleet_vehicles_source_code_uq (source_code),
  KEY fleet_vehicles_status_idx (status, registration),
  KEY fleet_vehicles_insurance_idx (insurance_expires_on),
  CONSTRAINT fleet_vehicles_capacity_ck CHECK (passenger_capacity BETWEEN 1 AND 100),
  CONSTRAINT fleet_vehicles_year_ck CHECK (model_year BETWEEN 1900 AND 2200),
  CONSTRAINT fleet_vehicles_status_ck CHECK (status IN ('active', 'maintenance', 'inactive'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- V05 and V07 were confirmed to be one vehicle; V07 is the current 2026 year.
-- Keep both source references, and do not infer missing driver/odometer/insurance.
INSERT IGNORE INTO fleet_vehicles
  (public_id, source_code, make, registration, passenger_capacity, model_year, usual_driver, status, odometer_km, insurance_expires_on)
VALUES
  ('f1000000000000000000000000000001', 'V01', 'Renault', '70940-B-26', 7, 2018, 'Chauffeur 1', 'active', 85000, '2027-02-17'),
  ('f1000000000000000000000000000002', 'V02', 'Renault', '78122-D-26', 7, 2025, NULL, 'active', NULL, '2026-12-04'),
  ('f1000000000000000000000000000003', 'V03', 'Mercedes', '75011-H-1', 7, 2018, NULL, 'active', NULL, '2027-02-22'),
  ('f1000000000000000000000000000004', 'V04', 'Mercedes', '57509-A-11', 7, 2019, NULL, 'active', NULL, '2027-01-18'),
  ('f1000000000000000000000000000005', 'V05/V07', 'Renault', '11370-A-22', 7, 2026, NULL, 'active', NULL, NULL),
  ('f1000000000000000000000000000006', 'V06', 'DFSK', '298-H-26', 7, 2026, NULL, 'active', NULL, '2027-04-21'),
  ('f1000000000000000000000000000008', 'V08', 'Mercedes', '87945-D-26', 7, 2026, NULL, 'active', NULL, NULL),
  ('f1000000000000000000000000000009', 'V09', 'Mercedes', '94821-H-1', 7, 2026, NULL, 'active', NULL, NULL);

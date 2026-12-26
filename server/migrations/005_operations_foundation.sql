-- Phase 2 foundation: operational tour bridges, bookings, party data, and calendar resources.
-- Static SEO tour content remains the source of truth until an explicit reconciliation
-- workflow is introduced. A product row links to one stable static tour id.

CREATE TABLE IF NOT EXISTS tour_products (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  static_tour_id VARCHAR(120) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'EUR',
  base_price DECIMAL(12,2) NULL,
  max_capacity SMALLINT UNSIGNED NULL,
  timezone VARCHAR(64) NOT NULL DEFAULT 'Africa/Casablanca',
  active TINYINT(1) NOT NULL DEFAULT 1,
  metadata_json JSON NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY tour_products_public_id_uq (public_id),
  UNIQUE KEY tour_products_static_tour_uq (static_tour_id),
  KEY tour_products_active_idx (active, static_tour_id),
  CONSTRAINT tour_products_created_by_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT tour_products_updated_by_fk FOREIGN KEY (updated_by) REFERENCES staff_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bookings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NULL,
  lead_id BIGINT UNSIGNED NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'draft',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  timezone VARCHAR(64) NOT NULL DEFAULT 'Africa/Casablanca',
  party_size SMALLINT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'EUR',
  quoted_total DECIMAL(12,2) NULL,
  pickup_location VARCHAR(300) NULL,
  dropoff_location VARCHAR(300) NULL,
  pickup_at_utc DATETIME(6) NULL,
  dropoff_at_utc DATETIME(6) NULL,
  hold_expires_at_utc DATETIME(6) NULL,
  notes TEXT NULL,
  idempotency_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  idempotency_fingerprint CHAR(64) NULL,
  created_by BIGINT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY bookings_public_id_uq (public_id),
  UNIQUE KEY bookings_idempotency_uq (idempotency_key),
  KEY bookings_idempotency_fingerprint_idx (idempotency_key, idempotency_fingerprint),
  KEY bookings_calendar_idx (start_date, end_date, status),
  KEY bookings_product_dates_idx (product_id, start_date, end_date, status),
  KEY bookings_customer_idx (customer_id, created_at),
  KEY bookings_lead_idx (lead_id),
  CONSTRAINT bookings_product_fk FOREIGN KEY (product_id) REFERENCES tour_products(id) ON DELETE RESTRICT,
  CONSTRAINT bookings_customer_fk FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
  CONSTRAINT bookings_lead_fk FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL,
  CONSTRAINT bookings_created_by_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT bookings_updated_by_fk FOREIGN KEY (updated_by) REFERENCES staff_users(id) ON DELETE SET NULL,
  CONSTRAINT bookings_dates_ck CHECK (end_date > start_date),
  CONSTRAINT bookings_party_size_ck CHECK (party_size BETWEEN 1 AND 200),
  CONSTRAINT bookings_currency_ck CHECK (currency REGEXP '^[A-Z]{3}$'),
  CONSTRAINT bookings_status_ck CHECK (status IN ('draft', 'provisional', 'confirmed', 'cancelled', 'completed'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_travelers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  booking_id BIGINT UNSIGNED NOT NULL,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(254) NULL,
  phone VARCHAR(40) NULL,
  age SMALLINT UNSIGNED NULL,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  notes VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY booking_travelers_public_id_uq (public_id),
  KEY booking_travelers_booking_idx (booking_id, is_primary, id),
  CONSTRAINT booking_travelers_booking_fk FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  from_status VARCHAR(24) NULL,
  to_status VARCHAR(24) NOT NULL,
  reason VARCHAR(1000) NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  actor_username VARCHAR(80) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY booking_status_history_idx (booking_id, created_at, id),
  CONSTRAINT booking_status_history_booking_fk FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT booking_status_history_actor_fk FOREIGN KEY (actor_user_id) REFERENCES staff_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS booking_resource_locks (
  resource_type VARCHAR(24) NOT NULL,
  resource_key VARCHAR(120) NOT NULL,
  touched_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (resource_type, resource_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS booking_resources (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  booking_id BIGINT UNSIGNED NOT NULL,
  resource_type VARCHAR(24) NOT NULL,
  resource_key VARCHAR(120) NOT NULL,
  starts_at_utc DATETIME(6) NULL,
  ends_at_utc DATETIME(6) NULL,
  notes VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY booking_resources_lookup_idx (resource_type, resource_key, booking_id),
  KEY booking_resources_booking_idx (booking_id, resource_type),
  UNIQUE KEY booking_resources_unique_uq (booking_id, resource_type, resource_key),
  CONSTRAINT booking_resources_booking_fk FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
  CONSTRAINT booking_resources_type_ck CHECK (resource_type IN ('vehicle', 'driver', 'guide', 'other')),
  CONSTRAINT booking_resources_interval_ck CHECK (
    (starts_at_utc IS NULL AND ends_at_utc IS NULL)
    OR (starts_at_utc IS NOT NULL AND ends_at_utc IS NOT NULL AND ends_at_utc > starts_at_utc)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

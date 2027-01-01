-- Phase D: expiring public quote links for issued proformas.
-- Apply only through the explicit checksum-verified migration command.
-- The raw bearer token is never stored; only its SHA-256 hash is persisted.

CREATE TABLE IF NOT EXISTS quote_public_links (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  proforma_id BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  revoked_at DATETIME(6) NULL,
  accepted_at DATETIME(6) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY quote_public_links_public_id_uq (public_id),
  UNIQUE KEY quote_public_links_token_hash_uq (token_hash),
  KEY quote_public_links_proforma_idx (proforma_id, revoked_at, expires_at),
  KEY quote_public_links_expiry_idx (expires_at, revoked_at),
  CONSTRAINT quote_public_links_proforma_fk FOREIGN KEY (proforma_id) REFERENCES proformas(id) ON DELETE CASCADE,
  CONSTRAINT quote_public_links_staff_fk FOREIGN KEY (created_by) REFERENCES staff_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

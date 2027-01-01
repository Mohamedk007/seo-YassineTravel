-- Additive single-tenant identity foundation. This does not scope operational rows.
-- Keep multi-tenant access disabled until every business query is tenant-scoped.

CREATE TABLE IF NOT EXISTS tenants (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(32) NOT NULL,
  slug VARCHAR(80) NOT NULL,
  name VARCHAR(160) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY tenants_public_id_uq (public_id),
  UNIQUE KEY tenants_slug_uq (slug),
  CONSTRAINT tenants_status_ck CHECK (status IN ('active', 'suspended'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS staff_memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tenant_id BIGINT UNSIGNED NOT NULL,
  staff_user_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(30) NOT NULL DEFAULT 'operations',
  active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY staff_memberships_tenant_user_uq (tenant_id, staff_user_id),
  KEY staff_memberships_user_active_idx (staff_user_id, active),
  CONSTRAINT staff_memberships_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT,
  CONSTRAINT staff_memberships_user_fk FOREIGN KEY (staff_user_id) REFERENCES staff_users(id) ON DELETE RESTRICT,
  CONSTRAINT staff_memberships_role_ck CHECK (role IN ('owner', 'admin', 'operations', 'sales', 'accounting'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO tenants (public_id, slug, name, status)
SELECT REPLACE(UUID(), '-', ''), 'yassine-travel', 'Yassine Travel', 'active'
WHERE NOT EXISTS (SELECT 1 FROM tenants WHERE slug = 'yassine-travel');

INSERT IGNORE INTO staff_memberships (tenant_id, staff_user_id, role, active)
SELECT t.id,
       u.id,
       CASE WHEN u.role IN ('owner', 'admin', 'operations', 'sales', 'accounting') THEN u.role ELSE 'operations' END,
       u.active
  FROM tenants AS t
  JOIN staff_users AS u
 WHERE t.slug = 'yassine-travel';

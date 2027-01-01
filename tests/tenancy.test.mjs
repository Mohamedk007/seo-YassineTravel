import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const migrationPath = path.join(process.cwd(), 'server', 'migrations', '012_tenant_foundation.sql');

 test('tenant foundation is additive and bootstraps only the first organization', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  const normalized = sql.toLowerCase();

  assert.match(sql, /create table if not exists tenants/i);
  assert.match(sql, /create table if not exists staff_memberships/i);
  assert.match(sql, /unique key staff_memberships_tenant_user_uq \(tenant_id, staff_user_id\)/i);
  assert.match(sql, /foreign key \(tenant_id\) references tenants\(id\) on delete restrict/i);
  assert.match(sql, /foreign key \(staff_user_id\) references staff_users\(id\) on delete restrict/i);
  assert.match(sql, /where not exists \(select 1 from tenants where slug = 'yassine-travel'\)/i);
  assert.match(sql, /insert ignore into staff_memberships/i);
  assert.match(sql, /join staff_users as u/i);
  assert.doesNotMatch(normalized, /\b(drop|truncate|delete from)\b/);
  assert.doesNotMatch(normalized, /alter table\s+(customers|leads|bookings|invoices|payments)/);
});

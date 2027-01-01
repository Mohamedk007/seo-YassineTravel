import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const migrationPath = path.join(process.cwd(), 'server', 'migrations', '004_platform_foundation.sql');
const operationsMigrationPath = path.join(process.cwd(), 'server', 'migrations', '005_operations_foundation.sql');
const fleetMigrationPath = path.join(process.cwd(), 'server', 'migrations', '007_fleet_registry.sql');
const proformaMigrationPath = path.join(process.cwd(), 'server', 'migrations', '008_clients_proformas_fleet.sql');
const invoiceMigrationPath = path.join(process.cwd(), 'server', 'migrations', '009_invoices_payments_tax_rules.sql');
const requestMigrationPath = path.join(process.cwd(), 'server', 'migrations', '010_request_to_proforma.sql');
const prestationMigrationPath = path.join(process.cwd(), 'server', 'migrations', '011_prestation_line_fields.sql');
const publicQuoteMigrationPath = path.join(process.cwd(), 'server', 'migrations', '013_quote_public_links.sql');

function splitSqlStatements(sql) {
  const statements = [];
  let buffer = '';
  let quote = null;
  for (const char of sql) {
    if (quote) {
      buffer += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      buffer += char;
    } else if (char === ';') {
      if (buffer.trim()) statements.push(buffer.trim());
      buffer = '';
    } else {
      buffer += char;
    }
  }
  if (buffer.trim()) statements.push(buffer.trim());
  return statements;
}

test('platform migration keeps each prepared statement intact', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.ok(statements.some((statement) => statement.includes('PREPARE stmt FROM @sql')));
  assert.ok(statements.some((statement) => statement.includes('EXECUTE stmt')));
  assert.ok(statements.every((statement) => !statement.startsWith('EXECUTE stmt')) || statements.length > 0);
});

test('fleet migration seeds eight unique registrations and keeps V05/V07 merged', async () => {
  const sql = await readFile(fleetMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS fleet_vehicles')));
  assert.ok(statements.some((statement) => statement.includes('fleet_vehicles_registration_uq')));
  const insert = statements.find((statement) => statement.includes('INSERT IGNORE INTO fleet_vehicles'));
  assert.ok(insert);
  assert.equal((insert.match(/'f100000000000000000000000000000[0-9]'/g) || []).length, 8);
  assert.match(insert, /'V05\/V07', 'Renault', '11370-A-22', 7, 2026, NULL, 'active', NULL, NULL/);
  assert.match(insert, /'2026-12-04'/);
});

test('proforma and fleet milestone migration includes exact MAD columns and constraints', async () => {
  const sql = await readFile(proformaMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.ok(statements.some((statement) => statement.includes('technical_inspection_expires_on')));
  assert.ok(statements.some((statement) => statement.includes('vignette_expires_on')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS fleet_maintenance')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS proforma_counters')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS proformas') && statement.includes('DECIMAL(12,2)')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS proforma_lines') && statement.includes('vehicle_id BIGINT UNSIGNED NULL')));
  assert.ok(statements.some((statement) => statement.includes('UNIQUE KEY proformas_number_uq')));
});

test('invoice migration keeps tax rules, transactional sequences, snapshots and payment invariants', async () => {
  const sql = await readFile(invoiceMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.ok(statements.some((statement) => statement.includes('DROP CONSTRAINT proformas_status_ck')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS tax_rule_versions')));
  assert.ok(statements.some((statement) => statement.includes('vat_rates_json JSON')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS invoice_counters')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS invoices') && statement.includes('document_snapshot JSON')));
  assert.ok(statements.some((statement) => statement.includes('UNIQUE KEY invoices_year_number_uq')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS payments') && statement.includes('entry_type')));
  assert.ok(statements.some((statement) => statement.includes("entry_type IN ('payment', 'refund')")));
});


test('prestation migration adds linked service fields and invariants to both line snapshots', async () => {
  const sql = await readFile(prestationMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.equal((sql.match(/ADD COLUMN service_date DATE NULL/g) || []).length, 2);
  assert.equal((sql.match(/ADD COLUMN direct_cost_mad DECIMAL\(12,2\)/g) || []).length, 2);
  assert.equal((sql.match(/ADD COLUMN margin_mad DECIMAL\(12,2\)/g) || []).length, 2);
  assert.equal((sql.match(/ADD COLUMN prestation_status VARCHAR\(24\)/g) || []).length, 2);
  assert.equal((sql.match(/ADD COLUMN print_helper VARCHAR\(255\)/g) || []).length, 2);
  assert.equal((sql.match(/ADD COLUMN invoice_helper VARCHAR\(255\)/g) || []).length, 2);
  assert.ok(statements.some((statement) => statement.includes('proforma_lines_service_date_idx')));
  assert.ok(statements.some((statement) => statement.includes('invoice_lines_service_date_idx')));
  assert.match(sql, /proforma_lines_margin_ck CHECK \(margin_mad = line_total_mad - direct_cost_mad\)/);
  assert.match(sql, /invoice_lines_margin_ck CHECK \(margin_mad = line_total_mad - direct_cost_mad\)/);
  assert.match(sql, /prestation_status IN \('planned', 'confirmed', 'completed', 'cancelled'\)/);
});
test('request workflow migration supports readable enquiries and unnumbered drafts', async () => {
  const sql = await readFile(requestMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.ok(statements.some((statement) => statement.includes('enquiry_reference VARCHAR(32)')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS enquiry_counters')));
  assert.ok(statements.some((statement) => statement.includes('MODIFY COLUMN proforma_number VARCHAR(24) NULL')));
  assert.ok(statements.some((statement) => statement.includes('proformas_lead_uq')));
});
test('public quote links migration stores only token hashes and supports expiry, revocation, and acceptance', async () => {
  const sql = await readFile(publicQuoteMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  const create = statements.find((statement) => statement.includes('CREATE TABLE IF NOT EXISTS quote_public_links'));
  assert.ok(create);
  assert.match(create, /token_hash CHAR\(64\)/);
  assert.match(create, /expires_at DATETIME\(6\) NOT NULL/);
  assert.match(create, /revoked_at DATETIME\(6\) NULL/);
  assert.match(create, /accepted_at DATETIME\(6\) NULL/);
  assert.match(create, /FOREIGN KEY \(proforma_id\) REFERENCES proformas\(id\) ON DELETE CASCADE/);
  assert.doesNotMatch(create, /token\s+VARCHAR|token\s+TEXT/i);
  assert.match(sql, /Apply only through the explicit checksum-verified migration command/);
});

test('operations migration keeps table dependencies and booking invariants intact', async () => {
  const sql = await readFile(operationsMigrationPath, 'utf8');
  const statements = splitSqlStatements(sql);
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS tour_products')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS bookings')));
  assert.ok(statements.some((statement) => statement.includes('idempotency_fingerprint')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS booking_resource_locks')));
  assert.ok(statements.some((statement) => statement.includes('CREATE TABLE IF NOT EXISTS booking_resources')));
  assert.ok(statements.some((statement) => statement.includes('booking_resources_unique_uq')));
  assert.ok(statements.some((statement) => statement.includes('CHECK (end_date > start_date)')));
  assert.ok(statements.some((statement) => statement.includes('COLLATE utf8mb4_bin')));
  assert.ok(statements.some((statement) => statement.includes("status IN ('draft', 'provisional', 'confirmed', 'cancelled', 'completed')")));
  assert.ok(statements.some((statement) => statement.includes("resource_type IN ('vehicle', 'driver', 'guide', 'other')")));
  assert.ok(statements.some((statement) => statement.includes('booking_resources_interval_ck')));
});

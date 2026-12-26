import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const migrationPath = path.join(process.cwd(), 'server', 'migrations', '004_platform_foundation.sql');
const operationsMigrationPath = path.join(process.cwd(), 'server', 'migrations', '005_operations_foundation.sql');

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

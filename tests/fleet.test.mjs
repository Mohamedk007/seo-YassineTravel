import test from 'node:test';
import assert from 'node:assert/strict';
import { insuranceState, validateFleetUpdate } from '../server/modules/fleet.js';

test('fleet update validation preserves unknown values and accepts valid edits', () => {
  assert.deepEqual(validateFleetUpdate({
    usualDriver: '  Chauffeur 2  ',
    status: 'maintenance',
    odometerKm: 120000,
    insuranceExpiresOn: '2027-01-26',
  }), {
    usualDriver: 'Chauffeur 2',
    status: 'maintenance',
    odometerKm: 120000,
    insuranceExpiresOn: '2027-01-26',
  });
  assert.deepEqual(validateFleetUpdate({ usualDriver: '', odometerKm: null, insuranceExpiresOn: null }), {
    usualDriver: null,
    odometerKm: null,
    insuranceExpiresOn: null,
  });
});

test('fleet update validation rejects invalid fields and impossible dates', () => {
  for (const input of [
    {},
    { status: 'unknown' },
    { odometerKm: -1 },
    { odometerKm: 1.5 },
    { odometerKm: 2000001 },
    { insuranceExpiresOn: '2026-02-30' },
    { insuranceExpiresOn: '27-12-2026' },
    { usualDriver: 'x'.repeat(121) },
    { unexpected: 'field' },
  ]) {
    assert.throws(() => validateFleetUpdate(input), { code: 'VALIDATION' });
  }
});

test('insurance state distinguishes unknown, expired, imminent and valid dates', () => {
  const today = '2026-12-27';
  assert.equal(insuranceState(null, today), 'unknown');
  assert.equal(insuranceState('2026-12-04', today), 'expired');
  assert.equal(insuranceState('2027-01-26', today), 'expiring');
  assert.equal(insuranceState('2027-01-27', today), 'valid');
  assert.equal(insuranceState('2027-01-28', today), 'valid');
});

test('fleet migration seeds eight unique registrations and keeps V05/V07 merged', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(new URL('../server/migrations/007_fleet_registry.sql', import.meta.url), 'utf8');
  const registrations = [...sql.matchAll(/'([0-9]{3,5}-[A-Z]-[0-9]{1,2})'/g)].map((match) => match[1]);
  assert.equal(new Set(registrations).size, 8);
  assert.match(sql, /'V05\/V07', 'Renault', '11370-A-22', 7, 2026, NULL, 'active', NULL, NULL/);
  assert.match(sql, /'2026-12-04'/);
  assert.match(sql, /registration VARCHAR\(32\) NOT NULL/);
  assert.match(sql, /UNIQUE KEY fleet_vehicles_registration_uq/);
});

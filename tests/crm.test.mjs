import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expiryState,
  validateCustomerInput,
  validateFleetUpdate,
  validateMaintenanceInput,
} from '../server/modules/crm.js';

test('CRM customer validation normalizes optional fields and preserves ICE', () => {
  assert.deepEqual(validateCustomerInput({
    fullName: '  Société Atlas  ',
    email: ' CONTACT@EXAMPLE.TEST ',
    ice: ' 001234567890001 ',
    preferredLanguage: 'fr',
  }), {
    fullName: 'Société Atlas',
    email: 'contact@example.test',
    phone: null,
    city: null,
    address: null,
    ice: '001234567890001',
    preferredLanguage: 'fr',
    notes: null,
  });
});

test('CRM validation rejects invalid customer bounds and maintenance values', () => {
  for (const input of [
    {},
    { fullName: 'x'.repeat(161) },
    { fullName: 'Client', email: 'not-an-email' },
    { fullName: 'Client', preferredLanguage: 'es' },
    { fullName: 'Client', ice: 'x'.repeat(41) },
  ]) assert.throws(() => validateCustomerInput(input), { code: 'VALIDATION' });

  assert.deepEqual(validateFleetUpdate({ technicalInspectionExpiresOn: null, vignetteExpiresOn: '2027-01-26' }), {
    technicalInspectionExpiresOn: null,
    vignetteExpiresOn: '2027-01-26',
  });
  assert.throws(() => validateFleetUpdate({ technicalInspectionExpiresOn: '2027-02-30' }), { code: 'VALIDATION' });
  assert.deepEqual(validateMaintenanceInput({
    occurredOn: '2026-12-27',
    category: 'repair',
    description: '  Freins  ',
    costMad: '1250.50',
    odometerKm: '120000',
  }), {
    occurredOn: '2026-12-27',
    category: 'repair',
    description: 'Freins',
    costMad: '1250.50',
    odometerKm: 120000,
  });
  assert.throws(() => validateMaintenanceInput({
    occurredOn: '2026-12-27', category: 'repair', description: 'Freins', costMad: '-1',
  }), { code: 'VALIDATION' });
});

test('fleet expiry states cover unknown, expired, soon and valid dates', () => {
  const today = '2026-12-27';
  assert.equal(expiryState(null, today), 'unknown');
  assert.equal(expiryState('2026-12-26', today), 'expired');
  assert.equal(expiryState('2027-01-26', today), 'expiring');
  assert.equal(expiryState('2027-01-27', today), 'valid');
});

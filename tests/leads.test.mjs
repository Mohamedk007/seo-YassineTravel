import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLead, validateTransfer } from '../server/modules/leads.js';

test('accepts a consented inquiry and normalizes its email', () => {
  const result = validateLead({ name: 'Amina', email: 'AMINA@example.com', consent: true, passengers: '2' });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.email, 'amina@example.com');
  assert.equal(result.value.passengers, 2);
});

test('rejects missing consent and invalid passenger count', () => {
  const result = validateLead({ name: 'Amina', email: 'amina@example.com', passengers: '0' });
  assert.ok(result.errors.includes('Consent is required.'));
  assert.ok(result.errors.includes('Passenger count is invalid.'));
});

test('requires airport and drop-off for transfers', () => {
  const result = validateTransfer({ name: 'Amina', consent: true, passengers: '2' });
  assert.ok(result.errors.includes('Airport is required.'));
  assert.ok(result.errors.includes('Drop-off location is required.'));
});

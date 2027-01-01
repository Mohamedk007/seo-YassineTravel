import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLead, validateNewsletter, validateTransfer } from '../server/modules/leads.js';
import { validateManualLead } from '../server/modules/admin-leads.js';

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

test('keeps tour inquiry context as lead metadata, not booking data', () => {
  const result = validateLead({
    name: 'Amina',
    email: 'amina@example.com',
    consent: true,
    dates: 'Sometime in spring',
    metadata: { tourId: 'imperial-cities-sahara', tourTitle: 'Morocco Tour' },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.metadata.tourId, 'imperial-cities-sahara');
  assert.equal(result.value.dates, 'Sometime in spring');
  assert.equal(Object.hasOwn(result.value, 'booking'), false);
});

test('newsletter validation requires consent and rejects the honeypot', () => {
  const invalid = validateNewsletter({ email: 'traveller@example.com', website: 'bot', consent: false });
  assert.ok(invalid.errors.includes('Consent is required.'));
  assert.ok(invalid.errors.includes('Spam check failed.'));
  const valid = validateNewsletter({ email: 'TRAVELLER@example.com', locale: 'fr', consent: true });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.value.email, 'traveller@example.com');
  assert.equal(valid.value.locale, 'fr');
  assert.equal(valid.value.sourcePath, null);
  const withSourcePath = validateNewsletter({ email: 'traveller@example.com', consent: true, sourcePath: '/fr/contact' });
  assert.equal(withSourcePath.value.sourcePath, '/fr/contact');
});
test('manual lead validation allows no-consent CRM capture with a reachable contact', () => {
  const valid = validateManualLead({ fullName: ' Karim ', email: 'KARIM@example.test', locale: 'fr', passengers: '3' });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.value.fullName, 'Karim');
  assert.equal(valid.value.email, 'karim@example.test');
  assert.equal(valid.value.locale, 'fr');
  assert.equal(valid.value.passengers, 3);
  assert.equal(validateManualLead({ fullName: 'Karim' }).errors[0], 'An email address or phone number is required.');
  assert.ok(validateManualLead({ fullName: 'Karim', phone: '0612345678', email: 'bad' }).errors.includes('A valid email is required.'));
  assert.ok(validateManualLead({ fullName: 'Karim', phone: '0612345678', passengers: '201' }).errors.includes('Passenger count is invalid.'));
});

test('requires airport and drop-off for transfers', () => {
  const result = validateTransfer({ name: 'Amina', consent: true, passengers: '2' });
  assert.ok(result.errors.includes('Airport is required.'));
  assert.ok(result.errors.includes('Drop-off location is required.'));
});

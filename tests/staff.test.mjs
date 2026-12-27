import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, permissionsForRole, normalizeRole, hashPassword, verifyPassword } from '../server/auth/staff.js';

test('roles expose only their assigned permissions', () => {
  assert.equal(hasPermission('owner', 'anything'), true);
  assert.equal(hasPermission('operations', 'leads.read'), true);
  assert.equal(hasPermission('operations', 'outreach.read'), true);
  assert.equal(hasPermission('operations', 'outreach.simulate'), true);
  assert.equal(hasPermission('operations', 'bookings.override'), false);
  assert.equal(hasPermission('owner', 'bookings.override'), true);
  assert.equal(hasPermission('owner', 'finance.delete'), true);
  assert.equal(hasPermission('admin', 'finance.delete'), true);
  assert.equal(hasPermission('operations', 'finance.delete'), false);
  assert.equal(hasPermission('sales', 'customers.write'), true);
  assert.equal(hasPermission('sales', 'outreach.read'), true);
  assert.equal(hasPermission('sales', 'outreach.simulate'), true);
  assert.equal(hasPermission('accounting', 'outreach.simulate'), false);
  assert.equal(hasPermission('accounting', 'leads.write'), false);
  assert.deepEqual(permissionsForRole('unknown'), []);
  assert.equal(normalizeRole('unknown'), 'operations');
});

test('scrypt password hashes verify without accepting a wrong password', async () => {
  const encoded = await hashPassword('correct horse battery staple');
  assert.match(encoded, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(await verifyPassword('correct horse battery staple', encoded), true);
  assert.equal(await verifyPassword('wrong password', encoded), false);
  assert.equal(await verifyPassword('correct horse battery staple', 'not-a-hash'), false);
});

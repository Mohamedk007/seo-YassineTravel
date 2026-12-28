import crypto from 'node:crypto';
import { query } from '../db.js';

export const ROLES = ['owner', 'admin', 'operations', 'sales', 'accounting'];

const ROLE_PERMISSIONS = {
  owner: ['*', 'finance.delete'],
  admin: ['*', 'finance.delete'],
  operations: ['leads.read', 'leads.write', 'customers.read', 'customers.write', 'calendar.read', 'calendar.write', 'catalog.read', 'catalog.write', 'bookings.read', 'bookings.write', 'fleet.read', 'fleet.write', 'notifications.read', 'staff.read', 'outreach.read', 'outreach.simulate'],
  sales: ['leads.read', 'leads.write', 'customers.read', 'customers.write', 'catalog.read', 'bookings.read', 'quotes.read', 'quotes.write', 'staff.read', 'outreach.read', 'outreach.simulate'],
  accounting: ['customers.read', 'quotes.read', 'finance.read', 'finance.write', 'reports.read'],
};

export function hasPermission(role, permission) {
  const permissions = ROLE_PERMISSIONS[role] || [];
  return permissions.includes('*') || permissions.includes(permission);
}

export function permissionsForRole(role) {
  return [...(ROLE_PERMISSIONS[role] || [])];
}

export function normalizeRole(value) {
  return ROLES.includes(value) ? value : 'operations';
}

function scryptAsync(value, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(value, salt, 64, { N: 16384, r: 8, p: 1 }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(String(password), salt);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const [algorithm, salt, expectedHex] = String(encoded || '').split('$');
  if (algorithm !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/i.test(expectedHex || '')) return false;
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = await scryptAsync(String(password), salt);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export async function findStaffUser(username) {
  const rows = await query(
    `SELECT id, public_id AS publicId, username, password_hash AS passwordHash, role
       FROM staff_users WHERE username = ? AND active = 1 LIMIT 1`,
    [String(username || '').trim().slice(0, 80)]
  );
  return rows[0] || null;
}

export async function authenticateStaff({ username, password, fallbackUsername, fallbackPassword, fallbackRole = 'owner' }) {
  const user = await findStaffUser(username).catch(() => null);
  if (user && await verifyPassword(password, user.passwordHash)) {
    return { id: user.id, publicId: user.publicId, username: user.username, role: normalizeRole(user.role), source: 'database' };
  }
  if (String(username) === String(fallbackUsername) && String(password) === String(fallbackPassword) && fallbackPassword) {
    return { id: null, publicId: null, username: String(fallbackUsername), role: normalizeRole(fallbackRole), source: 'environment' };
  }
  return null;
}

export async function listStaffUsers() {
  const rows = await query(
    `SELECT id, public_id AS publicId, username, role
       FROM staff_users WHERE active = 1 ORDER BY username ASC`
  );
  return rows;
}

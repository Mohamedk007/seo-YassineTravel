import crypto from 'node:crypto';
import { query } from '../db.js';

const MAX_PAGE_SIZE = 100;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = new Set(['service', 'repair', 'inspection', 'tires', 'other']);

function publicId() { return crypto.randomBytes(16).toString('hex'); }
function customerPublicId() { return crypto.randomBytes(13).toString('hex'); }
function validationError(message) { const error = new Error(message); error.code = 'VALIDATION'; error.details = [message]; return error; }
function validDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function normalizeClient(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Client data must be an object.');
  const errors = [];
  const fields = {};
  const specs = { fullName: 160, email: 254, phone: 40, city: 120, address: 300, ice: 40, preferredLanguage: 5, notes: 5000 };
  for (const [key, max] of Object.entries(specs)) {
    if (input[key] !== undefined && input[key] !== null && typeof input[key] !== 'string') errors.push(`${key} must be text or null.`);
    const raw = typeof input[key] === 'string' ? input[key].trim() : '';
    if (raw.length > max) errors.push(`${key} must be ${max} characters or fewer.`);
    fields[key] = raw || null;
  }
  if (!fields.fullName) errors.push('Client name is required.');
  if (fields.email && !/^\S+@\S+\.\S+$/.test(fields.email)) errors.push('Client email is invalid.');
  if (fields.preferredLanguage && !['en', 'fr'].includes(fields.preferredLanguage)) errors.push('Preferred language must be en or fr.');
  if (errors.length) throw validationError(errors.join(' '));
  fields.email = fields.email?.toLowerCase() || null;
  fields.preferredLanguage ||= 'fr';
  return fields;
}

export function validateCustomerInput(input) { return normalizeClient(input); }

export async function getCustomerProfile(publicIdValue) {
  const rows = await query(
    `SELECT id, public_id AS publicId, full_name AS fullName, email, phone, city, address, ice,
            preferred_language AS preferredLanguage, source, notes, created_at AS createdAt, updated_at AS updatedAt
       FROM customers WHERE public_id = ? LIMIT 1`, [String(publicIdValue || '').slice(0, 26)]
  );
  return rows[0] || null;
}

export async function createCustomer(input) {
  const value = normalizeClient(input);
  const id = customerPublicId();
  await query(
    `INSERT INTO customers (public_id, full_name, email, phone, city, address, ice, preferred_language, source, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?)`,
    [id, value.fullName, value.email, value.phone, value.city, value.address, value.ice, value.preferredLanguage, value.notes]
  );
  return getCustomerProfile(id);
}

export async function updateCustomer(publicIdValue, input) {
  const value = normalizeClient(input);
  const id = String(publicIdValue || '').slice(0, 26);
  const [result] = await query(
    `UPDATE customers SET full_name = ?, email = ?, phone = ?, city = ?, address = ?, ice = ?, preferred_language = ?, notes = ? WHERE public_id = ?`,
    [value.fullName, value.email, value.phone, value.city, value.address, value.ice, value.preferredLanguage, value.notes, id]
  );
  if (!result.affectedRows && !(await getCustomerProfile(id))) return null;
  return getCustomerProfile(id);
}

export async function listCustomers({ page = 1, pageSize = 25, search = '' } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const term = typeof search === 'string' ? search.trim().slice(0, 160) : '';
  const where = term ? 'WHERE full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR ice LIKE ?' : '';
  const values = term ? [`%${term}%`, `%${term}%`, `%${term}%`, `%${term}%`] : [];
  const rows = await query(
    `SELECT id, public_id AS publicId, full_name AS fullName, email, phone, city, address, ice,
            preferred_language AS preferredLanguage, source, notes, created_at AS createdAt, updated_at AS updatedAt
       FROM customers ${where} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`, [...values, safePageSize, (safePage - 1) * safePageSize]
  );
  const [count] = await query(`SELECT COUNT(*) AS total FROM customers ${where}`, values);
  return { customers: rows, page: safePage, pageSize: safePageSize, total: Number(count?.total || 0) };
}

export async function listCustomerOptions() {
  return query(`SELECT id, public_id AS publicId, full_name AS fullName, email, phone, ice FROM customers ORDER BY full_name ASC LIMIT 1000`);
}

export async function listFleetVehicles({ today = new Date().toISOString().slice(0, 10), alertDays = 30 } = {}) {
  const vehicles = await query(
    `SELECT public_id AS publicId, source_code AS sourceCode, make, registration, passenger_capacity AS passengerCapacity,
            model_year AS modelYear, usual_driver AS usualDriver, status, odometer_km AS odometerKm,
            DATE_FORMAT(insurance_expires_on, '%Y-%m-%d') AS insuranceExpiresOn,
            DATE_FORMAT(technical_inspection_expires_on, '%Y-%m-%d') AS technicalInspectionExpiresOn,
            DATE_FORMAT(vignette_expires_on, '%Y-%m-%d') AS vignetteExpiresOn
       FROM fleet_vehicles ORDER BY FIELD(status, 'active', 'maintenance', 'inactive'), registration`
  );
  const maintenance = await query(
    `SELECT m.public_id AS publicId, v.public_id AS vehiclePublicId, DATE_FORMAT(m.occurred_on, '%Y-%m-%d') AS occurredOn,
            m.category, m.description, m.cost_mad AS costMad, m.odometer_km AS odometerKm, m.created_at AS createdAt
       FROM fleet_maintenance m JOIN fleet_vehicles v ON v.id = m.vehicle_id
      ORDER BY m.occurred_on DESC, m.id DESC LIMIT 200`
  );
  return {
    vehicles: vehicles.map((vehicle) => ({ ...vehicle,
      insuranceState: expiryState(vehicle.insuranceExpiresOn, today, alertDays),
      technicalInspectionState: expiryState(vehicle.technicalInspectionExpiresOn, today, alertDays),
      vignetteState: expiryState(vehicle.vignetteExpiresOn, today, alertDays),
      maintenance: maintenance.filter((entry) => entry.vehiclePublicId === vehicle.publicId),
    })),
    total: vehicles.length,
  };
}

export function expiryState(expiresOn, today, alertDays = 30) {
  if (!expiresOn) return 'unknown';
  const date = String(expiresOn).slice(0, 10);
  if (date < today) return 'expired';
  const delta = Math.floor((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  return delta <= alertDays ? 'expiring' : 'valid';
}

export function validateFleetUpdate(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Vehicle update must be an object.');
  const columns = { usualDriver: 'usual_driver', status: 'status', odometerKm: 'odometer_km', insuranceExpiresOn: 'insurance_expires_on', technicalInspectionExpiresOn: 'technical_inspection_expires_on', vignetteExpiresOn: 'vignette_expires_on' };
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (!columns[key]) throw validationError(`Field ${key} cannot be edited.`);
    if (key === 'usualDriver') {
      if (value !== null && typeof value !== 'string') throw validationError('Usual driver must be text or null.');
      const clean = typeof value === 'string' ? value.trim() : '';
      if (clean.length > 120) throw validationError('Usual driver must be 120 characters or fewer.');
      result[key] = clean || null;
    } else if (key === 'status') {
      if (!['active', 'maintenance', 'inactive'].includes(value)) throw validationError('Vehicle status is invalid.');
      result[key] = value;
    } else if (key === 'odometerKm') {
      if (value === null || value === '') result[key] = null;
      else if (!Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > 2000000) throw validationError('Odometer is invalid.');
      else result[key] = Number(value);
    } else {
      if (value === null || value === '') result[key] = null;
      else if (!validDate(value)) throw validationError(`${key} must be a valid YYYY-MM-DD date or null.`);
      else result[key] = value;
    }
  }
  if (!Object.keys(result).length) throw validationError('Provide at least one editable vehicle field.');
  return result;
}

export async function updateFleetVehicle(publicIdValue, input) {
  const changes = validateFleetUpdate(input);
  const columns = { usualDriver: 'usual_driver', status: 'status', odometerKm: 'odometer_km', insuranceExpiresOn: 'insurance_expires_on', technicalInspectionExpiresOn: 'technical_inspection_expires_on', vignetteExpiresOn: 'vignette_expires_on' };
  const entries = Object.entries(changes);
  const id = String(publicIdValue || '').slice(0, 32);
  const [result] = await query(`UPDATE fleet_vehicles SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')} WHERE public_id = ?`, [...entries.map(([, value]) => value), id]);
  if (!result.affectedRows) {
    const exists = await query('SELECT id FROM fleet_vehicles WHERE public_id = ? LIMIT 1', [id]);
    if (!exists.length) return null;
  }
  return { publicId: id, ...changes, ...((await query(`SELECT DATE_FORMAT(insurance_expires_on, '%Y-%m-%d') AS insuranceExpiresOn, DATE_FORMAT(technical_inspection_expires_on, '%Y-%m-%d') AS technicalInspectionExpiresOn, DATE_FORMAT(vignette_expires_on, '%Y-%m-%d') AS vignetteExpiresOn FROM fleet_vehicles WHERE public_id = ? LIMIT 1`, [id]))[0] || {}) };
}

export function validateMaintenanceInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Maintenance data must be an object.');
  const { occurredOn, category } = input;
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (!validDate(occurredOn)) throw validationError('Maintenance date is invalid.');
  if (!CATEGORIES.has(category)) throw validationError('Maintenance category is invalid.');
  if (!description || description.length > 1000) throw validationError('Maintenance description is required and must be 1,000 characters or fewer.');
  const costMad = input.costMad === '' || input.costMad === null || input.costMad === undefined ? null : input.costMad;
  if (costMad !== null && !/^\d{1,9}(?:\.\d{1,2})?$/.test(String(costMad))) throw validationError('Maintenance cost must be a non-negative MAD amount with at most two decimals.');
  const odometerKm = input.odometerKm === '' || input.odometerKm === null || input.odometerKm === undefined ? null : Number(input.odometerKm);
  if (odometerKm !== null && (!Number.isSafeInteger(odometerKm) || odometerKm < 0 || odometerKm > 2000000)) throw validationError('Maintenance odometer is invalid.');
  return { occurredOn, category, description, costMad: costMad === null ? null : String(costMad), odometerKm };
}

export async function addFleetMaintenance(publicIdValue, input, actorId = null) {
  const value = validateMaintenanceInput(input);
  const vehicle = await query('SELECT id FROM fleet_vehicles WHERE public_id = ? LIMIT 1', [String(publicIdValue || '').slice(0, 32)]);
  if (!vehicle.length) return null;
  const id = publicId();
  await query(
    `INSERT INTO fleet_maintenance (public_id, vehicle_id, occurred_on, category, description, cost_mad, odometer_km, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, vehicle[0].id, value.occurredOn, value.category, value.description, value.costMad, value.odometerKm, actorId]
  );
  return { publicId: id, vehiclePublicId: String(publicIdValue), ...value };
}

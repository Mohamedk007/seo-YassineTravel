import { query, getPool } from '../db.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = new Set(['active', 'maintenance', 'inactive']);

function validationError(message) {
  const error = new Error(message);
  error.code = 'VALIDATION';
  error.details = [message];
  return error;
}

function validDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function insuranceState(expiresOn, today) {
  if (!expiresOn) return 'unknown';
  const day = String(expiresOn).slice(0, 10);
  if (day < today) return 'expired';
  const current = new Date(`${today}T12:00:00Z`);
  const expiry = new Date(`${day}T12:00:00Z`);
  const days = Math.floor((expiry - current) / 86400000);
  return days <= 30 ? 'expiring' : 'valid';
}

export function validateFleetUpdate(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Vehicle update must be an object.');
  const errors = [];
  const result = {};
  if ('usualDriver' in input) {
    if (input.usualDriver !== null && typeof input.usualDriver !== 'string') errors.push('Usual driver must be text or null.');
    const value = typeof input.usualDriver === 'string' ? input.usualDriver.trim() : '';
    if (value.length > 120) errors.push('Usual driver must be 120 characters or fewer.');
    result.usualDriver = value || null;
  }
  if ('status' in input) {
    if (!STATUSES.has(input.status)) errors.push('Vehicle status is invalid.');
    else result.status = input.status;
  }
  if ('odometerKm' in input) {
    if (input.odometerKm === null || input.odometerKm === '') result.odometerKm = null;
    else {
      const value = Number(input.odometerKm);
      if (!Number.isSafeInteger(value) || value < 0 || value > 2000000) errors.push('Odometer must be a whole number between 0 and 2,000,000 km.');
      else result.odometerKm = value;
    }
  }
  if ('insuranceExpiresOn' in input) {
    const value = input.insuranceExpiresOn;
    if (value === null || value === '') result.insuranceExpiresOn = null;
    else if (typeof value !== 'string' || !validDate(value)) errors.push('Insurance expiry must be a valid YYYY-MM-DD date or null.');
    else result.insuranceExpiresOn = value;
  }
  if (!Object.keys(result).length && !errors.length) errors.push('Provide at least one editable vehicle field.');
  if (errors.length) throw validationError(errors.join(' '));
  return result;
}

export async function listFleetVehicles({ today = new Date().toISOString().slice(0, 10) } = {}) {
  const rows = await query(
    `SELECT public_id AS publicId, source_code AS sourceCode, make, registration,
            passenger_capacity AS passengerCapacity, model_year AS modelYear,
            usual_driver AS usualDriver, status, odometer_km AS odometerKm,
            DATE_FORMAT(insurance_expires_on, '%Y-%m-%d') AS insuranceExpiresOn,
            created_at AS createdAt, updated_at AS updatedAt
       FROM fleet_vehicles
      ORDER BY FIELD(status, 'active', 'maintenance', 'inactive'), registration`
  );
  return {
    vehicles: rows.map((row) => ({ ...row, insuranceState: insuranceState(row.insuranceExpiresOn, today) })),
    total: rows.length,
  };
}

export async function updateFleetVehicle(publicId, input) {
  const changes = validateFleetUpdate(input);
  const columns = {
    usualDriver: 'usual_driver',
    status: 'status',
    odometerKm: 'odometer_km',
    insuranceExpiresOn: 'insurance_expires_on',
  };
  const entries = Object.entries(changes);
  const assignments = entries.map(([key]) => `${columns[key]} = ?`).join(', ');
  const values = entries.map(([, value]) => value);
  const [result] = await getPool().execute(
    `UPDATE fleet_vehicles SET ${assignments} WHERE public_id = ?`,
    [...values, String(publicId || '').slice(0, 32)]
  );
  if (!result.affectedRows && !result.changedRows) {
    const existing = await query('SELECT public_id FROM fleet_vehicles WHERE public_id = ? LIMIT 1', [String(publicId || '').slice(0, 32)]);
    if (!existing.length) return null;
  }
  const found = await query(
    `SELECT public_id AS publicId, source_code AS sourceCode, make, registration,
            passenger_capacity AS passengerCapacity, model_year AS modelYear,
            usual_driver AS usualDriver, status, odometer_km AS odometerKm,
            DATE_FORMAT(insurance_expires_on, '%Y-%m-%d') AS insuranceExpiresOn,
            created_at AS createdAt, updated_at AS updatedAt
       FROM fleet_vehicles WHERE public_id = ? LIMIT 1`,
    [String(publicId || '').slice(0, 32)]
  );
  return found[0] || null;
}

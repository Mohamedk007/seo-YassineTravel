import crypto from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { ensureTourProduct } from './catalog.js';

export const BOOKING_STATUSES = ['draft', 'provisional', 'confirmed', 'cancelled', 'completed'];
export const INITIAL_BOOKING_STATUSES = ['draft', 'provisional'];
export const BLOCKING_BOOKING_STATUSES = ['provisional', 'confirmed'];
export const RESOURCE_TYPES = ['vehicle', 'driver', 'guide', 'other'];
const MAX_BOOKING_PAGE = 100000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}:?\d{2})$/;

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function addLengthError(errors, value, maxLength, label) {
  if (typeof value === 'string' && value.trim().length > maxLength) {
    errors.push(`${label} must be ${maxLength} characters or fewer.`);
  }
}

function bounded(value, maxLength, label, errors) {
  addLengthError(errors, value, maxLength, label);
  return clean(value);
}

function publicId() {
  return crypto.randomBytes(16).toString('hex');
}

function numberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isValidDateOnly(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function normalizeUtcTimestamp(value, label = 'Timestamp') {
  if (value === '' || value === null || value === undefined) return { value: null };
  if (typeof value !== 'string') return { error: `${label} must be a string with a timezone offset.` };
  const raw = clean(value);
  const match = raw.match(ISO_TIMESTAMP_PATTERN);
  if (!match || raw.length > 40) {
    return { error: `${label} must include a timezone offset, for example 2026-07-14T09:30:00+01:00.` };
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offset] = match;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText || 0);
  const offsetMatch = offset === 'Z' ? null : offset.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (
    !isValidDateOnly(`${yearText}-${monthText}-${dayText}`) ||
    hour > 23 || minute > 59 || second > 59 ||
    (offsetMatch && (Number(offsetMatch[2]) > 23 || Number(offsetMatch[3]) > 59))
  ) {
    return { error: `${label} is invalid.` };
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return { error: `${label} is invalid.` };
  return { value: date.toISOString().replace('Z', '') };
}

function normalizeTraveler(value, index, errors, defaultPrimary = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`Traveler ${index + 1} must be an object.`);
    return null;
  }
  addLengthError(errors, value.fullName || value.name, 160, `Traveler ${index + 1} name`);
  addLengthError(errors, value.email, 254, `Traveler ${index + 1} email`);
  addLengthError(errors, value.phone, 40, `Traveler ${index + 1} phone`);
  addLengthError(errors, value.notes, 500, `Traveler ${index + 1} notes`);
  const fullName = clean(value.fullName || value.name);
  const email = clean(value.email).toLowerCase();
  const phone = clean(value.phone);
  const age = value.age === '' || value.age === null || value.age === undefined ? null : Number(value.age);
  if (!fullName) errors.push(`Traveler ${index + 1} name is required.`);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) errors.push(`Traveler ${index + 1} email is invalid.`);
  if (age !== null && (!Number.isInteger(age) || age < 0 || age > 130)) errors.push(`Traveler ${index + 1} age is invalid.`);
  return {
    fullName,
    email: email || null,
    phone: phone || null,
    age,
    isPrimary: value.isPrimary === true || defaultPrimary,
    notes: clean(value.notes) || null,
  };
}

function normalizeResource(value, index, errors) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.push(`Resource ${index + 1} must be an object.`);
    return null;
  }
  const resourceTypeInput = value.resourceType || value.type;
  const resourceKeyInput = value.resourceKey || value.key;
  addLengthError(errors, resourceTypeInput, 24, `Resource ${index + 1} type`);
  addLengthError(errors, resourceKeyInput, 120, `Resource ${index + 1} key`);
  addLengthError(errors, value.notes, 500, `Resource ${index + 1} notes`);
  const resourceType = clean(resourceTypeInput).toLowerCase();
  const resourceKey = clean(resourceKeyInput);
  if (!RESOURCE_TYPES.includes(resourceType)) errors.push(`Resource ${index + 1} type is invalid.`);
  if (!resourceKey) errors.push(`Resource ${index + 1} key is required.`);
  const startInput = value.startsAt ?? value.startsAtUtc;
  const endInput = value.endsAt ?? value.endsAtUtc;
  if ((startInput === '' || startInput === null || startInput === undefined) !== (endInput === '' || endInput === null || endInput === undefined)) {
    errors.push(`Resource ${index + 1} start and end timestamps must be supplied together.`);
  }
  const starts = normalizeUtcTimestamp(startInput, `Resource ${index + 1} start`);
  const ends = normalizeUtcTimestamp(endInput, `Resource ${index + 1} end`);
  if (starts.error) errors.push(starts.error);
  if (ends.error) errors.push(ends.error);
  if (starts.value && ends.value && starts.value >= ends.value) errors.push(`Resource ${index + 1} end must be after its start.`);
  return {
    resourceType,
    resourceKey,
    startsAtUtc: starts.value,
    endsAtUtc: ends.value,
    notes: clean(value.notes) || null,
  };
}

export function validateBookingResourcesInput(rawResources) {
  const errors = [];
  if (!Array.isArray(rawResources)) {
    return { errors: ['Resources must be an array.'], resources: [] };
  }
  const resources = rawResources.map((item, index) => normalizeResource(item, index, errors)).filter(Boolean);
  const seenResources = new Set();
  for (const resource of resources) {
    const key = `${resource.resourceType}:${resource.resourceKey}`;
    if (seenResources.has(key)) errors.push(`Resource ${key} is listed more than once.`);
    seenResources.add(key);
  }
  return { errors, resources };
}

function normalizeTimezone(value) {
  const raw = clean(value || process.env.APP_TIMEZONE || 'Africa/Casablanca');
  if (raw.length > 64) return { error: 'Timezone must be 64 characters or fewer.' };
  const timezone = raw || 'Africa/Casablanca';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format();
    return { value: timezone };
  } catch {
    return { error: 'Timezone must be a valid IANA timezone.' };
  }
}

function bookingFingerprint(value) {
  return crypto.createHash('sha256').update(JSON.stringify({
    staticTourId: value.staticTourId,
    startDate: value.startDate,
    endDate: value.endDate,
    partySize: value.partySize,
    status: value.status,
    currency: value.currency,
    quotedTotal: value.quotedTotal,
    customerPublicId: value.customerPublicId,
    leadPublicId: value.leadPublicId,
    timezone: value.timezone,
    pickupLocation: value.pickupLocation,
    dropoffLocation: value.dropoffLocation,
    pickupAtUtc: value.pickupAtUtc,
    dropoffAtUtc: value.dropoffAtUtc,
    notes: value.notes,
    travelers: value.travelers,
    resources: value.resources,
  })).digest('hex');
}

function idempotencyConflictError() {
  const error = new Error('This idempotency key was already used for a different booking payload.');
  error.code = 'IDEMPOTENCY_CONFLICT';
  return error;
}

function insertAudit(connection, actor, action, entityType, entityId, metadata = null) {
  return connection.execute(
    `INSERT INTO audit_events
      (actor_user_id, actor_username, action, entity_type, entity_id, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [actor?.id || null, actor?.username || null, action, entityType, entityId == null ? null : String(entityId), metadata == null ? null : JSON.stringify(metadata)]
  );
}

export function validateBookingInput(body = {}) {
  const errors = [];
  const staticTourId = bounded(body.staticTourId || body.tourId, 120, 'Tour product id', errors);
  const startDate = bounded(body.startDate, 10, 'Start date', errors);
  const endDate = bounded(body.endDate || body.startDate, 10, 'End date', errors);
  const partySize = Number(body.partySize);
  const status = bounded(body.status || 'draft', 24, 'Booking status', errors).toLowerCase();
  const currency = bounded(body.currency || 'EUR', 3, 'Currency', errors).toUpperCase();
  const quotedTotal = numberOrNull(body.quotedTotal);
  const pickup = normalizeUtcTimestamp(body.pickupAt || body.pickupAtUtc, 'Pickup timestamp');
  const dropoff = normalizeUtcTimestamp(body.dropoffAt || body.dropoffAtUtc, 'Drop-off timestamp');
  const hold = normalizeUtcTimestamp(body.holdExpiresAt || body.holdExpiresAtUtc, 'Hold expiry');
  const timezone = normalizeTimezone(body.timezone);
  const travelersInput = Array.isArray(body.travelers) ? body.travelers : [];
  const resourceValidation = validateBookingResourcesInput(body.resources === undefined ? [] : body.resources);

  addLengthError(errors, body.customerPublicId, 32, 'Customer public id');
  addLengthError(errors, body.leadPublicId, 32, 'Lead public id');
  addLengthError(errors, body.pickupLocation, 300, 'Pickup location');
  addLengthError(errors, body.dropoffLocation, 300, 'Drop-off location');
  addLengthError(errors, body.notes, 5000, 'Booking notes');
  addLengthError(errors, body.idempotencyKey, 160, 'Idempotency key');

  if (!staticTourId) errors.push('A tour product is required.');
  if (!isValidDateOnly(startDate)) errors.push('Start date must use a valid YYYY-MM-DD date.');
  if (!isValidDateOnly(endDate)) errors.push('End date must use a valid YYYY-MM-DD date.');
  if (isValidDateOnly(startDate) && isValidDateOnly(endDate) && endDate <= startDate) errors.push('End date must be after the start date (the end date is exclusive).');
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 200) errors.push('Party size must be an integer from 1 to 200.');
  if (!INITIAL_BOOKING_STATUSES.includes(status)) errors.push('Initial booking status must be draft or provisional.');
  if (!/^[A-Z]{3}$/.test(currency)) errors.push('Currency must be a three-letter code.');
  if (body.quotedTotal !== '' && body.quotedTotal !== null && body.quotedTotal !== undefined && quotedTotal === null) errors.push('Quoted total is invalid.');
  if (quotedTotal !== null && (quotedTotal < 0 || quotedTotal > 999999999)) errors.push('Quoted total is invalid.');
  if (pickup.error) errors.push(pickup.error);
  if (dropoff.error) errors.push(dropoff.error);
  if (hold.error) errors.push(hold.error);
  if (timezone.error) errors.push(timezone.error);
  if (pickup.value && dropoff.value && pickup.value >= dropoff.value) errors.push('Drop-off timestamp must be after pickup.');
  if (status === 'provisional' && hold.value && new Date(`${hold.value}Z`).getTime() <= Date.now()) errors.push('Provisional hold expiry must be in the future.');
  if (status !== 'provisional' && hold.value) errors.push('Only provisional bookings may have a hold expiry.');

  const hasExplicitPrimary = travelersInput.some((item) => item && typeof item === 'object' && item.isPrimary === true);
  const travelers = travelersInput.map((item, index) => normalizeTraveler(item, index, errors, !hasExplicitPrimary && index === 0)).filter(Boolean);
  errors.push(...resourceValidation.errors);
  const resources = resourceValidation.resources;
  const primaryCount = travelers.filter((traveler) => traveler.isPrimary).length;
  if (!travelers.length) errors.push('At least one traveler is required.');
  if (travelers.length && primaryCount !== 1) errors.push('Exactly one traveler must be marked primary.');
  if (travelers.length > partySize) errors.push('Traveler count cannot exceed party size.');

  return {
    errors,
    value: {
      staticTourId,
      startDate,
      endDate,
      partySize,
      status,
      currency,
      quotedTotal,
      customerPublicId: clean(body.customerPublicId) || null,
      leadPublicId: clean(body.leadPublicId) || null,
      timezone: timezone.value || 'Africa/Casablanca',
      pickupLocation: clean(body.pickupLocation) || null,
      dropoffLocation: clean(body.dropoffLocation) || null,
      pickupAtUtc: pickup.value,
      dropoffAtUtc: dropoff.value,
      holdExpiresAtUtc: hold.value,
      notes: clean(body.notes) || null,
      idempotencyKey: clean(body.idempotencyKey) || null,
      travelers,
      resources,
    },
  };
}

function activeOverlapSql(alias = 'b') {
  return `(${alias}.status IN ('provisional', 'confirmed') AND (${alias}.status = 'confirmed' OR ${alias}.hold_expires_at_utc IS NULL OR ${alias}.hold_expires_at_utc > UTC_TIMESTAMP(6)))`;
}

export function canTransitionBookingStatus(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  const transitions = {
    draft: ['provisional', 'confirmed', 'cancelled'],
    provisional: ['confirmed', 'cancelled'],
    confirmed: ['completed', 'cancelled'],
    cancelled: [],
    completed: [],
  };
  return transitions[fromStatus]?.includes(toStatus) || false;
}

async function findBooking(connection, publicIdValue, forUpdate = false) {
  const [rows] = await connection.execute(
    `SELECT b.id, b.public_id AS publicId, b.product_id AS productId, b.status,
            b.start_date AS startDate, b.end_date AS endDate, b.party_size AS partySize,
            b.hold_expires_at_utc AS holdExpiresAtUtc,
            (b.hold_expires_at_utc IS NOT NULL AND b.hold_expires_at_utc <= UTC_TIMESTAMP(6)) AS holdExpired
       FROM bookings b WHERE b.public_id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
    [publicIdValue]
  );
  return rows[0] || null;
}

async function prepareBookingMutation(connection, publicIdValue, additionalResources = []) {
  const snapshot = await findBooking(connection, publicIdValue);
  if (!snapshot) return null;

  // All booking mutations lock product -> resource keys -> booking. Creation
  // follows the same product -> resource order, preventing cross-path cycles.
  await connection.execute('SELECT id FROM tour_products WHERE id = ? LIMIT 1 FOR UPDATE', [snapshot.productId]);
  const [currentResources] = await connection.execute(
    `SELECT resource_type AS resourceType, resource_key AS resourceKey,
            starts_at_utc AS startsAtUtc, ends_at_utc AS endsAtUtc, notes
       FROM booking_resources WHERE booking_id = ? ORDER BY id ASC`,
    [snapshot.id]
  );
  await lockResourceKeys(connection, [...currentResources, ...additionalResources]);
  const booking = await findBooking(connection, publicIdValue, true);
  return { booking, resources: currentResources };
}


async function resolveForeignKey(connection, table, publicIdValue, label) {
  if (!publicIdValue) return null;
  const [rows] = await connection.execute(`SELECT id FROM ${table} WHERE public_id = ? LIMIT 1`, [publicIdValue]);
  if (!rows.length) {
    const error = new Error(`${label} not found.`);
    error.code = 'VALIDATION';
    throw error;
  }
  return rows[0].id;
}

async function insertTravelers(connection, bookingId, travelers) {
  for (const traveler of travelers) {
    await connection.execute(
      `INSERT INTO booking_travelers
       (public_id, booking_id, full_name, email, phone, age, is_primary, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId(), bookingId, traveler.fullName, traveler.email, traveler.phone, traveler.age, traveler.isPrimary ? 1 : 0, traveler.notes]
    );
  }
}

async function insertResources(connection, bookingId, resources) {
  for (const resource of resources) {
    await connection.execute(
      `INSERT INTO booking_resources
       (booking_id, resource_type, resource_key, starts_at_utc, ends_at_utc, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [bookingId, resource.resourceType, resource.resourceKey, resource.startsAtUtc, resource.endsAtUtc, resource.notes]
    );
  }
}

async function lockResourceKeys(connection, resources = []) {
  const keys = [...new Map(resources.map((resource) => [`${resource.resourceType}:${resource.resourceKey}`, resource])).values()]
    .sort((left, right) => `${left.resourceType}:${left.resourceKey}`.localeCompare(`${right.resourceType}:${right.resourceKey}`));
  for (const resource of keys) {
    await connection.execute(
      `INSERT IGNORE INTO booking_resource_locks (resource_type, resource_key) VALUES (?, ?)`,
      [resource.resourceType, resource.resourceKey]
    );
    await connection.execute(
      `SELECT resource_type FROM booking_resource_locks WHERE resource_type = ? AND resource_key = ? FOR UPDATE`,
      [resource.resourceType, resource.resourceKey]
    );
  }
}

export async function detectBookingConflicts(connection, { productId, startDate, endDate, partySize, resources = [], excludeBookingId = null }) {
  const conflicts = [];
  const [productRows] = await connection.execute(
    'SELECT max_capacity AS maxCapacity FROM tour_products WHERE id = ? LIMIT 1 FOR UPDATE',
    [productId]
  );
  await lockResourceKeys(connection, resources);
  const maxCapacity = productRows[0]?.maxCapacity == null ? null : Number(productRows[0].maxCapacity);
  if (maxCapacity !== null) {
    const [reservedRows] = await connection.execute(
      `SELECT COALESCE(SUM(b.party_size), 0) AS reserved
         FROM bookings b
        WHERE b.product_id = ?
          AND ${activeOverlapSql('b')}
          AND b.start_date < ? AND b.end_date > ?
          AND (? IS NULL OR b.id <> ?)`,
      [productId, endDate, startDate, excludeBookingId, excludeBookingId]
    );
    const reserved = Number(reservedRows[0]?.reserved || 0);
    if (reserved + partySize > maxCapacity) {
      conflicts.push({ type: 'capacity', resourceKey: String(productId), capacity: maxCapacity, reserved, requested: partySize });
    }
  }

  for (const resource of resources) {
    const [rows] = await connection.execute(
      `SELECT b.public_id AS bookingPublicId, b.status, b.start_date AS startDate, b.end_date AS endDate,
              br.starts_at_utc AS startsAtUtc, br.ends_at_utc AS endsAtUtc
         FROM booking_resources br
         JOIN bookings b ON b.id = br.booking_id
        WHERE br.resource_type = ? AND br.resource_key = ?
          AND ${activeOverlapSql('b')}
          AND b.start_date < ? AND b.end_date > ?
          AND (br.starts_at_utc IS NULL OR ? IS NULL OR (br.starts_at_utc < ? AND br.ends_at_utc > ?))
          AND (? IS NULL OR b.id <> ?)
        ORDER BY b.start_date ASC, b.id ASC
        LIMIT 10 FOR UPDATE`,
      [
        resource.resourceType,
        resource.resourceKey,
        endDate,
        startDate,
        resource.startsAtUtc,
        resource.endsAtUtc,
        resource.startsAtUtc,
        excludeBookingId,
        excludeBookingId,
      ]
    );
    for (const row of rows) {
      conflicts.push({
        type: 'resource',
        resourceType: resource.resourceType,
        resourceKey: resource.resourceKey,
        bookingPublicId: row.bookingPublicId,
        status: row.status,
        startDate: row.startDate,
        endDate: row.endDate,
        startsAtUtc: row.startsAtUtc,
        endsAtUtc: row.endsAtUtc,
      });
    }
  }
  return conflicts;
}

function conflictError(conflicts) {
  const error = new Error('Booking conflicts must be resolved before saving.');
  error.code = 'CONFLICT';
  error.conflicts = conflicts;
  return error;
}

function defaultHoldExpiry(status, value) {
  if (status !== 'provisional' || value) return value;
  return new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().replace('Z', '');
}

export async function createBooking(input, { staticTour, actor = null, overrideReason = '' } = {}) {
  const validation = validateBookingInput(input);
  if (validation.errors.length) return { error: 'Validation failed.', details: validation.errors };
  const value = validation.value;
  if (!staticTour || staticTour.id !== value.staticTourId) return { error: 'The selected tour product is not available.' };
  const overrideErrors = [];
  addLengthError(overrideErrors, overrideReason, 1000, 'Conflict override reason');
  if (overrideErrors.length) return { error: 'Validation failed.', details: overrideErrors };
  const fingerprint = value.idempotencyKey ? bookingFingerprint(value) : null;

  try {
    return await withTransaction(async (connection) => {
      if (value.idempotencyKey) {
        const [existing] = await connection.execute('SELECT public_id AS publicId, idempotency_fingerprint AS idempotencyFingerprint FROM bookings WHERE idempotency_key = ? LIMIT 1 FOR UPDATE', [value.idempotencyKey]);
        if (existing.length) {
          if (existing[0].idempotencyFingerprint !== fingerprint) throw idempotencyConflictError();
          return { created: false, duplicate: true, publicId: existing[0].publicId };
        }
      }

      const product = await ensureTourProduct(connection, staticTour, actor?.id || null);
      if (!product?.active) return { error: 'The selected tour product is inactive.' };
      if (product.maxCapacity !== null && value.partySize > product.maxCapacity) {
        return { error: 'Validation failed.', details: [`Party size cannot exceed this tour product maximum of ${product.maxCapacity}.`] };
      }

      const customerId = await resolveForeignKey(connection, 'customers', value.customerPublicId, 'Customer');
      const leadId = await resolveForeignKey(connection, 'leads', value.leadPublicId, 'Lead');
      const holdExpiresAtUtc = defaultHoldExpiry(value.status, value.holdExpiresAtUtc);
      const conflicts = BLOCKING_BOOKING_STATUSES.includes(value.status)
        ? await detectBookingConflicts(connection, { productId: product.id, startDate: value.startDate, endDate: value.endDate, partySize: value.partySize, resources: value.resources })
        : [];
      const override = clean(overrideReason);
      if (conflicts.length && !override) throw conflictError(conflicts);

      const bookingPublicId = publicId();
      const [result] = await connection.execute(
        `INSERT INTO bookings
         (public_id, product_id, customer_id, lead_id, status, start_date, end_date, timezone,
          party_size, currency, quoted_total, pickup_location, dropoff_location,
          pickup_at_utc, dropoff_at_utc, hold_expires_at_utc, notes, idempotency_key,
          idempotency_fingerprint, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [bookingPublicId, product.id, customerId, leadId, value.status, value.startDate, value.endDate, value.timezone,
          value.partySize, value.currency, value.quotedTotal, value.pickupLocation, value.dropoffLocation,
          value.pickupAtUtc, value.dropoffAtUtc, holdExpiresAtUtc, value.notes, value.idempotencyKey,
          fingerprint, actor?.id || null, actor?.id || null]
      );
      await insertTravelers(connection, result.insertId, value.travelers);
      await insertResources(connection, result.insertId, value.resources);
      await connection.execute(
        `INSERT INTO booking_status_history
         (booking_id, from_status, to_status, reason, actor_user_id, actor_username)
         VALUES (?, NULL, ?, ?, ?, ?)`,
        [result.insertId, value.status, override || null, actor?.id || null, actor?.username || null]
      );
      await insertAudit(connection, actor, 'booking.created', 'booking', bookingPublicId, {
        status: value.status,
        staticTourId: value.staticTourId,
        overrideApplied: Boolean(conflicts.length),
        overrideReason: override || null,
        conflicts,
      });
      return { created: true, duplicate: false, publicId: bookingPublicId, conflicts, overrideApplied: Boolean(conflicts.length) };
    });
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY' && value.idempotencyKey) {
      const existing = await query('SELECT public_id AS publicId, idempotency_fingerprint AS idempotencyFingerprint FROM bookings WHERE idempotency_key = ? LIMIT 1', [value.idempotencyKey]);
      if (existing.length) {
        if (existing[0].idempotencyFingerprint !== fingerprint) throw idempotencyConflictError();
        return { created: false, duplicate: true, publicId: existing[0].publicId };
      }
    }
    throw error;
  }
}

export async function updateBookingStatus(publicIdValue, nextStatus, { actor = null, reason = '', overrideReason = '' } = {}) {
  const errors = [];
  addLengthError(errors, nextStatus, 24, 'Booking status');
  addLengthError(errors, reason, 1000, 'Status reason');
  addLengthError(errors, overrideReason, 1000, 'Conflict override reason');
  const status = clean(nextStatus).toLowerCase();
  if (!BOOKING_STATUSES.includes(status)) errors.push('Booking status is invalid.');
  if (errors.length) return { error: 'Validation failed.', details: errors };

  return withTransaction(async (connection) => {
    const prepared = await prepareBookingMutation(connection, publicIdValue);
    if (!prepared) return null;
    const { booking, resources } = prepared;
    if (!booking) return null;
    if (!canTransitionBookingStatus(booking.status, status)) return { error: `Cannot move a ${booking.status} booking to ${status}.` };
    if (booking.status === status) return { changed: false, status };
    if (booking.status === 'provisional' && status === 'confirmed' && booking.holdExpired) {
      return { error: 'This provisional hold has expired and cannot be confirmed.' };
    }
    const conflicts = BLOCKING_BOOKING_STATUSES.includes(status)
      ? await detectBookingConflicts(connection, { productId: booking.productId, startDate: booking.startDate, endDate: booking.endDate, partySize: Number(booking.partySize), resources, excludeBookingId: booking.id })
      : [];
    const override = clean(overrideReason);
    if (conflicts.length && !override) throw conflictError(conflicts);
    const cleanReason = clean(reason);
    if (status === 'cancelled' && !cleanReason && !override) return { error: 'A cancellation reason is required.' };
    await connection.execute('UPDATE bookings SET status = ?, hold_expires_at_utc = CASE WHEN ? <> \'provisional\' THEN NULL ELSE hold_expires_at_utc END, updated_by = ? WHERE id = ?', [status, status, actor?.id || null, booking.id]);
    await connection.execute(
      `INSERT INTO booking_status_history
       (booking_id, from_status, to_status, reason, actor_user_id, actor_username)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [booking.id, booking.status, status, cleanReason || override || null, actor?.id || null, actor?.username || null]
    );
    await insertAudit(connection, actor, 'booking.status_changed', 'booking', booking.publicId, {
      fromStatus: booking.status,
      toStatus: status,
      overrideApplied: Boolean(conflicts.length),
      overrideReason: override || null,
      conflicts,
      reason: cleanReason || null,
    });
    return { changed: true, status, conflicts, overrideApplied: Boolean(conflicts.length) };
  });
}

export async function replaceBookingResources(publicIdValue, rawResources, { actor = null, overrideReason = '' } = {}) {
  const validation = validateBookingResourcesInput(rawResources);
  const errors = [...validation.errors];
  addLengthError(errors, overrideReason, 1000, 'Conflict override reason');
  if (errors.length) return { error: 'Validation failed.', details: errors };
  return withTransaction(async (connection) => {
    const prepared = await prepareBookingMutation(connection, publicIdValue, validation.resources);
    if (!prepared) return null;
    const { booking, resources: previousResources } = prepared;
    if (!booking) return null;
    if (booking.status === 'cancelled' || booking.status === 'completed') {
      return { error: `Cannot replace resources on a ${booking.status} booking.` };
    }
    if (booking.status === 'provisional' && booking.holdExpired) {
      return { error: 'This provisional hold has expired and cannot be modified.' };
    }
    const resources = validation.resources;
    const conflicts = BLOCKING_BOOKING_STATUSES.includes(booking.status)
      ? await detectBookingConflicts(connection, { productId: booking.productId, startDate: booking.startDate, endDate: booking.endDate, partySize: Number(booking.partySize), resources, excludeBookingId: booking.id })
      : [];
    const override = clean(overrideReason);
    if (conflicts.length && !override) throw conflictError(conflicts);
    await connection.execute('DELETE FROM booking_resources WHERE booking_id = ?', [booking.id]);
    await insertResources(connection, booking.id, resources);
    await connection.execute('UPDATE bookings SET updated_by = ? WHERE id = ?', [actor?.id || null, booking.id]);
    await insertAudit(connection, actor, 'booking.resources_replaced', 'booking', booking.publicId, {
      before: previousResources,
      after: resources,
      overrideApplied: Boolean(conflicts.length),
      overrideReason: override || null,
      conflicts,
    });
    return { changed: true, conflicts, overrideApplied: Boolean(conflicts.length) };
  });
}

function listValidationError(details) {
  const error = new Error('Booking filters are invalid.');
  error.code = 'VALIDATION';
  error.details = details;
  return error;
}

function positiveIntegerFilter(value, label, maximum, errors) {
  if (value === '' || value === null || value === undefined) return null;
  if (Array.isArray(value) || (typeof value !== 'string' && typeof value !== 'number')) {
    errors.push(`${label} must be a positive integer.`);
    return null;
  }
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    errors.push(`${label} must be a positive integer.`);
    return null;
  }
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number < 1 || (maximum && number > maximum)) {
    errors.push(`${label} must be between 1 and ${maximum}.`);
    return null;
  }
  return number;
}

function filterText(value, label, maxLength, errors) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    errors.push(`${label} must be a string.`);
    return '';
  }
  addLengthError(errors, value, maxLength, label);
  return clean(value);
}

function filterDate(value, label, errors) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    errors.push(`${label} must be a string in YYYY-MM-DD format.`);
    return '';
  }
  const date = clean(value);
  if (!isValidDateOnly(date)) errors.push(`${label} must use a valid YYYY-MM-DD date.`);
  return date;
}

export function validateBookingListFilters(filters = {}) {
  const errors = [];
  const from = filterDate(filters.from, 'From date', errors);
  const to = filterDate(filters.to, 'To date', errors);
  if (isValidDateOnly(from) && isValidDateOnly(to) && to <= from) errors.push('To date must be after the from date.');

  const status = filterText(filters.status, 'Booking status filter', 24, errors).toLowerCase();
  if (status && !BOOKING_STATUSES.includes(status)) errors.push('Booking status filter is invalid.');

  const staticTourId = filterText(filters.staticTourId, 'Tour product id filter', 120, errors);

  const resourceType = filterText(filters.resourceType, 'Resource type filter', 24, errors).toLowerCase();
  if (resourceType && !RESOURCE_TYPES.includes(resourceType)) errors.push('Resource type filter is invalid.');
  const resourceKey = filterText(filters.resourceKey, 'Resource key filter', 120, errors);
  if (resourceKey && !resourceType) errors.push('Resource type filter is required when resource key is provided.');

  const page = positiveIntegerFilter(filters.page, 'Page', MAX_BOOKING_PAGE, errors);
  const pageSize = positiveIntegerFilter(filters.pageSize, 'Page size', 100, errors);
  if (errors.length) throw listValidationError(errors);
  return {
    from,
    to,
    status,
    staticTourId,
    resourceType,
    resourceKey,
    page: page || 1,
    pageSize: pageSize || 50,
  };
}

function listFilters(filters = {}) {
  const normalized = validateBookingListFilters(filters);
  const where = [];
  const values = [];
  if (normalized.from) { where.push('b.end_date > ?'); values.push(normalized.from); }
  if (normalized.to) { where.push('b.start_date < ?'); values.push(normalized.to); }
  if (normalized.status) { where.push('b.status = ?'); values.push(normalized.status); }
  if (normalized.staticTourId) { where.push('p.static_tour_id = ?'); values.push(normalized.staticTourId); }
  if (normalized.resourceType) {
    where.push('EXISTS (SELECT 1 FROM booking_resources filter_br WHERE filter_br.booking_id = b.id AND filter_br.resource_type = ?' + (normalized.resourceKey ? ' AND filter_br.resource_key = ?' : '') + ')');
    values.push(normalized.resourceType);
    if (normalized.resourceKey) values.push(normalized.resourceKey);
  }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', values, normalized };
}

export async function listBookings(filters = {}) {
  const { clause, values, normalized } = listFilters(filters);
  const rows = await query(
    `SELECT b.public_id AS publicId, b.status,
            DATE_FORMAT(b.start_date, '%Y-%m-%d') AS startDate,
            DATE_FORMAT(b.end_date, '%Y-%m-%d') AS endDate,
            b.timezone, b.party_size AS partySize, b.currency, b.quoted_total AS quotedTotal,
            b.pickup_location AS pickupLocation, b.dropoff_location AS dropoffLocation,
            b.pickup_at_utc AS pickupAtUtc, b.dropoff_at_utc AS dropoffAtUtc,
            b.hold_expires_at_utc AS holdExpiresAtUtc,
            (b.status = 'provisional' AND b.hold_expires_at_utc IS NOT NULL AND b.hold_expires_at_utc <= UTC_TIMESTAMP(6)) AS holdExpired,
            b.notes,
            p.public_id AS productPublicId, p.static_tour_id AS staticTourId,
            c.public_id AS customerPublicId, c.full_name AS customerName,
            l.public_id AS leadPublicId,
            b.created_at AS createdAt, b.updated_at AS updatedAt
       FROM bookings b
       JOIN tour_products p ON p.id = b.product_id
       LEFT JOIN customers c ON c.id = b.customer_id
       LEFT JOIN leads l ON l.id = b.lead_id
       ${clause}
      ORDER BY b.start_date ASC, b.created_at DESC
      LIMIT ? OFFSET ?`, [...values, normalized.pageSize, (normalized.page - 1) * normalized.pageSize]
  );
  const countRows = await query(`SELECT COUNT(*) AS total FROM bookings b JOIN tour_products p ON p.id = b.product_id ${clause}`, values);
  return { bookings: rows, page: normalized.page, pageSize: normalized.pageSize, total: Number(countRows[0]?.total || 0), statuses: BOOKING_STATUSES };
}

export async function getBooking(publicIdValue) {
  const rows = await query(
    `SELECT b.id, b.public_id AS publicId, b.status,
            DATE_FORMAT(b.start_date, '%Y-%m-%d') AS startDate,
            DATE_FORMAT(b.end_date, '%Y-%m-%d') AS endDate,
            b.timezone, b.party_size AS partySize, b.currency, b.quoted_total AS quotedTotal,
            b.pickup_location AS pickupLocation, b.dropoff_location AS dropoffLocation,
            b.pickup_at_utc AS pickupAtUtc, b.dropoff_at_utc AS dropoffAtUtc,
            b.hold_expires_at_utc AS holdExpiresAtUtc,
            (b.status = 'provisional' AND b.hold_expires_at_utc IS NOT NULL AND b.hold_expires_at_utc <= UTC_TIMESTAMP(6)) AS holdExpired,
            b.notes,
            p.public_id AS productPublicId, p.static_tour_id AS staticTourId,
            c.public_id AS customerPublicId, c.full_name AS customerName,
            l.public_id AS leadPublicId, b.created_at AS createdAt, b.updated_at AS updatedAt
       FROM bookings b JOIN tour_products p ON p.id = b.product_id
       LEFT JOIN customers c ON c.id = b.customer_id
       LEFT JOIN leads l ON l.id = b.lead_id
      WHERE b.public_id = ? LIMIT 1`, [publicIdValue]
  );
  if (!rows.length) return null;
  const [travelers, resources, history] = await Promise.all([
    query(`SELECT public_id AS publicId, full_name AS fullName, email, phone, age, is_primary AS isPrimary, notes FROM booking_travelers WHERE booking_id = ? ORDER BY is_primary DESC, id ASC`, [rows[0].id]),
    query(`SELECT resource_type AS resourceType, resource_key AS resourceKey, starts_at_utc AS startsAtUtc, ends_at_utc AS endsAtUtc, notes FROM booking_resources WHERE booking_id = ? ORDER BY id ASC`, [rows[0].id]),
    query(`SELECT from_status AS fromStatus, to_status AS toStatus, reason, actor_username AS actorUsername, created_at AS createdAt FROM booking_status_history WHERE booking_id = ? ORDER BY created_at DESC, id DESC`, [rows[0].id]),
  ]);
  const booking = { ...rows[0] };
  delete booking.id;
  return { booking, travelers, resources, history };
}

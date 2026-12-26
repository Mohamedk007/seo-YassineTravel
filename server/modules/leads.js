import crypto from 'node:crypto';
import { withTransaction } from '../db.js';

const MAX = {
  name: 160,
  email: 254,
  phone: 40,
  message: 10000,
  dates: 120,
};

function clean(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function optionalDate(value) {
  const normalized = clean(value, 30);
  return normalized && /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null;
}

function publicId() {
  return crypto.randomBytes(16).toString('hex');
}

function dedupeKey(payload, idempotencyKey) {
  return crypto.createHash('sha256').update(`${idempotencyKey}:${JSON.stringify(payload)}`).digest('hex');
}

export function validateLead(body = {}) {
  const name = clean(body.name, MAX.name);
  const email = clean(body.email, MAX.email).toLowerCase();
  const phone = clean(body.phone, MAX.phone);
  const dates = clean(body.dates, MAX.dates);
  const message = clean(body.message, MAX.message);
  const locale = body.locale === 'fr' ? 'fr' : 'en';
  const errors = [];

  if (!name) errors.push('Name is required.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('A valid email is required.');
  if (body.website) errors.push('Spam check failed.');
  if (body.passengers !== undefined && body.passengers !== '' && (!Number.isInteger(Number(body.passengers)) || Number(body.passengers) < 1 || Number(body.passengers) > 200)) {
    errors.push('Passenger count is invalid.');
  }
  if (body.consent !== true) errors.push('Consent is required.');

  return {
    errors,
    value: {
      name,
      email,
      phone: phone || null,
      dates: dates || null,
      message: message || null,
      locale,
      passengers: body.passengers === '' || body.passengers === undefined ? null : Number(body.passengers),
      landingPath: clean(body.landingPath, 500) || null,
      referrer: clean(body.referrer, 500) || null,
      metadata: body.metadata && typeof body.metadata === 'object' ? body.metadata : null,
      consent: true,
    },
  };
}

export function validateTransfer(body = {}) {
  const lead = validateLead({ ...body, email: body.email || 'transfer-request@invalid.local' });
  const airportCode = clean(body.airportCode, 12).toUpperCase();
  const dropoff = clean(body.dropoff, 240);
  const flightNumber = clean(body.flightNumber, 40);
  const arrivalDate = optionalDate(body.arrivalDate);
  const arrivalTime = /^\d{2}:\d{2}$/.test(clean(body.arrivalTime, 10)) ? clean(body.arrivalTime, 10) : null;
  const passengers = Number(body.passengers);
  const errors = lead.errors.filter((error) => error !== 'A valid email is required.');
  if (!airportCode) errors.push('Airport is required.');
  if (!dropoff) errors.push('Drop-off location is required.');
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 200) errors.push('Passenger count is invalid.');
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(body.email, MAX.email))) errors.push('Email is invalid.');

  return {
    errors,
    value: {
      ...lead.value,
      email: clean(body.email, MAX.email).toLowerCase() || null,
      passengers,
      airportCode,
      arrivalDate,
      arrivalTime,
      flightNumber: flightNumber || null,
      dropoff,
    },
  };
}

export function validateNewsletter(body = {}) {
  const email = clean(body.email, MAX.email).toLowerCase();
  const errors = [];
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('A valid email is required.');
  if (body.consent !== true) errors.push('Consent is required.');
  if (body.website) errors.push('Spam check failed.');
  return { errors, value: { email, locale: body.locale === 'fr' ? 'fr' : 'en' } };
}

export async function createNewsletterSubscription(value, { idempotencyKey }) {
  const key = clean(idempotencyKey, 120) || crypto.randomUUID();
  return withTransaction(async (connection) => {
    const [existingEvent] = await connection.execute('SELECT id FROM notification_outbox WHERE idempotency_key = ? LIMIT 1', [key]);
    if (existingEvent.length) return { duplicate: true };
    const [existing] = await connection.execute('SELECT id FROM newsletter_subscribers WHERE email = ? LIMIT 1', [value.email]);
    await connection.execute(
      `INSERT INTO newsletter_subscribers (email, locale, source_path, consent_at)
       VALUES (?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE unsubscribed_at = NULL, locale = VALUES(locale), source_path = VALUES(source_path), consent_at = VALUES(consent_at)`,
      [value.email, value.locale, value.sourcePath || null]
    );
    const [subscribers] = await connection.execute('SELECT id FROM newsletter_subscribers WHERE email = ? LIMIT 1', [value.email]);
    const subscriberId = subscribers[0].id;
    await connection.execute(
      `INSERT INTO notification_outbox (event_type, lead_id, newsletter_subscriber_id, idempotency_key, payload_json)
       VALUES ('newsletter.subscribed', NULL, ?, ?, ?)`,
      [subscriberId, key, JSON.stringify({ source: 'newsletter', email: value.email, locale: value.locale })]
    );
    return { duplicate: Boolean(existing.length) };
  });
}

export async function createLead(value, { source, idempotencyKey }) {
  const key = dedupeKey(value, idempotencyKey);
  return withTransaction(async (connection) => {
    const [existing] = await connection.execute('SELECT id, public_id FROM leads WHERE dedupe_key = ? LIMIT 1', [key]);
    if (existing.length) return { id: existing[0].id, publicId: existing[0].public_id, duplicate: true };

    const [customer] = await connection.execute(
      'SELECT id FROM customers WHERE email = ? LIMIT 1',
      [value.email || null]
    );
    let customerId = customer[0]?.id || null;
    if (!customerId) {
      const customerPublicId = publicId();
      const [result] = await connection.execute(
        `INSERT INTO customers (public_id, full_name, email, phone, preferred_language, source, consent_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [customerPublicId, value.name, value.email, value.phone, value.locale, source]
      );
      customerId = result.insertId;
    }

    const leadPublicId = publicId();
    const [result] = await connection.execute(
      `INSERT INTO leads
       (public_id, customer_id, source, locale, full_name, email, phone, requested_dates,
        passengers, message, landing_path, referrer, metadata_json, consent_at, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
      [leadPublicId, customerId, source, value.locale, value.name, value.email, value.phone, value.dates,
        value.passengers, value.message, value.landingPath, value.referrer, value.metadata ? JSON.stringify(value.metadata) : null, key]
    );
    await connection.execute(
      'INSERT INTO lead_events (lead_id, event_type, to_status, actor) VALUES (?, ?, ?, ?)',
      [result.insertId, 'created', 'new', 'public']
    );
    await enqueueLeadNotification(connection, result.insertId, {
      publicId: leadPublicId,
      source,
      locale: value.locale,
      name: value.name,
      email: value.email,
      phone: value.phone,
      requestedDates: value.dates,
      passengers: value.passengers,
      message: value.message,
    });
    return { id: result.insertId, publicId: leadPublicId, duplicate: false };
  });
}

export async function createTransfer(value, { idempotencyKey }) {
  return withTransaction(async (connection) => {
    const lead = await createLeadOnConnection(connection, value, 'airport_transfer', idempotencyKey);
    if (lead.duplicate) return lead;
    await connection.execute(
      `INSERT INTO transfer_requests
       (lead_id, airport_code, arrival_date, arrival_time, flight_number, passenger_count, dropoff_location, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [lead.id, value.airportCode, value.arrivalDate, value.arrivalTime, value.flightNumber, value.passengers, value.dropoff, value.message]
    );
    return lead;
  });
}

async function createLeadOnConnection(connection, value, source, idempotencyKey) {
  const key = dedupeKey(value, idempotencyKey);
  const [existing] = await connection.execute('SELECT id, public_id FROM leads WHERE dedupe_key = ? LIMIT 1', [key]);
  if (existing.length) return { id: existing[0].id, publicId: existing[0].public_id, duplicate: true };
  const [customer] = await connection.execute('SELECT id FROM customers WHERE email = ? LIMIT 1', [value.email || null]);
  let customerId = customer[0]?.id || null;
  if (!customerId) {
    const [result] = await connection.execute(
      'INSERT INTO customers (public_id, full_name, email, phone, preferred_language, source, consent_at) VALUES (?, ?, ?, ?, ?, ?, NOW())',
      [publicId(), value.name, value.email, value.phone, value.locale, source]
    );
    customerId = result.insertId;
  }
  const leadPublicId = publicId();
  const [result] = await connection.execute(
    `INSERT INTO leads
     (public_id, customer_id, source, locale, full_name, email, phone, requested_dates,
      passengers, message, landing_path, referrer, metadata_json, consent_at, dedupe_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
    [leadPublicId, customerId, source, value.locale, value.name, value.email, value.phone, value.dates,
      value.passengers, value.message, value.landingPath, value.referrer, value.metadata ? JSON.stringify(value.metadata) : null, key]
  );
  await connection.execute('INSERT INTO lead_events (lead_id, event_type, to_status, actor) VALUES (?, ?, ?, ?)', [result.insertId, 'created', 'new', 'public']);
  await enqueueLeadNotification(connection, result.insertId, {
    publicId: leadPublicId,
    source,
    locale: value.locale,
    name: value.name,
    email: value.email,
    phone: value.phone,
    requestedDates: value.dates,
    passengers: value.passengers,
    message: value.message,
    ...(source === 'airport_transfer' ? {
      airportCode: value.airportCode,
      arrivalDate: value.arrivalDate,
      arrivalTime: value.arrivalTime,
      flightNumber: value.flightNumber,
      dropoff: value.dropoff,
    } : {}),
  });
  return { id: result.insertId, publicId: leadPublicId, duplicate: false };
}

async function enqueueLeadNotification(connection, leadId, payload) {
  await connection.execute(
    'INSERT INTO notification_outbox (event_type, lead_id, payload_json) VALUES (?, ?, ?)',
    ['lead.created', leadId, JSON.stringify(payload)]
  );
}

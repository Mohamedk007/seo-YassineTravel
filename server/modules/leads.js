import crypto from 'node:crypto';
import { withTransaction } from '../db.js';
import { calculateProforma } from './proformas.js';

const MAX = { name: 160, email: 254, phone: 40, message: 10000, dates: 120 };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value, maxLength) { return typeof value === 'string' ? value.trim().slice(0, maxLength) : ''; }
function optionalDate(value) { const normalized = clean(value, 30); return normalized && /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : null; }
function publicId() { return crypto.randomBytes(16).toString('hex'); }
function dedupeKey(payload, idempotencyKey) { return crypto.createHash('sha256').update(`${idempotencyKey}:${JSON.stringify(payload)}`).digest('hex'); }
function validationError(message) { const error = new Error(message); error.code = 'VALIDATION'; error.details = [message]; return error; }

export function validateLead(body = {}) {
  const name = clean(body.name, MAX.name), email = clean(body.email, MAX.email).toLowerCase();
  const phone = clean(body.phone, MAX.phone), dates = clean(body.dates, MAX.dates), message = clean(body.message, MAX.message);
  const locale = body.locale === 'fr' ? 'fr' : 'en';
  const errors = [];
  if (!name) errors.push('Name is required.');
  if (!email || !EMAIL.test(email)) errors.push('A valid email is required.');
  if (body.website) errors.push('Spam check failed.');
  if (body.passengers !== undefined && body.passengers !== '' && (!Number.isInteger(Number(body.passengers)) || Number(body.passengers) < 1 || Number(body.passengers) > 200)) errors.push('Passenger count is invalid.');
  if (body.consent !== true) errors.push('Consent is required.');
  const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata) ? body.metadata : {};
  return { errors, value: { name, email, phone: phone || null, dates: dates || null, message: message || null, locale, passengers: body.passengers === '' || body.passengers === undefined ? null : Number(body.passengers), landingPath: clean(body.landingPath, 500) || null, referrer: clean(body.referrer, 500) || null, metadata, consent: true } };
}

export function validateTransfer(body = {}) {
  const lead = validateLead({ ...body, email: body.email || 'transfer-request@invalid.local' });
  const airportCode = clean(body.airportCode, 12).toUpperCase(), dropoff = clean(body.dropoff, 240), flightNumber = clean(body.flightNumber, 40);
  const arrivalDate = optionalDate(body.arrivalDate), arrivalTime = /^\d{2}:\d{2}$/.test(clean(body.arrivalTime, 10)) ? clean(body.arrivalTime, 10) : null;
  const passengers = Number(body.passengers), errors = lead.errors.filter((error) => error !== 'A valid email is required.');
  if (!airportCode) errors.push('Airport is required.');
  if (!dropoff) errors.push('Drop-off location is required.');
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 200) errors.push('Passenger count is invalid.');
  if (body.email && !EMAIL.test(clean(body.email, MAX.email))) errors.push('Email is invalid.');
  return { errors, value: { ...lead.value, email: clean(body.email, MAX.email).toLowerCase() || null, passengers, airportCode, arrivalDate, arrivalTime, flightNumber: flightNumber || null, dropoff } };
}

export function validateNewsletter(body = {}) {
  const email = clean(body.email, MAX.email).toLowerCase(), errors = [];
  if (!email || !EMAIL.test(email)) errors.push('A valid email is required.');
  if (body.consent !== true) errors.push('Consent is required.');
  if (body.website) errors.push('Spam check failed.');
  return { errors, value: { email, locale: body.locale === 'fr' ? 'fr' : 'en', sourcePath: clean(body.sourcePath, 500) || null } };
}

export async function createNewsletterSubscription(value, { idempotencyKey }) {
  const key = clean(idempotencyKey, 120) || crypto.randomUUID();
  return withTransaction(async (connection) => {
    const [existingEvent] = await connection.execute('SELECT id FROM notification_outbox WHERE idempotency_key = ? LIMIT 1', [key]);
    if (existingEvent.length) return { duplicate: true };
    const [existing] = await connection.execute('SELECT id FROM newsletter_subscribers WHERE email = ? LIMIT 1', [value.email]);
    await connection.execute(`INSERT INTO newsletter_subscribers (email, locale, source_path, consent_at) VALUES (?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE unsubscribed_at = NULL, locale = VALUES(locale), source_path = VALUES(source_path), consent_at = VALUES(consent_at)`, [value.email, value.locale, value.sourcePath || null]);
    const [subscribers] = await connection.execute('SELECT id FROM newsletter_subscribers WHERE email = ? LIMIT 1', [value.email]);
    await connection.execute('INSERT INTO notification_outbox (event_type, lead_id, newsletter_subscriber_id, idempotency_key, payload_json) VALUES (\'newsletter.subscribed\', NULL, ?, ?, ?)', [subscribers[0].id, key, JSON.stringify({ source: 'newsletter', email: value.email, locale: value.locale })]);
    return { duplicate: Boolean(existing.length) };
  });
}

function yearNow() { return new Date().getUTCFullYear(); }

async function nextEnquiryReference(connection) {
  const year = yearNow();
  await connection.execute('INSERT IGNORE INTO enquiry_counters (enquiry_year, last_number) VALUES (?, 0)', [year]);
  const [rows] = await connection.execute('SELECT last_number FROM enquiry_counters WHERE enquiry_year = ? FOR UPDATE', [year]);
  const next = BigInt(rows[0].last_number) + 1n;
  await connection.execute('UPDATE enquiry_counters SET last_number = ? WHERE enquiry_year = ?', [next.toString(), year]);
  return `ENQ-${year}-${next.toString().padStart(6, '0')}`;
}

async function matchOrCreateCustomer(connection, value, source) {
  const [matches] = await connection.execute('SELECT id FROM customers WHERE (email IS NOT NULL AND email = ?) OR (phone IS NOT NULL AND ? IS NOT NULL AND phone = ?) ORDER BY CASE WHEN email = ? THEN 0 ELSE 1 END, id LIMIT 1', [value.email || null, value.phone || null, value.phone || null, value.email || null]);
  if (matches.length) return matches[0].id;
  const [created] = await connection.execute('INSERT INTO customers (public_id, full_name, email, phone, preferred_language, source, consent_at) VALUES (?, ?, ?, ?, ?, ?, NOW())', [crypto.randomBytes(13).toString('hex'), value.name, value.email, value.phone, value.locale, source]);
  return created.insertId;
}

function trustedLines(value, source) {
  const tourId = typeof value.metadata?.tourId === 'string' ? value.metadata.tourId.trim().slice(0, 120) : '';
  const title = typeof value.metadata?.tourTitle === 'string' ? value.metadata.tourTitle.trim().slice(0, 200) : '';
  // Public requests never supply a price. The draft carries a zero-valued review line
  // so staff can complete pricing before validation; this is not a quote to the guest.
  const description = tourId ? `Tour request: ${title || tourId}` : source === 'airport_transfer' ? `Airport transfer request: ${value.airportCode} to ${value.dropoff}` : 'Travel request — staff pricing required';
  return [{ description, quantity: '1', unitPriceHtMad: '0', vatRate: '0' }];
}

async function createRequestOnConnection(connection, value, { source, idempotencyKey }) {
  const key = dedupeKey(value, idempotencyKey);
  const [existing] = await connection.execute('SELECT id, public_id, enquiry_reference FROM leads WHERE dedupe_key = ? LIMIT 1', [key]);
  if (existing.length) {
    const [linked] = await connection.execute('SELECT public_id FROM proformas WHERE lead_id = ? LIMIT 1', [existing[0].id]);
    return { id: existing[0].id, publicId: existing[0].public_id, reference: existing[0].enquiry_reference, proformaPublicId: linked[0]?.public_id || null, duplicate: true };
  }

  const customerId = await matchOrCreateCustomer(connection, value, source);
  const reference = await nextEnquiryReference(connection);
  const leadPublicId = publicId();
  const [leadResult] = await connection.execute(`INSERT INTO leads (public_id, enquiry_reference, customer_id, source, locale, full_name, email, phone, requested_dates, passengers, message, landing_path, referrer, metadata_json, consent_at, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`, [leadPublicId, reference, customerId, source, value.locale, value.name, value.email, value.phone, value.dates, value.passengers, value.message, value.landingPath, value.referrer, JSON.stringify(value.metadata || {}), key]);
  await connection.execute('INSERT INTO lead_events (lead_id, event_type, to_status, actor) VALUES (?, ?, ?, ?)', [leadResult.insertId, 'created', 'new', 'public']);

  const calculated = calculateProforma(trustedLines(value, source));
  const proformaPublicId = publicId();
  const [proforma] = await connection.execute(`INSERT INTO proformas (public_id, proforma_number, customer_id, lead_id, status, currency, subtotal_mad, tax_total_mad, total_mad) VALUES (?, NULL, ?, ?, 'draft', 'MAD', ?, ?, ?)`, [proformaPublicId, customerId, leadResult.insertId, calculated.subtotalMad, calculated.taxTotalMad, calculated.totalMad]);
  for (const [sortOrder, line] of calculated.lines.entries()) {
    await connection.execute('INSERT INTO proforma_lines (public_id, proforma_id, description, quantity, unit_price_ht_mad, vat_rate, line_subtotal_mad, line_tax_mad, line_total_mad, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [publicId(), proforma.insertId, line.description, line.quantity, line.unitPriceHtMad, line.vatRate, line.lineSubtotalMad, line.lineTaxMad, line.lineTotalMad, sortOrder]);
  }
  await connection.execute('INSERT INTO notification_outbox (event_type, lead_id, idempotency_key, payload_json) VALUES (?, ?, ?, ?)', ['lead.created', leadResult.insertId, key, JSON.stringify({ enquiryReference: reference, publicId: leadPublicId, proformaPublicId, source, locale: value.locale, name: value.name, email: value.email, phone: value.phone, requestedDates: value.dates, passengers: value.passengers, message: value.message, tourId: typeof value.metadata?.tourId === 'string' ? value.metadata.tourId.trim().slice(0, 120) : null, tourTitle: typeof value.metadata?.tourTitle === 'string' ? value.metadata.tourTitle.trim().slice(0, 200) : null, serviceDescription: trustedLines(value, source)[0].description, ...(source === 'airport_transfer' ? { airportCode: value.airportCode, arrivalDate: value.arrivalDate, arrivalTime: value.arrivalTime, flightNumber: value.flightNumber, dropoff: value.dropoff } : {}) })]);
  return { id: leadResult.insertId, publicId: leadPublicId, reference, proformaPublicId, duplicate: false };
}

export async function createLead(value, options) { return withTransaction((connection) => createRequestOnConnection(connection, value, { ...options, source: options.source || 'quote' })); }

export async function createWhatsAppClick({ locale = 'en', landingPath = null, message = null, referrer = null }) {
  return withTransaction(async (connection) => {
    const reference = await nextEnquiryReference(connection);
    const leadPublicId = publicId();
    const requestMessage = typeof message === 'string' ? message.trim().slice(0, MAX.message) || null : null;
    const metadata = {
      channel: 'whatsapp',
      event: 'click',
    };
    const [result] = await connection.execute(`INSERT INTO leads (public_id, enquiry_reference, customer_id, source, locale, full_name, email, phone, requested_dates, passengers, message, landing_path, referrer, metadata_json, consent_at, dedupe_key) VALUES (?, ?, NULL, 'whatsapp_click', ?, 'WhatsApp contact click', NULL, NULL, NULL, NULL, ?, ?, ?, ?, NULL, NULL)`, [leadPublicId, reference, locale === 'fr' ? 'fr' : 'en', requestMessage, typeof landingPath === 'string' ? landingPath.slice(0, 500) : null, typeof referrer === 'string' ? referrer.slice(0, 500) : null, JSON.stringify(metadata)]);
    await connection.execute('INSERT INTO lead_events (lead_id, event_type, to_status, actor) VALUES (?, ?, ?, ?)', [result.insertId, 'created', 'new', 'public']);
    return { publicId: leadPublicId, reference };
  });
}

export async function createTransfer(value, { idempotencyKey }) {
  return withTransaction(async (connection) => {
    const result = await createRequestOnConnection(connection, value, { source: 'airport_transfer', idempotencyKey });
    if (!result.duplicate) await connection.execute('INSERT INTO transfer_requests (lead_id, airport_code, arrival_date, arrival_time, flight_number, passenger_count, dropoff_location, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [result.id, value.airportCode, value.arrivalDate, value.arrivalTime, value.flightNumber, value.passengers, value.dropoff, value.message]);
    return result;
  });
}

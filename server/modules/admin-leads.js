import crypto from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { calculateProforma } from './proformas.js';

const STATUSES = ['new', 'contacted', 'quoted', 'awaiting_payment', 'confirmed', 'cancelled', 'completed'];
const LEGACY_STATUSES = ['qualified', 'booked', 'closed', 'lost'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value, max = 5000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function publicId() {
  return crypto.randomBytes(16).toString('hex');
}

function customerPublicId() {
  return crypto.randomBytes(13).toString('hex');
}

function validationError(message) {
  const error = new Error(message);
  error.code = 'VALIDATION';
  error.details = [message];
  return error;
}

function validServiceDate(value) {
  const date = clean(value, 20);
  if (!date) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : date;
}

function serviceDateFromLead(lead, transfer) {
  return validServiceDate(transfer?.arrivalDate) || validServiceDate(lead.requestedDates?.match(/\d{4}-\d{2}-\d{2}/)?.[0]);
}

function leadServiceDescription(lead, transfer) {
  let metadata = {};
  try {
    metadata = typeof lead.metadata === 'string' ? JSON.parse(lead.metadata) : (lead.metadata || {});
  } catch { metadata = {}; }
  const tourId = typeof metadata.tourId === 'string' ? metadata.tourId.trim().slice(0, 120) : '';
  const tourTitle = typeof metadata.tourTitle === 'string' ? metadata.tourTitle.trim().slice(0, 200) : '';
  if (tourId) return `Tour request: ${tourTitle || tourId}`;
  if (lead.source === 'airport_transfer') return `Airport transfer request: ${transfer?.airportCode || 'Airport'} to ${transfer?.dropoff || 'destination'}`;
  return lead.message ? `Travel request: ${lead.message.slice(0, 430)}` : 'Travel request — staff pricing required';
}

function normalizeLeadUpdate(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Lead data must be an object.');
  const fields = {
    fullName: clean(input.fullName ?? input.name, 160),
    email: clean(input.email, 254).toLowerCase(),
    phone: clean(input.phone, 40),
    requestedDates: clean(input.requestedDates ?? input.dates, 120),
    message: clean(input.message, 10000),
  };
  const errors = [];
  if (!fields.fullName) errors.push('Name is required.');
  if (fields.email && !EMAIL.test(fields.email)) errors.push('A valid email is required.');
  if (input.passengers !== undefined && input.passengers !== '' && (!Number.isInteger(Number(input.passengers)) || Number(input.passengers) < 1 || Number(input.passengers) > 200)) errors.push('Passenger count is invalid.');
  if (errors.length) throw validationError(errors.join(' '));
  fields.passengers = input.passengers === '' || input.passengers === undefined || input.passengers === null ? null : Number(input.passengers);
  return fields;
}

export { STATUSES };

export async function listLeads({ page = 1, pageSize = 25, status = '', search = '', source = '' } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const offset = (safePage - 1) * safePageSize;
  const where = ['l.deleted_at IS NULL'];
  const params = [];
  if (STATUSES.includes(status)) {
    where.push('l.status = ?');
    params.push(status);
  }
  if (source) {
    where.push('l.source = ?');
    params.push(clean(source, 40));
  }
  if (search) {
    const term = `%${clean(search, 160)}%`;
    where.push('(l.full_name LIKE ? OR l.email LIKE ? OR l.phone LIKE ? OR l.public_id LIKE ?)');
    params.push(term, term, term, term);
  }
  const clause = where.join(' AND ');
  const rows = await query(
    `SELECT l.id, l.public_id AS publicId, l.source, l.locale, l.status, l.full_name AS fullName,
            l.email, l.phone, l.requested_dates AS requestedDates, l.passengers, l.message,
            l.landing_path AS landingPath, l.created_at AS createdAt, l.updated_at AS updatedAt,
            l.assigned_to AS assignedTo, s.username AS assignedToName, s.role AS assignedToRole,
            p.public_id AS proformaPublicId, p.proforma_number AS proformaNumber,
            t.airport_code AS airportCode, t.arrival_date AS arrivalDate, t.arrival_time AS arrivalTime,
            t.flight_number AS flightNumber, t.dropoff_location AS dropoff
       FROM leads l
       LEFT JOIN transfer_requests t ON t.lead_id = l.id
      LEFT JOIN staff_users s ON s.id = l.assigned_to
      LEFT JOIN proformas p ON p.lead_id = l.id
      WHERE ${clause}
      ORDER BY l.created_at DESC
      LIMIT ? OFFSET ?`, [...params, safePageSize, offset]
  );
  const [count] = await query(`SELECT COUNT(*) AS total FROM leads l WHERE ${clause}`, params);
  return { leads: rows, page: safePage, pageSize: safePageSize, total: Number(count?.total || 0), statuses: STATUSES };
}

export async function getLead(publicId) {
  const rows = await query(
    `SELECT l.id, l.public_id AS publicId, l.source, l.locale, l.status, l.full_name AS fullName,
            l.email, l.phone, l.requested_dates AS requestedDates, l.passengers, l.message,
            l.landing_path AS landingPath, l.referrer, l.metadata_json AS metadata,
            l.consent_at AS consentAt, l.created_at AS createdAt, l.updated_at AS updatedAt,
            l.assigned_to AS assignedTo, s.username AS assignedToName, s.role AS assignedToRole,
            p.public_id AS proformaPublicId, p.proforma_number AS proformaNumber,
            c.public_id AS customerPublicId,
            t.airport_code AS airportCode, t.arrival_date AS arrivalDate, t.arrival_time AS arrivalTime,
            t.flight_number AS flightNumber, t.passenger_count AS passengerCount,
            t.dropoff_location AS dropoff, t.notes AS transferNotes
       FROM leads l LEFT JOIN transfer_requests t ON t.lead_id = l.id
       LEFT JOIN customers c ON c.id = l.customer_id
      LEFT JOIN staff_users s ON s.id = l.assigned_to
      LEFT JOIN proformas p ON p.lead_id = l.id
      WHERE l.public_id = ? AND l.deleted_at IS NULL LIMIT 1`, [publicId]
  );
  if (!rows.length) return null;
  const events = await query(
    `SELECT event_type AS eventType, from_status AS fromStatus, to_status AS toStatus,
            note, actor, created_at AS createdAt
       FROM lead_events WHERE lead_id = ? ORDER BY created_at DESC, id DESC`, [rows[0].id]
  );
  return { lead: rows[0], events };
}

async function ensureCompletionProforma(connection, lead, actorId) {
  let customerId = lead.customerId;
  if (!customerId) {
    const [createdCustomer] = await connection.execute(
      `INSERT INTO customers (public_id, full_name, email, phone, preferred_language, source, consent_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [customerPublicId(), lead.fullName, lead.email || null, lead.phone || null, lead.locale === 'fr' ? 'fr' : 'en', 'lead']
    );
    customerId = createdCustomer.insertId;
    await connection.execute('UPDATE leads SET customer_id = ? WHERE id = ?', [customerId, lead.id]);
  }

  const [transfers] = await connection.execute(
    `SELECT airport_code AS airportCode, arrival_date AS arrivalDate, dropoff_location AS dropoff
       FROM transfer_requests WHERE lead_id = ? LIMIT 1`, [lead.id]
  );
  const transfer = transfers[0] || null;
  const lineInput = {
    description: leadServiceDescription(lead, transfer),
    serviceDate: serviceDateFromLead(lead, transfer),
    quantity: '1',
    unitPriceHtMad: '0',
    vatRate: '0',
    directCostMad: '0',
    prestationStatus: 'planned',
  };
  const calculated = calculateProforma([lineInput]);
  const line = calculated.lines[0];

  const [proformas] = await connection.execute(
    'SELECT id, public_id AS publicId FROM proformas WHERE lead_id = ? FOR UPDATE', [lead.id]
  );
  let proformaId;
  let proformaPublicId;
  let created = false;
  if (proformas.length) {
    proformaId = proformas[0].id;
    proformaPublicId = proformas[0].publicId;
  } else {
    proformaPublicId = publicId();
    const [result] = await connection.execute(
      `INSERT INTO proformas
        (public_id, proforma_number, customer_id, lead_id, status, currency,
         subtotal_mad, tax_total_mad, total_mad, created_by, updated_by)
       VALUES (?, NULL, ?, ?, 'draft', 'MAD', ?, ?, ?, ?, ?)`,
      [proformaPublicId, customerId, lead.id, calculated.subtotalMad, calculated.taxTotalMad, calculated.totalMad, actorId || null, actorId || null]
    );
    proformaId = result.insertId;
    created = true;
  }

  const [lines] = await connection.execute(
    `SELECT public_id AS publicId, DATE_FORMAT(service_date, '%Y-%m-%d') AS serviceDate
       FROM proforma_lines WHERE proforma_id = ? ORDER BY sort_order, id LIMIT 1 FOR UPDATE`, [proformaId]
  );
  let prestationPublicId = lines[0]?.publicId || null;
  if (!prestationPublicId) {
    const [lineResult] = await connection.execute(
      `INSERT INTO proforma_lines
        (public_id, proforma_id, description, service_date, quantity, unit_price_ht_mad,
         vat_rate, line_subtotal_mad, line_tax_mad, line_total_mad, direct_cost_mad,
         margin_mad, prestation_status, print_helper, invoice_helper, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [publicId(), proformaId, line.description, line.serviceDate, line.quantity, line.unitPriceHtMad,
        line.vatRate, line.lineSubtotalMad, line.lineTaxMad, line.lineTotalMad, line.directCostMad,
        line.marginMad, line.prestationStatus, null, null]
    );
    prestationPublicId = (await connection.execute(
      'SELECT public_id AS publicId FROM proforma_lines WHERE id = ?', [lineResult.insertId]
    ))[0][0]?.publicId || null;
  } else if (!lines[0].serviceDate && line.serviceDate) {
    await connection.execute('UPDATE proforma_lines SET service_date = ? WHERE public_id = ?', [line.serviceDate, prestationPublicId]);
  }

  if (!created) {
    const [totals] = await connection.execute(
      `SELECT COALESCE(SUM(line_subtotal_mad), 0.00) AS subtotalMad,
              COALESCE(SUM(line_tax_mad), 0.00) AS taxTotalMad,
              COALESCE(SUM(line_total_mad), 0.00) AS totalMad
         FROM proforma_lines WHERE proforma_id = ?`, [proformaId]
    );
    await connection.execute(
      'UPDATE proformas SET customer_id = ?, subtotal_mad = ?, tax_total_mad = ?, total_mad = ?, updated_by = ? WHERE id = ?',
      [customerId, totals[0].subtotalMad, totals[0].taxTotalMad, totals[0].totalMad, actorId || null, proformaId]
    );
  }
  return { publicId: proformaPublicId, prestationPublicId, created };
}

export async function updateLeadStatus(publicIdValue, status, actor, actorId = null) {
  if (!STATUSES.includes(status)) return { error: 'Invalid lead status.' };
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      `SELECT l.id, l.status, l.customer_id AS customerId, l.full_name AS fullName, l.email, l.phone,
              l.locale, l.source, l.requested_dates AS requestedDates, l.message, l.metadata_json AS metadata
         FROM leads l WHERE l.public_id = ? AND l.deleted_at IS NULL FOR UPDATE`, [publicIdValue]
    );
    if (!rows.length) return null;
    const previousStatus = rows[0].status;
    let completion = null;
    if (previousStatus !== status) {
      await connection.execute('UPDATE leads SET status = ? WHERE id = ?', [status, rows[0].id]);
      await connection.execute(
        'INSERT INTO lead_events (lead_id, event_type, from_status, to_status, actor) VALUES (?, ?, ?, ?, ?)',
        [rows[0].id, 'status_changed', previousStatus, status, actor || null]
      );
    }
    if (status === 'completed') {
      completion = await ensureCompletionProforma(connection, rows[0], actorId);
      if (completion.created) {
        await connection.execute(
          'INSERT INTO lead_events (lead_id, event_type, note, actor) VALUES (?, ?, ?, ?)',
          [rows[0].id, 'proforma_linked', `Draft proforma ${completion.publicId} and prestation ${completion.prestationPublicId} created.`, actor || null]
        );
      }
    }
    return { changed: previousStatus !== status, status, completion };
  });
}

export function validateManualLead(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { errors: ['Lead data must be an object.'], value: null };
  const value = {
    fullName: clean(input.fullName, 160),
    email: clean(input.email, 254).toLowerCase(),
    phone: clean(input.phone, 40),
    requestedDates: clean(input.requestedDates, 120),
    message: clean(input.message, 10000),
    passengers: input.passengers === '' || input.passengers === undefined || input.passengers === null ? null : Number(input.passengers),
    locale: input.locale === 'fr' ? 'fr' : 'en',
  };
  const errors = [];
  if (!value.fullName) errors.push('Name is required.');
  if (!value.email && !value.phone) errors.push('An email address or phone number is required.');
  if (value.email && !EMAIL.test(value.email)) errors.push('A valid email is required.');
  if (input.passengers !== undefined && input.passengers !== '' && input.passengers !== null && (!Number.isInteger(value.passengers) || value.passengers < 1 || value.passengers > 200)) errors.push('Passenger count is invalid.');
  return { errors, value };
}

export async function createManualLead(input, actor) {
  const validation = validateManualLead(input);
  if (validation.errors.length) throw validationError(validation.errors.join(' '));
  const value = validation.value;

  return withTransaction(async (connection) => {
    const year = new Date().getUTCFullYear();
    await connection.execute('INSERT IGNORE INTO enquiry_counters (enquiry_year, last_number) VALUES (?, 0)', [year]);
    const [counterRows] = await connection.execute('SELECT last_number FROM enquiry_counters WHERE enquiry_year = ? FOR UPDATE', [year]);
    const nextNumber = BigInt(counterRows[0].last_number) + 1n;
    await connection.execute('UPDATE enquiry_counters SET last_number = ? WHERE enquiry_year = ?', [nextNumber.toString(), year]);
    const reference = `ENQ-${year}-${nextNumber.toString().padStart(6, '0')}`;
    const publicIdValue = publicId();
    let customerId = null;
    if (value.email || value.phone) {
      const [matches] = await connection.execute(
        `SELECT id FROM customers
          WHERE (email IS NOT NULL AND email = ?) OR (phone IS NOT NULL AND ? IS NOT NULL AND phone = ?)
          ORDER BY CASE WHEN email = ? THEN 0 ELSE 1 END, id LIMIT 1`,
        [value.email || null, value.phone || null, value.phone || null, value.email || null]
      );
      customerId = matches[0]?.id || null;
    }
    const [result] = await connection.execute(
      `INSERT INTO leads (public_id, enquiry_reference, customer_id, source, locale, status, full_name,
        email, phone, requested_dates, passengers, message, metadata_json, consent_at, dedupe_key)
       VALUES (?, ?, ?, 'manual', ?, 'new', ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
      [publicIdValue, reference, customerId, value.locale, value.fullName, value.email || null, value.phone || null,
        value.requestedDates || null, value.passengers, value.message || null, JSON.stringify({ createdManually: true })]
    );
    await connection.execute(
      'INSERT INTO lead_events (lead_id, event_type, to_status, note, actor) VALUES (?, ?, ?, ?, ?)',
      [result.insertId, 'created', 'new', 'Lead created manually in the CRM.', actor || null]
    );
    return { publicId: publicIdValue, reference, status: 'new' };
  });
}

export async function updateLead(publicIdValue, input, actor) {
  const value = normalizeLeadUpdate(input);
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      `SELECT id, customer_id AS customerId, full_name AS fullName, email, phone, requested_dates AS requestedDates,
              passengers, message FROM leads WHERE public_id = ? AND deleted_at IS NULL FOR UPDATE`, [publicIdValue]
    );
    if (!rows.length) return null;
    const current = rows[0];
    await connection.execute(
      `UPDATE leads SET full_name = ?, email = ?, phone = ?, requested_dates = ?, passengers = ?, message = ? WHERE id = ?`,
      [value.fullName, value.email || null, value.phone || null, value.requestedDates || null, value.passengers, value.message || null, current.id]
    );
    if (current.customerId) {
      await connection.execute(
        'UPDATE customers SET full_name = ?, email = ?, phone = ? WHERE id = ?',
        [value.fullName, value.email || null, value.phone || null, current.customerId]
      );
    }
    const changedFields = Object.keys(value).filter((key) => String(current[key === 'fullName' ? 'fullName' : key === 'requestedDates' ? 'requestedDates' : key] ?? '') !== String(value[key] ?? ''));
    await connection.execute(
      'INSERT INTO lead_events (lead_id, event_type, note, actor) VALUES (?, ?, ?, ?)',
      [current.id, 'lead_updated', changedFields.length ? `Updated: ${changedFields.join(', ')}` : 'Lead details saved.', actor || null]
    );
    return { changed: changedFields.length > 0, fields: value };
  });
}

export async function addLeadNote(publicId, note, actor) {
  const cleanNote = clean(note, 5000);
  if (!cleanNote) return { error: 'A note is required.' };
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id FROM leads WHERE public_id = ? AND deleted_at IS NULL FOR UPDATE', [publicId]);
    if (!rows.length) return null;
    await connection.execute(
      'INSERT INTO lead_events (lead_id, event_type, note, actor) VALUES (?, ?, ?, ?)',
      [rows[0].id, 'note_added', cleanNote, actor]
    );
    return { created: true };
  });
}

export async function assignLead(publicIdValue, staffUserId, actor) {
  const rawAssignee = staffUserId == null || staffUserId === '' ? null : String(staffUserId).trim();
  const assignee = rawAssignee === null ? null : /^\d+$/.test(rawAssignee) ? Number(rawAssignee) : NaN;
  if (assignee !== null && (!Number.isSafeInteger(assignee) || assignee < 1)) return { error: 'Invalid assignee.' };
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, assigned_to AS assignedTo FROM leads WHERE public_id = ? AND deleted_at IS NULL FOR UPDATE', [publicIdValue]);
    if (!rows.length) return null;
    let assignedToName = null;
    let assignedToRole = null;
    if (assignee !== null) {
      const [users] = await connection.execute('SELECT id, username, role FROM staff_users WHERE id = ? AND active = 1 LIMIT 1', [assignee]);
      if (!users.length) return { error: 'Staff user not found.' };
      assignedToName = users[0].username;
      assignedToRole = users[0].role;
    }
    const changed = rows[0].assignedTo !== assignee;
    if (changed) {
      await connection.execute('UPDATE leads SET assigned_to = ? WHERE id = ?', [assignee, rows[0].id]);
      await connection.execute(
        'INSERT INTO lead_events (lead_id, event_type, note, actor) VALUES (?, ?, ?, ?)',
        [rows[0].id, 'assignment_changed', assignee == null ? 'Unassigned' : `Assigned to ${assignedToName || `staff user ${assignee}`}`, actor || null]
      );
    }
    return { changed, assignedTo: assignee, assignedToName, assignedToRole };
  });
}

export async function softDeleteLeads(publicIds = [], actor) {
  const ids = [...new Set((Array.isArray(publicIds) ? publicIds : [publicIds])
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim().slice(0, 26)))].slice(0, 100);
  if (!ids.length) return { deleted: [] };
  return withTransaction(async (connection) => {
    const placeholders = ids.map(() => '?').join(', ');
    const [rows] = await connection.execute(
      `SELECT id, public_id AS publicId FROM leads WHERE public_id IN (${placeholders}) AND deleted_at IS NULL FOR UPDATE`,
      ids
    );
    if (!rows.length) return { deleted: [] };
    const now = new Date();
    await connection.execute(
      `UPDATE leads SET deleted_at = ? WHERE id IN (${rows.map(() => '?').join(', ')})`,
      [now, ...rows.map((row) => row.id)]
    );
    for (const row of rows) {
      await connection.execute(
        'INSERT INTO lead_events (lead_id, event_type, note, actor) VALUES (?, ?, ?, ?)',
        [row.id, 'lead_archived', 'Lead archived from the admin inbox.', actor || null]
      );
    }
    return { deleted: rows.map((row) => row.publicId) };
  });
}

export async function listCustomers({ page = 1, pageSize = 25, search = '' } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const term = clean(search, 160);
  const where = term ? 'WHERE full_name LIKE ? OR email LIKE ? OR phone LIKE ? OR ice LIKE ?' : '';
  const values = term ? [`%${term}%`, `%${term}%`, `%${term}%`, `%${term}%`] : [];
  const rows = await query(
    `SELECT id, public_id AS publicId, full_name AS fullName, email, phone, city, address, ice,
            preferred_language AS preferredLanguage, source, notes, created_at AS createdAt, updated_at AS updatedAt
       FROM customers ${where} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...values, safePageSize, (safePage - 1) * safePageSize]
  );
  const countRows = await query(`SELECT COUNT(*) AS total FROM customers ${where}`, values);
  return { customers: rows, page: safePage, pageSize: safePageSize, total: Number(countRows[0]?.total || 0) };
}

export async function getCustomer(publicId) {
  const rows = await query(
    `SELECT id, public_id AS publicId, full_name AS fullName, email, phone, city, address, ice,
            preferred_language AS preferredLanguage, source, notes, created_at AS createdAt, updated_at AS updatedAt
       FROM customers WHERE public_id = ? LIMIT 1`, [publicId]
  );
  if (!rows.length) return null;
  const leads = await query(
    `SELECT public_id AS publicId, source, status, requested_dates AS requestedDates, passengers,
            created_at AS createdAt FROM leads WHERE customer_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`, [rows[0].id]
  );
  return { customer: rows[0], leads };
}

import { query, withTransaction } from '../db.js';

const STATUSES = ['new', 'contacted', 'quoted', 'awaiting_payment', 'confirmed', 'cancelled', 'completed'];
const LEGACY_STATUSES = ['qualified', 'booked', 'closed', 'lost'];

function clean(value, max = 5000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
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
            l.assigned_to AS assignedTo,
            t.airport_code AS airportCode, t.arrival_date AS arrivalDate, t.arrival_time AS arrivalTime,
            t.flight_number AS flightNumber, t.dropoff_location AS dropoff
       FROM leads l
       LEFT JOIN transfer_requests t ON t.lead_id = l.id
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
            l.assigned_to AS assignedTo, c.public_id AS customerPublicId,
            t.airport_code AS airportCode, t.arrival_date AS arrivalDate, t.arrival_time AS arrivalTime,
            t.flight_number AS flightNumber, t.passenger_count AS passengerCount,
            t.dropoff_location AS dropoff, t.notes AS transferNotes
       FROM leads l LEFT JOIN transfer_requests t ON t.lead_id = l.id
       LEFT JOIN customers c ON c.id = l.customer_id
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

export async function updateLeadStatus(publicId, status, actor) {
  if (!STATUSES.includes(status)) return { error: 'Invalid lead status.' };
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, status FROM leads WHERE public_id = ? AND deleted_at IS NULL FOR UPDATE', [publicId]);
    if (!rows.length) return null;
    if (rows[0].status === status) return { changed: false, status };
    await connection.execute('UPDATE leads SET status = ? WHERE id = ?', [status, rows[0].id]);
    await connection.execute(
      'INSERT INTO lead_events (lead_id, event_type, from_status, to_status, actor) VALUES (?, ?, ?, ?, ?)',
      [rows[0].id, 'status_changed', rows[0].status, status, actor]
    );
    return { changed: true, status };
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

export async function assignLead(publicId, staffUserId, actor) {
  const assignee = staffUserId == null || staffUserId === '' ? null : Number.parseInt(staffUserId, 10);
  if (assignee !== null && (!Number.isInteger(assignee) || assignee < 1)) return { error: 'Invalid assignee.' };
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, assigned_to FROM leads WHERE public_id = ? AND deleted_at IS NULL FOR UPDATE', [publicId]);
    if (!rows.length) return null;
    if (assignee !== null) {
      const [users] = await connection.execute('SELECT id FROM staff_users WHERE id = ? AND active = 1 LIMIT 1', [assignee]);
      if (!users.length) return { error: 'Staff user not found.' };
    }
    await connection.execute('UPDATE leads SET assigned_to = ? WHERE id = ?', [assignee, rows[0].id]);
    await connection.execute(
      'INSERT INTO lead_events (lead_id, event_type, note, actor) VALUES (?, ?, ?, ?)',
      [rows[0].id, 'assignment_changed', assignee == null ? 'Unassigned' : `Assigned to staff user ${assignee}`, actor]
    );
    return { changed: true, assignedTo: assignee };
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

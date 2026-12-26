import { query, withTransaction } from '../db.js';

const STATUSES = ['new', 'contacted', 'qualified', 'quoted', 'booked', 'closed', 'lost'];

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
  const [rows] = await query(
    `SELECT l.id, l.public_id AS publicId, l.source, l.locale, l.status, l.full_name AS fullName,
            l.email, l.phone, l.requested_dates AS requestedDates, l.passengers, l.message,
            l.landing_path AS landingPath, l.created_at AS createdAt, l.updated_at AS updatedAt,
            t.airport_code AS airportCode, t.arrival_date AS arrivalDate, t.arrival_time AS arrivalTime,
            t.flight_number AS flightNumber, t.dropoff_location AS dropoff
       FROM leads l
       LEFT JOIN transfer_requests t ON t.lead_id = l.id
      WHERE ${clause}
      ORDER BY l.created_at DESC
      LIMIT ? OFFSET ?`, [...params, safePageSize, offset]
  );
  const [[count]] = await query(`SELECT COUNT(*) AS total FROM leads l WHERE ${clause}`, params);
  return { leads: rows, page: safePage, pageSize: safePageSize, total: Number(count.total), statuses: STATUSES };
}

export async function getLead(publicId) {
  const [rows] = await query(
    `SELECT l.id, l.public_id AS publicId, l.source, l.locale, l.status, l.full_name AS fullName,
            l.email, l.phone, l.requested_dates AS requestedDates, l.passengers, l.message,
            l.landing_path AS landingPath, l.referrer, l.metadata_json AS metadata,
            l.consent_at AS consentAt, l.created_at AS createdAt, l.updated_at AS updatedAt,
            t.airport_code AS airportCode, t.arrival_date AS arrivalDate, t.arrival_time AS arrivalTime,
            t.flight_number AS flightNumber, t.passenger_count AS passengerCount,
            t.dropoff_location AS dropoff, t.notes AS transferNotes
       FROM leads l LEFT JOIN transfer_requests t ON t.lead_id = l.id
      WHERE l.public_id = ? AND l.deleted_at IS NULL LIMIT 1`, [publicId]
  );
  if (!rows.length) return null;
  const [events] = await query(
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

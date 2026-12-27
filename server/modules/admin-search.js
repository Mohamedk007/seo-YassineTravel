import { query } from '../db.js';

function clean(value, max = 160) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export async function searchAdminRecords({ search = '', limit = 20, permissions = [] } = {}) {
  const term = clean(search);
  const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 20));
  if (!term) return { query: '', results: [] };
  const can = (permission) => permissions.includes('*') || permissions.includes(permission);
  const like = `%${term}%`;
  const statements = [];
  const values = [];

  if (can('leads.read')) {
    statements.push(`
      SELECT 'lead' AS type, l.public_id AS publicId, l.full_name AS title,
             l.email AS subtitle, l.status AS status, l.created_at AS createdAt
        FROM leads l
       WHERE l.deleted_at IS NULL
         AND (l.full_name LIKE ? OR l.email LIKE ? OR l.phone LIKE ? OR l.public_id LIKE ?)`);
    values.push(like, like, like, like);
  }
  if (can('customers.read')) {
    statements.push(`
      SELECT 'customer' AS type, c.public_id AS publicId, c.full_name AS title,
             c.email AS subtitle, NULL AS status, c.updated_at AS createdAt
        FROM customers c
       WHERE c.full_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.public_id LIKE ?`);
    values.push(like, like, like, like);
  }
  if (can('bookings.read') || can('calendar.read')) {
    statements.push(`
      SELECT 'booking' AS type, b.public_id AS publicId, COALESCE(c.full_name, p.static_tour_id) AS title,
             p.static_tour_id AS subtitle, b.status AS status, b.start_date AS createdAt
        FROM bookings b
        JOIN tour_products p ON p.id = b.product_id
        LEFT JOIN customers c ON c.id = b.customer_id
       WHERE b.public_id LIKE ? OR p.static_tour_id LIKE ? OR c.full_name LIKE ?`);
    values.push(like, like, like);
  }
  if (!statements.length) return { query: term, results: [] };

  const results = await query(
    `SELECT * FROM (${statements.join('\nUNION ALL\n')}) records
     ORDER BY createdAt DESC
     LIMIT ?`,
    [...values, safeLimit]
  );
  return { query: term, results };
}

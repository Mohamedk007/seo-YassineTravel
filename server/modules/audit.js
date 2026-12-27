import { query } from '../db.js';

export async function recordAudit({ actor = null, action, entityType, entityId = null, metadata = null }) {
  await query(
    `INSERT INTO audit_events
      (actor_user_id, actor_username, action, entity_type, entity_id, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [actor?.id || null, actor?.username || null, String(action).slice(0, 80), String(entityType).slice(0, 60), entityId == null ? null : String(entityId).slice(0, 120), metadata == null ? null : JSON.stringify(metadata)]
  );
}

export async function listAuditEvents({ page = 1, pageSize = 50, entityType = '', entityId = '', action = '' } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 50));
  const where = [];
  const values = [];
  if (entityType) { where.push('entity_type = ?'); values.push(String(entityType).slice(0, 60)); }
  if (entityId) { where.push('entity_id = ?'); values.push(String(entityId).slice(0, 120)); }
  if (action) { where.push('action = ?'); values.push(String(action).slice(0, 80)); }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = (safePage - 1) * safePageSize;
  const rows = await query(
    `SELECT id, actor_username AS actorUsername, action, entity_type AS entityType,
            entity_id AS entityId, metadata_json AS metadata, created_at AS createdAt
       FROM audit_events ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...values, safePageSize, offset]
  );
  const countRows = await query(`SELECT COUNT(*) AS total FROM audit_events ${clause}`, values);
  return { events: rows, page: safePage, pageSize: safePageSize, total: Number(countRows[0]?.total || 0) };
}

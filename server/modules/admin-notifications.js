import { query } from '../db.js';

export async function listNotificationOutbox({ page = 1, pageSize = 25, status = '' } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const offset = (safePage - 1) * safePageSize;
  const where = status && ['pending', 'processing', 'sent', 'failed'].includes(status) ? 'WHERE o.status = ?' : '';
  const params = where ? [status] : [];
  const rows = await query(
    `SELECT o.id, o.event_type AS eventType, o.status, o.attempts,
            o.available_at AS availableAt, o.sent_at AS sentAt, o.last_error AS lastError,
            o.created_at AS createdAt, l.public_id AS leadPublicId, l.enquiry_reference AS enquiryReference, l.source,
            n.email AS newsletterEmail, n.locale AS newsletterLocale
       FROM notification_outbox o
       LEFT JOIN leads l ON l.id = o.lead_id
       LEFT JOIN newsletter_subscribers n ON n.id = o.newsletter_subscriber_id
       ${where}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT ? OFFSET ?`, [...params, safePageSize, offset]
  );
  const [count] = await query(
    `SELECT COUNT(*) AS total FROM notification_outbox o ${where}`, params
  );
  return { notifications: rows, page: safePage, pageSize: safePageSize, total: Number(count?.total || 0) };
}

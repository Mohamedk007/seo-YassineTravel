import nodemailer from 'nodemailer';
import { getPool } from '../db.js';

const MAX_ATTEMPTS = 8;
const LEASE_MINUTES = 5;
const SMTP_TIMEOUT_MS = 20_000;

function envValue(env, ...names) {
  for (const name of names) {
    const value = env[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

export function isNotificationConfigured(env = process.env) {
  return Boolean(
    envValue(env, 'SMTP_HOST', 'SMTP') &&
    envValue(env, 'SMTP_USER', 'CONTACT_EMAIL') &&
    envValue(env, 'SMTP_PASSWORD', 'EMAIL_PASSWORD') &&
    envValue(env, 'NOTIFICATION_FROM', 'CONTACT_EMAIL') &&
    envValue(env, 'NOTIFICATION_TO', 'CONTACT_EMAIL')
  );
}

function required(name, env = process.env, ...aliases) {
  const value = envValue(env, name, ...aliases);
  if (!value) throw new Error(`Notification worker is missing ${name}.`);
  return value;
}

function emailAddress(name, env = process.env, ...aliases) {
  const value = required(name, env, ...aliases);
  if (value.length > 254 || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value)) {
    throw new Error(`Notification worker has an invalid ${name}.`);
  }
  return value;
}

export function createMailTransport(env = process.env) {
  const host = envValue(env, 'SMTP_HOST', 'SMTP');
  const port = Number(env.SMTP_PORT || (env.SMTP_SECURE === 'true' ? 465 : 587));
  const user = envValue(env, 'SMTP_USER', 'CONTACT_EMAIL');
  const password = envValue(env, 'SMTP_PASSWORD', 'EMAIL_PASSWORD');
  if (!host || !user || !password) throw new Error('Notification worker SMTP settings are incomplete.');
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('Notification worker SMTP_HOST is invalid.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Notification worker SMTP_PORT is invalid.');
  const secure = env.SMTP_SECURE === 'true';
  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass: password },
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export function formatNewsletterEmail(payload = {}) {
  const subject = 'New newsletter subscription';
  const rows = [['Email', payload.email], ['Language', payload.locale], ['Source', payload.source]]
    .filter(([, value]) => value !== null && value !== undefined && value !== '');
  const text = rows.map(([label, value]) => `${label}: ${value}`).join('\n');
  const html = `<h2>${escapeHtml(subject)}</h2><table>${rows.map(([label, value]) => `<tr><th align="left">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('')}</table>`;
  return { subject, text, html };
}

export function formatLeadEmail(payload = {}) {
  const transfer = payload.source === 'airport_transfer';
  const subject = transfer ? 'New airport transfer request' : 'New tour inquiry';
  const rows = [
    ['Reference', payload.enquiryReference || payload.publicId],
    ['Name', payload.name],
    ['Email', payload.email],
    ['Phone', payload.phone],
    ['Service / tour', payload.tourTitle || payload.serviceDescription || payload.tourId],
    ['Requested dates', payload.requestedDates],
    ['Passengers', payload.passengers],
    ...(transfer ? [
      ['Airport', payload.airportCode],
      ['Arrival date', payload.arrivalDate],
      ['Arrival time', payload.arrivalTime],
      ['Flight', payload.flightNumber],
      ['Drop-off', payload.dropoff],
    ] : []),
    ['Message', payload.message],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '');
  const text = rows.map(([label, value]) => `${label}: ${value}`).join('\n');
  const html = `<h2>${escapeHtml(subject)}</h2><table>${rows.map(([label, value]) =>
    `<tr><th align="left" valign="top">${escapeHtml(label)}</th><td>${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`
  ).join('')}</table>`;
  return { subject, text, html };
}

async function claimOne(pool) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id, event_type, payload_json, attempts
         FROM notification_outbox
        WHERE (status = 'pending' AND available_at <= NOW())
           OR (status = 'processing' AND locked_at < DATE_SUB(NOW(), INTERVAL ? MINUTE))
        ORDER BY id ASC
        LIMIT 1
        FOR UPDATE`, [LEASE_MINUTES]
    );
    if (!rows.length) {
      await connection.commit();
      return null;
    }
    const row = rows[0];
    await connection.query(
      `UPDATE notification_outbox
          SET status = 'processing', locked_at = NOW(), attempts = attempts + 1
        WHERE id = ?`, [row.id]
    );
    await connection.commit();
    return { ...row, attempts: Number(row.attempts) + 1 };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function retryDelaySeconds(attempt) {
  return Math.min(6 * 60 * 60, 60 * (2 ** Math.max(0, attempt - 1)));
}

function safeErrorCode(error) {
  const code = String(error?.code || 'DELIVERY_ERROR').replace(/[^A-Z0-9_-]/gi, '').slice(0, 40);
  return `Notification delivery failed (${code || 'DELIVERY_ERROR'}).`;
}

export async function processNotificationBatch({ limit = 10, pool = getPool(), transport, env = process.env } = {}) {
  const batchSize = Math.max(1, Math.min(50, Number.parseInt(limit, 10) || 10));
  const from = emailAddress('NOTIFICATION_FROM', env, 'CONTACT_EMAIL');
  const to = emailAddress('NOTIFICATION_TO', env, 'CONTACT_EMAIL');
  if (from.toLowerCase() !== 'admin@yassinetravel.com' || to.toLowerCase() !== 'contact@yassinetravel.com') {
    throw new Error('Notification worker requires NOTIFICATION_FROM=admin@yassinetravel.com and NOTIFICATION_TO=contact@yassinetravel.com.');
  }
  const mailTransport = transport || createMailTransport(env);
  let sent = 0;
  let retried = 0;
  let failed = 0;

  for (let index = 0; index < batchSize; index += 1) {
    const row = await claimOne(pool);
    if (!row) break;
    try {
      if (!['lead.created', 'newsletter.subscribed'].includes(row.event_type)) throw Object.assign(new Error('Unsupported event'), { code: 'UNSUPPORTED_EVENT' });
      const payload = typeof row.payload_json === 'string' ? JSON.parse(row.payload_json) : row.payload_json;
      const mail = row.event_type === 'newsletter.subscribed' ? formatNewsletterEmail(payload) : formatLeadEmail(payload);
      const guestEmail = row.event_type === 'lead.created' && typeof payload?.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email) ? payload.email : null;
      await mailTransport.sendMail({ from, to, ...(guestEmail ? { replyTo: guestEmail } : {}), subject: mail.subject, text: mail.text, html: mail.html });
      await pool.execute(
        `UPDATE notification_outbox
            SET status = 'sent', sent_at = NOW(), locked_at = NULL, last_error = NULL
          WHERE id = ? AND status = 'processing'`, [row.id]
      );
      sent += 1;
    } catch (error) {
      const permanent = row.attempts >= MAX_ATTEMPTS || error?.code === 'UNSUPPORTED_EVENT';
      if (permanent) {
        await pool.execute(
          `UPDATE notification_outbox
              SET status = 'failed', locked_at = NULL, last_error = ?
            WHERE id = ? AND status = 'processing'`, [safeErrorCode(error), row.id]
        );
        failed += 1;
      } else {
        const delay = retryDelaySeconds(row.attempts);
        await pool.execute(
          `UPDATE notification_outbox
              SET status = 'pending', locked_at = NULL,
                  available_at = DATE_ADD(NOW(), INTERVAL ? SECOND), last_error = ?
            WHERE id = ? AND status = 'processing'`, [delay, safeErrorCode(error), row.id]
        );
        retried += 1;
      }
    }
  }
  return { sent, retried, failed };
}

export { MAX_ATTEMPTS, retryDelaySeconds };

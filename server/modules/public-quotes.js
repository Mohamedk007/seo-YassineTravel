import crypto from 'node:crypto';
import { query, withTransaction } from '../db.js';

const ID = /^[a-f0-9]{32}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_EXPIRY_DAYS = 30;
const DEFAULT_EXPIRY_DAYS = 7;

function publicId() {
  return crypto.randomBytes(16).toString('hex');
}

function validationError(message) {
  const error = new Error(message);
  error.code = 'VALIDATION';
  error.details = [message];
  return error;
}

function unavailableError(message, code = 'PUBLIC_QUOTE_UNAVAILABLE') {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function hashPublicQuoteToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

export function createPublicQuoteToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashPublicQuoteToken(token) };
}

export function normalizeQuoteExpiryDays(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_EXPIRY_DAYS;
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRY_DAYS) {
    throw validationError(`Quote link expiry must be an integer from 1 to ${MAX_EXPIRY_DAYS} days.`);
  }
  return days;
}

export function isPublicQuoteToken(value) {
  return typeof value === 'string' && TOKEN.test(value);
}

export function publicQuotePath(token) {
  if (!isPublicQuoteToken(token)) throw validationError('A valid quote link token is required.');
  return `/quote/${encodeURIComponent(token)}`;
}

function assertProformaId(value) {
  const id = String(value || '').trim();
  if (!ID.test(id)) throw validationError('A valid proforma ID is required.');
  return id;
}

function publicQuoteFromRow(row, lines) {
  return {
    linkPublicId: row.linkPublicId,
    proformaPublicId: row.proformaPublicId,
    proformaNumber: row.proformaNumber,
    status: row.status,
    currency: row.currency,
    subtotalMad: row.subtotalMad,
    taxTotalMad: row.taxTotalMad,
    totalMad: row.totalMad,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    acceptedAt: row.acceptedAt,
    customerName: row.customerName,
    lines: lines.map((line) => ({
      publicId: line.publicId,
      description: line.description,
      serviceDate: line.serviceDate,
      quantity: line.quantity,
      unitPriceHtMad: line.unitPriceHtMad,
      vatRate: line.vatRate,
      lineSubtotalMad: line.lineSubtotalMad,
      lineTaxMad: line.lineTaxMad,
      lineTotalMad: line.lineTotalMad,
    })),
  };
}

async function hydratePublicQuote(connection, row) {
  const [lines] = await connection.execute(
    `SELECT l.public_id AS publicId, l.description,
            DATE_FORMAT(l.service_date, '%Y-%m-%d') AS serviceDate,
            l.quantity, l.unit_price_ht_mad AS unitPriceHtMad, l.vat_rate AS vatRate,
            l.line_subtotal_mad AS lineSubtotalMad, l.line_tax_mad AS lineTaxMad,
            l.line_total_mad AS lineTotalMad
       FROM proforma_lines l
      WHERE l.proforma_id = ?
      ORDER BY l.sort_order, l.id`,
    [row.proformaId]
  );
  return publicQuoteFromRow(row, lines);
}

async function findActiveQuoteConnection(connection, tokenHash, { forUpdate = false } = {}) {
  const [rows] = await connection.execute(
    `SELECT q.id AS linkId, q.public_id AS linkPublicId, q.proforma_id AS proformaId,
            q.expires_at AS expiresAt, q.revoked_at AS revokedAt, q.accepted_at AS acceptedAt,
            p.public_id AS proformaPublicId, p.proforma_number AS proformaNumber, p.status,
            p.currency, p.subtotal_mad AS subtotalMad, p.tax_total_mad AS taxTotalMad,
            p.total_mad AS totalMad, p.created_at AS createdAt,
            c.full_name AS customerName
       FROM quote_public_links q
       JOIN proformas p ON p.id = q.proforma_id
       JOIN customers c ON c.id = p.customer_id
      WHERE q.token_hash = ?${forUpdate ? ' FOR UPDATE' : ''}
      LIMIT 1`,
    [tokenHash]
  );
  return rows[0] || null;
}

function assertUsableQuote(row) {
  if (!row) return null;
  if (row.revokedAt) throw unavailableError('This quote link has been revoked.', 'PUBLIC_QUOTE_REVOKED');
  if (new Date(row.expiresAt).getTime() <= Date.now()) throw unavailableError('This quote link has expired.', 'PUBLIC_QUOTE_EXPIRED');
  if (row.status !== 'issued') throw unavailableError('This quote is no longer available.', 'PUBLIC_QUOTE_UNAVAILABLE');
  return row;
}

export async function issuePublicQuoteLink(proformaPublicId, { expiryDays, actorId = null } = {}) {
  const publicIdValue = assertProformaId(proformaPublicId);
  const days = normalizeQuoteExpiryDays(expiryDays);
  const { token, tokenHash } = createPublicQuoteToken();
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const result = await withTransaction(async (connection) => {
    const [proformas] = await connection.execute(
      'SELECT id, public_id AS publicId, status FROM proformas WHERE public_id = ? FOR UPDATE',
      [publicIdValue]
    );
    if (!proformas.length) return null;
    if (proformas[0].status !== 'issued') {
      throw validationError('Only an issued proforma can be shared as a quote.');
    }

    await connection.execute(
      `UPDATE quote_public_links
          SET revoked_at = UTC_TIMESTAMP(6)
        WHERE proforma_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(6)`,
      [proformas[0].id]
    );
    await connection.execute(
      `INSERT INTO quote_public_links
        (public_id, proforma_id, token_hash, expires_at, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [publicId(), proformas[0].id, tokenHash, expiresAt, actorId]
    );
    return { proformaPublicId: proformas[0].publicId, token, expiresAt };
  });

  if (!result) return null;
  return {
    ...result,
    path: publicQuotePath(result.token),
    expiresAt: result.expiresAt.toISOString(),
  };
}

export async function revokePublicQuoteLink(proformaPublicId) {
  const publicIdValue = assertProformaId(proformaPublicId);
  return withTransaction(async (connection) => {
    const [proformas] = await connection.execute('SELECT id FROM proformas WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!proformas.length) return null;
    const [result] = await connection.execute(
      `UPDATE quote_public_links
          SET revoked_at = UTC_TIMESTAMP(6)
        WHERE proforma_id = ? AND revoked_at IS NULL`,
      [proformas[0].id]
    );
    return { revoked: Number(result.affectedRows || 0) > 0 };
  });
}

export async function getPublicQuoteByToken(token) {
  if (!isPublicQuoteToken(token)) return null;
  const row = await findActiveQuoteConnection({ execute: (...args) => query(...args).then((rows) => [rows]) }, hashPublicQuoteToken(token));
  if (!row) return null;
  assertUsableQuote(row);
  const lines = await query(
    `SELECT l.public_id AS publicId, l.description,
            DATE_FORMAT(l.service_date, '%Y-%m-%d') AS serviceDate,
            l.quantity, l.unit_price_ht_mad AS unitPriceHtMad, l.vat_rate AS vatRate,
            l.line_subtotal_mad AS lineSubtotalMad, l.line_tax_mad AS lineTaxMad,
            l.line_total_mad AS lineTotalMad
       FROM proforma_lines l
      WHERE l.proforma_id = ?
      ORDER BY l.sort_order, l.id`,
    [row.proformaId]
  );
  return publicQuoteFromRow(row, lines);
}

export async function acceptPublicQuote(token) {
  if (!isPublicQuoteToken(token)) return null;
  const tokenHash = hashPublicQuoteToken(token);
  return withTransaction(async (connection) => {
    const row = await findActiveQuoteConnection(connection, tokenHash, { forUpdate: true });
    if (!row) return null;
    if (row.revokedAt) throw unavailableError('This quote link has been revoked.', 'PUBLIC_QUOTE_REVOKED');
    if (new Date(row.expiresAt).getTime() <= Date.now()) throw unavailableError('This quote link has expired.', 'PUBLIC_QUOTE_EXPIRED');
    if (row.status !== 'issued') throw unavailableError('This quote is no longer available.', 'PUBLIC_QUOTE_UNAVAILABLE');

    const alreadyAccepted = Boolean(row.acceptedAt);
    if (!alreadyAccepted) {
      await connection.execute('UPDATE quote_public_links SET accepted_at = UTC_TIMESTAMP(6) WHERE id = ?', [row.linkId]);
      await connection.execute(
        `INSERT INTO audit_events
          (actor_user_id, actor_username, action, entity_type, entity_id, metadata_json)
         VALUES (NULL, 'public_quote_link', 'quote.accepted', 'proforma', ?, ?)`,
        [row.proformaPublicId, JSON.stringify({ linkPublicId: row.linkPublicId })]
      );
      row.acceptedAt = new Date();
    }

    return {
      accepted: true,
      alreadyAccepted,
      quote: await hydratePublicQuote(connection, row),
    };
  });
}

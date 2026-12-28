import crypto from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { getActiveTaxRule, rateToHundredths } from './tax-rules.js';

const ID = /^[a-f0-9]{32}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONEY = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const QTY = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/;
const MAX_CENTS = 999999999999n;
const ROUNDING_MODES = new Set(['half_up', 'half_even', 'down']);
const PAYMENT_TYPES = new Set(['payment', 'refund']);
const INVOICE_STATUSES = new Set(['issued', 'cancelled', 'credited']);
const PRESTATION_STATUSES = new Set(['planned', 'confirmed', 'completed', 'cancelled']);

function publicId() { return crypto.randomBytes(16).toString('hex'); }
function validationError(message) { const error = new Error(message); error.code = 'VALIDATION'; error.details = [message]; return error; }
function money(cents) { return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`; }
function decimalText(hundredths) { return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`; }
function ensureCapacity(value, label) { if (value > MAX_CENTS) throw validationError(`${label} exceeds the supported MAD amount.`); return value; }

function decimal(value, label, pattern) {
  const text = String(value ?? '');
  if (!pattern.test(text)) throw validationError(`${label} must be a valid decimal with at most two decimals.`);
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function roundRatio(numerator, denominator, mode) {
  if (!ROUNDING_MODES.has(mode)) throw validationError('Invoice rounding mode is invalid.');
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (mode === 'down' || remainder === 0n) return quotient;
  const half = denominator / 2n;
  if (mode === 'half_up') return quotient + (remainder >= half ? 1n : 0n);
  if (remainder > half || (remainder === half && quotient % 2n === 1n)) return quotient + 1n;
  return quotient;
}

export function calculatePaymentBalance(totalMad, entries = []) {
  const total = decimal(totalMad, 'Invoice total', MONEY);
  let paid = 0n;
  let refunded = 0n;
  if (!Array.isArray(entries)) throw validationError('Payment entries must be an array.');
  for (const entry of entries) {
    if (!entry || !PAYMENT_TYPES.has(entry.entryType)) throw validationError('Payment type must be payment or refund.');
    const amount = decimal(entry.amountMad, 'Payment amount', MONEY);
    if (amount <= 0n) throw validationError('Payment amount must be greater than zero.');
    if (entry.entryType === 'payment') paid += amount;
    else refunded += amount;
  }
  return {
    totalPaidMad: money(paid),
    totalRefundedMad: money(refunded),
    balanceMad: money(total - paid + refunded),
  };
}

export function calculateInvoiceLine(line, roundingMode = 'half_up', index = 0) {
  if (!line || typeof line !== 'object' || Array.isArray(line)) throw validationError(`Line ${index + 1} must be an object.`);
  const description = String(line.description || '').trim();
  if (!description || description.length > 500) throw validationError(`Line ${index + 1} description is required and must be 500 characters or fewer.`);
  const quantityHundredths = decimal(line.quantity, `Line ${index + 1} quantity`, QTY);
  if (quantityHundredths <= 0n) throw validationError(`Line ${index + 1} quantity must be greater than zero.`);
  const unitCents = decimal(line.unitPriceHtMad, `Line ${index + 1} unit price`, MONEY);
  const vatHundredths = decimal(line.vatRate, `Line ${index + 1} VAT rate`, /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/);
  if (vatHundredths > 10000n) throw validationError(`Line ${index + 1} VAT rate must be between 0 and 100.`);
  const subtotal = ensureCapacity(roundRatio(unitCents * quantityHundredths, 100n, roundingMode), `Line ${index + 1} subtotal`);
  const tax = ensureCapacity(roundRatio(subtotal * vatHundredths, 10000n, roundingMode), `Line ${index + 1} VAT`);
  const total = ensureCapacity(subtotal + tax, `Line ${index + 1} total`);
  const normalized = {
    description,
    ...normalizePrestation(line, index, money(total)),
    serviceDate: line.serviceDate ? String(line.serviceDate).slice(0, 10) : null,
    quantity: decimalText(quantityHundredths),
    unitPriceHtMad: money(unitCents),
    vatRate: decimalText(vatHundredths),
    taxTreatment: vatHundredths === 0n ? 'zero_rated' : 'standard',
    vehicleLabelSnapshot: line.vehicleLabelSnapshot ? String(line.vehicleLabelSnapshot).slice(0, 180) : null,
    lineSubtotalMad: money(subtotal),
    lineTaxMad: money(tax),
    lineTotalMad: money(total),
  };
  if (hasPrestationInput(line)) return normalized;
  const { serviceDate, directCostMad, marginMad, prestationStatus, printHelper, invoiceHelper, ...legacy } = normalized;
  return legacy;
}

export function calculateInvoice(lines, roundingMode = 'half_up') {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100) throw validationError('An invoice must contain between 1 and 100 lines.');
  const normalizedLines = lines.map((line, index) => calculateInvoiceLine(line, roundingMode, index));
  const subtotal = normalizedLines.reduce((sum, line) => ensureCapacity(sum + decimal(line.lineSubtotalMad, 'Subtotal', MONEY), 'Invoice subtotal'), 0n);
  const tax = normalizedLines.reduce((sum, line) => ensureCapacity(sum + decimal(line.lineTaxMad, 'Tax', MONEY), 'Invoice VAT total'), 0n);
  return { lines: normalizedLines, subtotalMad: money(subtotal), taxTotalMad: money(tax), totalMad: money(ensureCapacity(subtotal + tax, 'Invoice total')) };
}

function parseJson(value, fallback) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

function hasPrestationInput(line) {
  return ['serviceDate', 'directCostMad', 'prestationStatus', 'printHelper', 'invoiceHelper']
    .some((key) => Object.prototype.hasOwnProperty.call(line, key));
}

function normalizePrestation(line, index, lineTotal) {
  const serviceDate = line.serviceDate == null || line.serviceDate === '' ? null : String(line.serviceDate).slice(0, 10);
  if (serviceDate && (!DATE.test(serviceDate) || Number.isNaN(new Date(`${serviceDate}T12:00:00Z`).getTime()))) {
    throw validationError(`Line ${index + 1} service date is invalid.`);
  }
  const directCost = decimal(line.directCostMad ?? '0.00', `Line ${index + 1} direct cost`, MONEY);
  const total = decimal(lineTotal, `Line ${index + 1} total`, MONEY);
  const margin = total - directCost;
  const status = line.prestationStatus == null || line.prestationStatus === '' ? 'planned' : String(line.prestationStatus);
  if (!PRESTATION_STATUSES.has(status)) throw validationError(`Line ${index + 1} prestation status is invalid.`);
  const helper = (value, label) => {
    if (value == null || value === '') return null;
    const text = String(value).trim();
    if (text.length > 255) throw validationError(`${label} must be 255 characters or fewer.`);
    return text || null;
  };
  return {
    serviceDate,
    directCostMad: money(directCost),
    marginMad: money(margin),
    prestationStatus: status,
    printHelper: helper(line.printHelper, `Line ${index + 1} print helper`),
    invoiceHelper: helper(line.invoiceHelper, `Line ${index + 1} invoice helper`),
  };
}

function mapPayment(row) {
  return {
    publicId: row.publicId,
    entryType: row.entryType,
    amountMad: row.amountMad,
    currency: row.currency,
    paidOn: row.paidOn,
    paymentMethod: row.paymentMethod,
    reference: row.reference,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

function mapInvoice(row) {
  if (!row) return null;
  const total = decimal(row.totalMad || '0.00', 'Invoice total', MONEY);
  const paid = decimal(row.totalPaidMad || '0.00', 'Paid total', MONEY);
  const refunded = decimal(row.totalRefundedMad || '0.00', 'Refunded total', MONEY);
  return {
    publicId: row.publicId,
    invoiceYear: row.invoiceYear,
    invoiceNumber: row.invoiceNumber,
    invoiceReference: row.invoiceReference,
    status: row.status,
    currency: row.currency,
    subtotalMad: row.subtotalMad,
    taxTotalMad: row.taxTotalMad,
    totalMad: row.totalMad,
    issuedAt: row.issuedAt,
    createdAt: row.createdAt,
    proformaPublicId: row.proformaPublicId,
    proformaNumber: row.proformaNumber,
    customerPublicId: row.customerPublicId,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    customerPhone: row.customerPhone,
    customerAddress: row.customerAddress,
    customerCity: row.customerCity,
    customerIce: row.customerIce,
    totalPaidMad: row.totalPaidMad || '0.00',
    totalRefundedMad: row.totalRefundedMad || '0.00',
    balanceMad: money(total - paid + refunded),
    snapshot: parseJson(row.documentSnapshot, null),
    lines: row.lines || [],
    payments: row.payments || [],
  };
}

async function hydrateInvoice(connection, id) {
  const [rows] = await connection.execute(
    `SELECT i.public_id AS publicId, i.invoice_year AS invoiceYear, i.invoice_number AS invoiceNumber,
            i.invoice_reference AS invoiceReference, i.status, i.currency, i.subtotal_mad AS subtotalMad,
            i.tax_total_mad AS taxTotalMad, i.total_mad AS totalMad, i.document_snapshot AS documentSnapshot,
            i.issued_at AS issuedAt, i.created_at AS createdAt, p.public_id AS proformaPublicId,
            p.proforma_number AS proformaNumber, c.public_id AS customerPublicId, c.full_name AS customerName,
            c.email AS customerEmail, c.phone AS customerPhone, c.address AS customerAddress,
            c.city AS customerCity, c.ice AS customerIce,
            COALESCE(SUM(CASE WHEN pay.entry_type = 'payment' THEN pay.amount_mad ELSE 0 END), 0.00) AS totalPaidMad,
            COALESCE(SUM(CASE WHEN pay.entry_type = 'refund' THEN pay.amount_mad ELSE 0 END), 0.00) AS totalRefundedMad
       FROM invoices i JOIN proformas p ON p.id = i.proforma_id JOIN customers c ON c.id = i.customer_id
       LEFT JOIN payments pay ON pay.invoice_id = i.id
      WHERE i.id = ? GROUP BY i.id LIMIT 1`, [id]
  );
  if (!rows.length) return null;
  const [lines] = await connection.execute(
    `SELECT public_id AS publicId, description, quantity, unit_price_ht_mad AS unitPriceHtMad,
            vat_rate AS vatRate, tax_treatment AS taxTreatment, vehicle_label_snapshot AS vehicleLabelSnapshot,
            DATE_FORMAT(service_date, '%Y-%m-%d') AS serviceDate, direct_cost_mad AS directCostMad, margin_mad AS marginMad,
            prestation_status AS prestationStatus, print_helper AS printHelper, invoice_helper AS invoiceHelper,
            line_subtotal_mad AS lineSubtotalMad, line_tax_mad AS lineTaxMad, line_total_mad AS lineTotalMad,
            sort_order AS sortOrder FROM invoice_lines WHERE invoice_id = ? ORDER BY sort_order, id`, [id]
  );
  const [payments] = await connection.execute(
    `SELECT public_id AS publicId, entry_type AS entryType, amount_mad AS amountMad, currency,
            DATE_FORMAT(paid_on, '%Y-%m-%d') AS paidOn, payment_method AS paymentMethod, reference, note,
            created_by AS createdBy, created_at AS createdAt
       FROM payments WHERE invoice_id = ? ORDER BY paid_on, id`, [id]
  );
  const invoice = mapInvoice({ ...rows[0], lines, payments: payments.map(mapPayment) });
  const totalPaid = BigInt(String(invoice.totalPaidMad).replace('.', ''));
  const totalRefunded = BigInt(String(invoice.totalRefundedMad).replace('.', ''));
  const total = BigInt(String(invoice.totalMad).replace('.', ''));
  invoice.balanceMad = money(total - totalPaid + totalRefunded);
  return invoice;
}

function validateYear(value) {
  const year = Number.parseInt(value, 10);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw validationError('Invoice year is invalid.');
  return year;
}

function validatePositiveInteger(value, label) {
  const text = String(value ?? '').trim();
  if (!/^\d{1,12}$/.test(text)) throw validationError(`${label} must be a non-negative whole number.`);
  return BigInt(text);
}

export async function initializeInvoiceCounter(yearValue, lastNumberValue) {
  const year = validateYear(yearValue);
  const lastNumber = validatePositiveInteger(lastNumberValue, 'Latest invoice number');
  return withTransaction(async (connection) => {
    const [existing] = await connection.execute('SELECT last_number AS lastNumber FROM invoice_counters WHERE invoice_year = ? FOR UPDATE', [year]);
    if (existing.length) throw validationError('This invoice sequence is already initialized.');
    const [invoices] = await connection.execute('SELECT COUNT(*) AS total FROM invoices WHERE invoice_year = ?', [year]);
    if (Number(invoices[0]?.total || 0) > 0) throw validationError('Invoices already exist for this year; the sequence cannot be initialized here.');
    await connection.execute('INSERT INTO invoice_counters (invoice_year, last_number) VALUES (?, ?)', [year, lastNumber.toString()]);
    return { year, lastNumber: lastNumber.toString() };
  });
}

export async function getInvoiceSequences() {
  const rows = await query('SELECT invoice_year AS year, last_number AS lastNumber, updated_at AS updatedAt FROM invoice_counters ORDER BY invoice_year DESC');
  return rows;
}

function allowedRate(rule, value) {
  const target = rateToHundredths(value);
  return rule.vatRates.some((rate) => rateToHundredths(rate) === target);
}

export async function createInvoiceFromProforma(proformaPublicId, actorId = null, issuedAt = new Date()) {
  if (!ID.test(String(proformaPublicId || ''))) throw validationError('A valid proforma ID is required.');
  return withTransaction(async (connection) => {
    const [proformas] = await connection.execute(
      `SELECT p.id, p.public_id AS publicId, p.proforma_number AS proformaNumber, p.status, p.customer_id AS customerId,
              c.public_id AS customerPublicId, c.full_name AS customerName, c.email AS customerEmail,
              c.phone AS customerPhone, c.address AS customerAddress, c.city AS customerCity, c.ice AS customerIce
         FROM proformas p JOIN customers c ON c.id = p.customer_id WHERE p.public_id = ? FOR UPDATE`, [proformaPublicId]
    );
    if (!proformas.length) return null;
    const proforma = proformas[0];
    if (proforma.status !== 'accepted') throw validationError('Only a performed proforma can be converted into an invoice.');
    const [already] = await connection.execute('SELECT id FROM invoices WHERE proforma_id = ? LIMIT 1', [proforma.id]);
    if (already.length) throw validationError('This proforma already has an invoice.');
    const [rules] = await connection.execute(
      `SELECT id, public_id AS publicId, version_label AS versionLabel, effective_on AS effectiveOn,
              vat_rates_json AS vatRates, exempt_cases_text AS exemptCases, zero_rated_cases_text AS zeroRatedCases,
              legal_fields_json AS legalFields, rounding_mode AS roundingMode, invoice_wording AS invoiceWording,
              refund_policy AS refundPolicy FROM tax_rule_versions WHERE is_active = 1 ORDER BY effective_on DESC, id DESC LIMIT 1 FOR UPDATE`
    );
    if (!rules.length) throw validationError('No active tax rule is configured. Add the accountant-confirmed rule first.');
    const rule = {
      ...rules[0], vatRates: parseJson(rules[0].vatRates, []), legalFields: parseJson(rules[0].legalFields, {}),
    };
    const [rawLines] = await connection.execute(
              `SELECT description, DATE_FORMAT(service_date, '%Y-%m-%d') AS serviceDate, quantity, unit_price_ht_mad AS unitPriceHtMad, vat_rate AS vatRate,
              vehicle_label_snapshot AS vehicleLabelSnapshot, direct_cost_mad AS directCostMad, margin_mad AS marginMad,
              prestation_status AS prestationStatus, print_helper AS printHelper, invoice_helper AS invoiceHelper,
              sort_order AS sortOrder
         FROM proforma_lines WHERE proforma_id = ? ORDER BY sort_order, id`, [proforma.id]
    );
    if (!rawLines.length) throw validationError('The proforma has no lines.');
    for (const [index, line] of rawLines.entries()) {
      if (!allowedRate(rule, line.vatRate)) throw validationError(`Line ${index + 1} VAT rate is not present in the active tax rule.`);
    }
    const invoiceRoundingMode = rule.roundingMode === 'down' ? 'half_up' : rule.roundingMode;
    const calculated = calculateInvoice(rawLines, invoiceRoundingMode);
    const date = issuedAt instanceof Date ? issuedAt : new Date(issuedAt);
    if (Number.isNaN(date.getTime())) throw validationError('Invoice date is invalid.');
    const year = date.getUTCFullYear();
    const [counters] = await connection.execute('SELECT last_number AS lastNumber FROM invoice_counters WHERE invoice_year = ? FOR UPDATE', [year]);
    if (!counters.length) throw validationError(`Invoice sequence ${year} is not initialized.`);
    const nextNumber = BigInt(counters[0].lastNumber) + 1n;
    await connection.execute('UPDATE invoice_counters SET last_number = ? WHERE invoice_year = ?', [nextNumber.toString(), year]);
    const reference = `${nextNumber.toString()}/${year}`;
    const invoiceId = publicId();
    const snapshot = {
      snapshotVersion: 1,
      invoiceReference: reference,
      issuedAt: date.toISOString(),
      currency: 'MAD',
      customer: {
        publicId: proforma.customerPublicId, fullName: proforma.customerName, email: proforma.customerEmail,
        phone: proforma.customerPhone, address: proforma.customerAddress, city: proforma.customerCity, ice: proforma.customerIce,
      },
      taxRule: {
        publicId: rule.publicId, versionLabel: rule.versionLabel, effectiveOn: rule.effectiveOn,
        vatRates: rule.vatRates, exemptCases: rule.exemptCases, zeroRatedCases: rule.zeroRatedCases,
        legalFields: rule.legalFields, roundingMode: invoiceRoundingMode, invoiceWording: rule.invoiceWording,
        refundPolicy: rule.refundPolicy,
      },
      lines: calculated.lines,
      totals: { subtotalMad: calculated.subtotalMad, taxTotalMad: calculated.taxTotalMad, totalMad: calculated.totalMad },
    };
    const [inserted] = await connection.execute(
      `INSERT INTO invoices (public_id, invoice_year, invoice_number, invoice_reference, proforma_id, customer_id,
        tax_rule_version_id, status, currency, subtotal_mad, tax_total_mad, total_mad, document_snapshot, issued_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'issued', 'MAD', ?, ?, ?, ?, ?, ?)`,
      [invoiceId, year, nextNumber.toString(), reference, proforma.id, proforma.customerId, rule.id, calculated.subtotalMad,
        calculated.taxTotalMad, calculated.totalMad, JSON.stringify(snapshot), date, actorId]
    );
    for (const [sortOrder, line] of calculated.lines.entries()) {
      await connection.execute(
        `INSERT INTO invoice_lines
          (public_id, invoice_id, description, service_date, quantity, unit_price_ht_mad, vat_rate, tax_treatment,
           vehicle_label_snapshot, line_subtotal_mad, line_tax_mad, line_total_mad, direct_cost_mad, margin_mad,
           prestation_status, print_helper, invoice_helper, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [publicId(), inserted.insertId, line.description, line.serviceDate, line.quantity, line.unitPriceHtMad, line.vatRate,
          line.taxTreatment, line.vehicleLabelSnapshot, line.lineSubtotalMad, line.lineTaxMad, line.lineTotalMad,
          line.directCostMad, line.marginMad, line.prestationStatus, line.printHelper, line.invoiceHelper, sortOrder]
      );
    }
    return hydrateInvoice(connection, inserted.insertId);
  });
}

export async function listInvoices({ page = 1, pageSize = 25 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const rows = await query(
    `SELECT i.id, i.public_id AS publicId, i.invoice_year AS invoiceYear, i.invoice_number AS invoiceNumber,
            i.invoice_reference AS invoiceReference, i.status, i.currency, i.subtotal_mad AS subtotalMad,
            i.tax_total_mad AS taxTotalMad, i.total_mad AS totalMad, i.issued_at AS issuedAt,
            p.public_id AS proformaPublicId, p.proforma_number AS proformaNumber, c.public_id AS customerPublicId,
            c.full_name AS customerName, COALESCE(SUM(CASE WHEN pay.entry_type = 'payment' THEN pay.amount_mad ELSE 0 END), 0.00) AS totalPaidMad,
            COALESCE(SUM(CASE WHEN pay.entry_type = 'refund' THEN pay.amount_mad ELSE 0 END), 0.00) AS totalRefundedMad
       FROM invoices i JOIN proformas p ON p.id = i.proforma_id JOIN customers c ON c.id = i.customer_id
       LEFT JOIN payments pay ON pay.invoice_id = i.id GROUP BY i.id ORDER BY i.id DESC LIMIT ? OFFSET ?`,
    [safePageSize, (safePage - 1) * safePageSize]
  );
  const count = await query('SELECT COUNT(*) AS total FROM invoices');
  return { invoices: rows.map((row) => mapInvoice(row)), page: safePage, pageSize: safePageSize, total: Number(count[0]?.total || 0) };
}

export async function getInvoice(publicIdValue) {
  if (!ID.test(String(publicIdValue || ''))) throw validationError('A valid invoice ID is required.');
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id FROM invoices WHERE public_id = ? LIMIT 1', [publicIdValue]);
    return rows.length ? hydrateInvoice(connection, rows[0].id) : null;
  });
}

export async function updateInvoiceStatus(publicIdValue, status) {
  if (!ID.test(String(publicIdValue || ''))) throw validationError('A valid invoice ID is required.');
  const nextStatus = String(status || '').trim();
  if (!INVOICE_STATUSES.has(nextStatus)) throw validationError('Invoice status must be issued, cancelled or credited.');
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id FROM invoices WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!rows.length) return null;
    await connection.execute('UPDATE invoices SET status = ? WHERE id = ?', [nextStatus, rows[0].id]);
    return hydrateInvoice(connection, rows[0].id);
  });
}

export async function listPayments(invoicePublicId) {
  if (!ID.test(String(invoicePublicId || ''))) throw validationError('A valid invoice ID is required.');
  const rows = await query(
    `SELECT pay.public_id AS publicId, pay.entry_type AS entryType, pay.amount_mad AS amountMad, pay.currency,
            pay.paid_on AS paidOn, pay.payment_method AS paymentMethod, pay.reference, pay.note,
            pay.created_by AS createdBy, pay.created_at AS createdAt
       FROM payments pay JOIN invoices i ON i.id = pay.invoice_id WHERE i.public_id = ? ORDER BY pay.paid_on, pay.id`, [invoicePublicId]
  );
  return { payments: rows.map(mapPayment) };
}

export async function addPayment(invoicePublicId, input, actorId = null) {
  if (!ID.test(String(invoicePublicId || ''))) throw validationError('A valid invoice ID is required.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Payment data must be an object.');
  const entryType = String(input.entryType || '').trim();
  if (!PAYMENT_TYPES.has(entryType)) throw validationError('Payment type must be payment or refund.');
  const amountCents = decimal(input.amountMad, 'Payment amount', MONEY);
  if (amountCents <= 0n) throw validationError('Payment amount must be greater than zero.');
  const paidOn = String(input.paidOn || '').trim();
  if (!DATE.test(paidOn)) throw validationError('Payment date must use YYYY-MM-DD.');
  const paymentMethod = String(input.paymentMethod || '').trim();
  if (!paymentMethod || paymentMethod.length > 60) throw validationError('Payment method is required and must be 60 characters or fewer.');
  const reference = input.reference == null ? null : String(input.reference).trim();
  const note = input.note == null ? null : String(input.note).trim();
  if (reference && reference.length > 160) throw validationError('Payment reference must be 160 characters or fewer.');
  if (note && note.length > 1000) throw validationError('Payment note must be 1000 characters or fewer.');
  return withTransaction(async (connection) => {
    const [invoices] = await connection.execute('SELECT id, total_mad AS totalMad FROM invoices WHERE public_id = ? FOR UPDATE', [invoicePublicId]);
    if (!invoices.length) return null;
    const [totals] = await connection.execute(
      `SELECT COALESCE(SUM(CASE WHEN entry_type = 'payment' THEN amount_mad ELSE 0 END), 0.00) AS paid,
              COALESCE(SUM(CASE WHEN entry_type = 'refund' THEN amount_mad ELSE 0 END), 0.00) AS refunded
         FROM payments WHERE invoice_id = ?`, [invoices[0].id]
    );
    const total = decimal(invoices[0].totalMad, 'Invoice total', MONEY);
    const paid = decimal(totals[0].paid, 'Paid total', MONEY);
    const refunded = decimal(totals[0].refunded, 'Refunded total', MONEY);
    const available = entryType === 'payment' ? total - paid + refunded : paid - refunded;
    if (amountCents > available) {
      const limit = money(available);
      throw validationError(entryType === 'payment'
        ? `Payment exceeds the invoice balance. Maximum payment allowed: ${limit} MAD.`
        : `Refund exceeds the net amount paid. Maximum refund allowed: ${limit} MAD.`);
    }
    const paymentId = publicId();
    await connection.execute(
      `INSERT INTO payments (public_id, invoice_id, entry_type, amount_mad, currency, paid_on, payment_method, reference, note, created_by)
       VALUES (?, ?, ?, ?, 'MAD', ?, ?, ?, ?, ?)`, [paymentId, invoices[0].id, entryType, money(amountCents), paidOn, paymentMethod, reference || null, note || null, actorId]
    );
    const [rows] = await connection.execute(
      `SELECT public_id AS publicId, entry_type AS entryType, amount_mad AS amountMad, currency, paid_on AS paidOn,
              payment_method AS paymentMethod, reference, note, created_by AS createdBy, created_at AS createdAt
         FROM payments WHERE public_id = ?`, [paymentId]
    );
    return mapPayment(rows[0]);
  });
}

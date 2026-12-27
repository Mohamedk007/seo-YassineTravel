import crypto from 'node:crypto';
import { query, withTransaction } from '../db.js';

const ID = /^[a-f0-9]{32}$/i;
const CUSTOMER_ID = /^(?:[a-f0-9]{26}|[a-f0-9]{32})$/i;
const MONEY = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/;
const QTY = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/;
const RATE = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PRESTATION_STATUSES = new Set(['planned', 'confirmed', 'completed', 'cancelled']);
const MAX_CENTS = 999999999999n;
function publicId() { return crypto.randomBytes(16).toString('hex'); }
function validationError(message) { const error = new Error(message); error.code = 'VALIDATION'; error.details = [message]; return error; }
function ensureMoneyCapacity(value, label) {
  if (value > MAX_CENTS) throw validationError(`${label} exceeds the supported MAD amount.`);
  return value;
}
function money(cents) { return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`; }
function decimalText(hundredths) { return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`; }
function roundRatio(numerator, denominator) { return (numerator + denominator / 2n) / denominator; }
function decimalHundredths(value, label, pattern) {
  const text = String(value ?? '');
  if (!pattern.test(text)) throw validationError(`${label} must be a valid decimal with at most two decimals.`);
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}
function decimalCents(value, label) {
  const text = String(value ?? '');
  if (!MONEY.test(text)) throw validationError(`${label} must be a non-negative MAD amount with at most two decimals.`);
  const cents = decimalHundredths(text, label, MONEY);
  if (cents > MAX_CENTS) throw validationError(`${label} exceeds the supported MAD amount.`);
  return cents;
}
function validDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !DATE.test(value)) throw validationError('Service date must use YYYY-MM-DD.');
  const parsed = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw validationError('Service date is invalid.');
  return value;
}

function cleanHelper(value, label) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (text.length > 255) throw validationError(`${label} must be 255 characters or fewer.`);
  return text || null;
}

function prestationStatus(value) {
  const status = value === undefined || value === null || value === '' ? 'planned' : String(value).trim();
  if (!PRESTATION_STATUSES.has(status)) throw validationError('Prestation status is invalid.');
  return status;
}

function decimalCost(value, label) {
  if (value === null || value === undefined || value === '') return 0n;
  return decimalCents(value, label);
}

function hasPrestationInput(line) {
  return ['serviceDate', 'directCostMad', 'prestationStatus', 'printHelper', 'invoiceHelper']
    .some((key) => Object.prototype.hasOwnProperty.call(line, key));
}

function calculateProformaLineInternal(line, index = 0) {
  if (!line || typeof line !== 'object' || Array.isArray(line)) throw validationError(`Line ${index + 1} must be an object.`);
  const description = typeof line.description === 'string' ? line.description.trim() : '';
  if (!description || description.length > 500) throw validationError(`Line ${index + 1} description is required and must be 500 characters or fewer.`);
  const quantityHundredths = decimalHundredths(line.quantity, `Line ${index + 1} quantity`, QTY);
  if (quantityHundredths <= 0n) throw validationError(`Line ${index + 1} quantity must be greater than zero.`);
  const unitCents = decimalCents(line.unitPriceHtMad, `Line ${index + 1} unit price`);
  const vatHundredths = decimalHundredths(line.vatRate, `Line ${index + 1} VAT rate`, RATE);
  if (vatHundredths > 10000n) throw validationError(`Line ${index + 1} VAT rate must be between 0 and 100.`);
  const subtotal = ensureMoneyCapacity(roundRatio(unitCents * quantityHundredths, 100n), `Line ${index + 1} subtotal`);
  const tax = ensureMoneyCapacity(roundRatio(subtotal * vatHundredths, 10000n), `Line ${index + 1} VAT`);
  const total = ensureMoneyCapacity(subtotal + tax, `Line ${index + 1} total`);
  const directCost = decimalCost(line.directCostMad, `Line ${index + 1} direct cost`);
  const margin = total - directCost;
  const vehiclePublicId = line.vehiclePublicId ? String(line.vehiclePublicId) : null;
  if (vehiclePublicId && !ID.test(vehiclePublicId)) throw validationError(`Line ${index + 1} vehicle ID is invalid.`);
  return {
    description,
    serviceDate: validDate(line.serviceDate),
    quantity: decimalText(quantityHundredths),
    unitPriceHtMad: money(unitCents),
    vatRate: decimalText(vatHundredths),
    lineSubtotalMad: money(subtotal),
    lineTaxMad: money(tax),
    lineTotalMad: money(total),
    directCostMad: money(directCost),
    marginMad: money(margin),
    prestationStatus: prestationStatus(line.prestationStatus),
    printHelper: cleanHelper(line.printHelper, 'Print helper'),
    invoiceHelper: cleanHelper(line.invoiceHelper, 'Invoice helper'),
    vehiclePublicId,
  };
}

export function calculateProformaLine(line, index = 0) {
  const normalized = calculateProformaLineInternal(line, index);
  if (hasPrestationInput(line)) return normalized;
  const { serviceDate, directCostMad, marginMad, prestationStatus, printHelper, invoiceHelper, ...legacy } = normalized;
  return legacy;
}

export function calculateProforma(lines) {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100) throw validationError('A proforma must contain between 1 and 100 lines.');
  const normalizedLines = lines.map(calculateProformaLine);
  const subtotal = normalizedLines.reduce((sum, line) => ensureMoneyCapacity(sum + decimalCents(line.lineSubtotalMad, 'Subtotal'), 'Proforma subtotal'), 0n);
  const tax = normalizedLines.reduce((sum, line) => ensureMoneyCapacity(sum + decimalCents(line.lineTaxMad, 'Tax'), 'Proforma VAT total'), 0n);
  const total = ensureMoneyCapacity(subtotal + tax, 'Proforma total');
  return { lines: normalizedLines, subtotalMad: money(subtotal), taxTotalMad: money(tax), totalMad: money(total) };
}

export function validateCustomerId(value) {
  if (typeof value !== 'string' || !CUSTOMER_ID.test(value)) throw validationError('A valid client ID is required.');
  return value;
}

async function hydrate(connection, id) {
  const [headers] = await connection.execute(
    `SELECT p.public_id AS publicId, p.proforma_number AS proformaNumber, p.status, p.currency,
            p.subtotal_mad AS subtotalMad, p.tax_total_mad AS taxTotalMad, p.total_mad AS totalMad,
            i.public_id AS invoicePublicId, i.invoice_reference AS invoiceReference, i.status AS invoiceStatus,
            p.created_at AS createdAt, p.issued_at AS issuedAt,
            l.enquiry_reference AS enquiryReference,
            c.public_id AS customerPublicId, c.full_name AS customerName, c.email AS customerEmail,
            c.phone AS customerPhone, c.address AS customerAddress, c.city AS customerCity, c.ice AS customerIce
       FROM proformas p JOIN customers c ON c.id = p.customer_id
       LEFT JOIN invoices i ON i.proforma_id = p.id
       LEFT JOIN leads l ON l.id = p.lead_id WHERE p.id = ? LIMIT 1`, [id]
  );
  if (!headers.length) return null;
  const [lines] = await connection.execute(
    `SELECT l.public_id AS publicId, l.description, l.quantity, l.unit_price_ht_mad AS unitPriceHtMad,
            l.vat_rate AS vatRate, l.line_subtotal_mad AS lineSubtotalMad, l.line_tax_mad AS lineTaxMad,
            l.line_total_mad AS lineTotalMad, l.vehicle_label_snapshot AS vehicleLabelSnapshot,
            DATE_FORMAT(l.service_date, '%Y-%m-%d') AS serviceDate, l.direct_cost_mad AS directCostMad, l.margin_mad AS marginMad,
            l.prestation_status AS prestationStatus, l.print_helper AS printHelper, l.invoice_helper AS invoiceHelper
       FROM proforma_lines l WHERE l.proforma_id = ? ORDER BY l.sort_order, l.id`, [id]
  );
  return { ...headers[0], lines };
}

export async function createProforma(input, actorId = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Proforma data must be an object.');
  const customerPublicId = validateCustomerId(input.customerPublicId);
  const calculated = calculateProforma(input.lines);
  const persistedLines = input.lines.map((line, index) => {
    if (hasPrestationInput(line)) return calculated.lines[index];
    return calculateProformaLineInternal(line, index);
  });
  const proformaId = publicId();
  return withTransaction(async (connection) => {
    const [customers] = await connection.execute('SELECT id FROM customers WHERE public_id = ? FOR UPDATE', [customerPublicId]);
    if (!customers.length) throw validationError('Client was not found.');
    const [created] = await connection.execute(
      `INSERT INTO proformas (public_id, proforma_number, customer_id, status, currency, subtotal_mad, tax_total_mad, total_mad, created_by, updated_by)
       VALUES (?, NULL, ?, 'draft', 'MAD', ?, ?, ?, ?, ?)`,
      [proformaId, customers[0].id, calculated.subtotalMad, calculated.taxTotalMad, calculated.totalMad, actorId, actorId]
    );
    for (const [sortOrder, line] of persistedLines.entries()) {
      let vehicleId = null;
      let vehicleSnapshot = null;
      if (line.vehiclePublicId) {
        const [vehicles] = await connection.execute('SELECT id, make, registration FROM fleet_vehicles WHERE public_id = ? FOR UPDATE', [line.vehiclePublicId]);
        if (!vehicles.length) throw validationError(`Line ${sortOrder + 1} vehicle was not found.`);
        vehicleId = vehicles[0].id;
        vehicleSnapshot = `${vehicles[0].make} · ${vehicles[0].registration}`;
      }
      await connection.execute(
        `INSERT INTO proforma_lines
          (public_id, proforma_id, vehicle_id, vehicle_label_snapshot, description, service_date, quantity,
           unit_price_ht_mad, vat_rate, line_subtotal_mad, line_tax_mad, line_total_mad, direct_cost_mad,
           margin_mad, prestation_status, print_helper, invoice_helper, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [publicId(), created.insertId, vehicleId, vehicleSnapshot, line.description, line.serviceDate, line.quantity,
          line.unitPriceHtMad, line.vatRate, line.lineSubtotalMad, line.lineTaxMad, line.lineTotalMad,
          line.directCostMad, line.marginMad, line.prestationStatus, line.printHelper, line.invoiceHelper, sortOrder]
      );
    }
    return hydrate(connection, created.insertId);
  });
}

export async function addProformaLine(publicIdValue, input, actorId = null) {
  if (!ID.test(String(publicIdValue || ''))) throw validationError('A valid proforma ID is required.');
  const calculated = calculateProformaLine(input);
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, status FROM proformas WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!rows.length) return null;
    if (!['draft', 'issued'].includes(rows[0].status)) throw validationError('Prestations can only be added before the proforma is performed or cancelled.');
    const proformaId = rows[0].id;
    let vehicleId = null;
    let vehicleSnapshot = null;
    if (calculated.vehiclePublicId) {
      const [vehicles] = await connection.execute('SELECT id, make, registration FROM fleet_vehicles WHERE public_id = ? FOR UPDATE', [calculated.vehiclePublicId]);
      if (!vehicles.length) throw validationError('Selected vehicle was not found.');
      vehicleId = vehicles[0].id;
      vehicleSnapshot = `${vehicles[0].make} · ${vehicles[0].registration}`;
    }
    const [existing] = await connection.execute('SELECT COALESCE(MAX(sort_order), -1) AS lastSortOrder FROM proforma_lines WHERE proforma_id = ?', [proformaId]);
    const sortOrder = Number(existing[0]?.lastSortOrder ?? -1) + 1;
    if (sortOrder >= 100) throw validationError('A proforma can contain at most 100 prestations.');
    await connection.execute(
      `INSERT INTO proforma_lines (public_id, proforma_id, vehicle_id, vehicle_label_snapshot, description, service_date, quantity,
        unit_price_ht_mad, vat_rate, line_subtotal_mad, line_tax_mad, line_total_mad, direct_cost_mad, margin_mad,
        prestation_status, print_helper, invoice_helper, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId(), proformaId, vehicleId, vehicleSnapshot, calculated.description, calculated.serviceDate, calculated.quantity,
        calculated.unitPriceHtMad, calculated.vatRate, calculated.lineSubtotalMad, calculated.lineTaxMad, calculated.lineTotalMad,
        calculated.directCostMad, calculated.marginMad, calculated.prestationStatus, calculated.printHelper, calculated.invoiceHelper, sortOrder]
    );
    const [totals] = await connection.execute(
      `SELECT COALESCE(SUM(line_subtotal_mad), 0.00) AS subtotalMad, COALESCE(SUM(line_tax_mad), 0.00) AS taxTotalMad,
              COALESCE(SUM(line_total_mad), 0.00) AS totalMad FROM proforma_lines WHERE proforma_id = ?`, [proformaId]
    );
    await connection.execute('UPDATE proformas SET subtotal_mad = ?, tax_total_mad = ?, total_mad = ?, updated_by = ? WHERE id = ?',
      [totals[0].subtotalMad, totals[0].taxTotalMad, totals[0].totalMad, actorId, proformaId]);
    return hydrate(connection, proformaId);
  });
}

export async function duplicateProformaLine(publicIdValue, linePublicIdValue, actorId = null) {
  if (!ID.test(String(publicIdValue || '')) || !ID.test(String(linePublicIdValue || ''))) throw validationError('Valid proforma and prestation IDs are required.');
  return withTransaction(async (connection) => {
    const [proformas] = await connection.execute('SELECT id, status FROM proformas WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!proformas.length) return null;
    if (!['draft', 'issued'].includes(proformas[0].status)) throw validationError('Prestations can only be duplicated before the proforma is performed or cancelled.');
    const [lines] = await connection.execute(
      `SELECT description, service_date AS serviceDate, quantity, unit_price_ht_mad AS unitPriceHtMad, vat_rate AS vatRate,
              line_subtotal_mad AS lineSubtotalMad, line_tax_mad AS lineTaxMad, line_total_mad AS lineTotalMad,
              vehicle_id AS vehicleId, vehicle_label_snapshot AS vehicleLabelSnapshot, direct_cost_mad AS directCostMad,
              margin_mad AS marginMad, prestation_status AS prestationStatus, print_helper AS printHelper, invoice_helper AS invoiceHelper
         FROM proforma_lines WHERE public_id = ? AND proforma_id = ? FOR UPDATE`, [linePublicIdValue, proformas[0].id]
    );
    if (!lines.length) return undefined;
    const [existing] = await connection.execute('SELECT COALESCE(MAX(sort_order), -1) AS lastSortOrder FROM proforma_lines WHERE proforma_id = ?', [proformas[0].id]);
    const sortOrder = Number(existing[0]?.lastSortOrder ?? -1) + 1;
    if (sortOrder >= 100) throw validationError('A proforma can contain at most 100 prestations.');
    const line = lines[0];
    await connection.execute(
      `INSERT INTO proforma_lines
        (public_id, proforma_id, vehicle_id, vehicle_label_snapshot, description, service_date, quantity,
         unit_price_ht_mad, vat_rate, line_subtotal_mad, line_tax_mad, line_total_mad, direct_cost_mad,
         margin_mad, prestation_status, print_helper, invoice_helper, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [publicId(), proformas[0].id, line.vehicleId, line.vehicleLabelSnapshot, line.description, line.serviceDate, line.quantity,
        line.unitPriceHtMad, line.vatRate, line.lineSubtotalMad, line.lineTaxMad, line.lineTotalMad, line.directCostMad,
        line.marginMad, 'planned', line.printHelper, line.invoiceHelper, sortOrder]
    );
    const [totals] = await connection.execute(
      `SELECT COALESCE(SUM(line_subtotal_mad), 0.00) AS subtotalMad, COALESCE(SUM(line_tax_mad), 0.00) AS taxTotalMad,
              COALESCE(SUM(line_total_mad), 0.00) AS totalMad FROM proforma_lines WHERE proforma_id = ?`, [proformas[0].id]
    );
    await connection.execute('UPDATE proformas SET subtotal_mad = ?, tax_total_mad = ?, total_mad = ?, updated_by = ? WHERE id = ?',
      [totals[0].subtotalMad, totals[0].taxTotalMad, totals[0].totalMad, actorId, proformas[0].id]);
    return hydrate(connection, proformas[0].id);
  });
}

export async function updateProformaLine(publicIdValue, linePublicIdValue, input, actorId = null) {
  if (!ID.test(String(publicIdValue || '')) || !ID.test(String(linePublicIdValue || ''))) throw validationError('Valid proforma and prestation IDs are required.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Prestation data must be an object.');
  return withTransaction(async (connection) => {
    const [proformas] = await connection.execute('SELECT id, status FROM proformas WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!proformas.length) return null;
    if (!['draft', 'issued'].includes(proformas[0].status)) throw validationError('Prestations can only be edited before the proforma is performed or cancelled.');
    const [lines] = await connection.execute(
      `SELECT description, DATE_FORMAT(service_date, '%Y-%m-%d') AS serviceDate, quantity, unit_price_ht_mad AS unitPriceHtMad,
              vat_rate AS vatRate, direct_cost_mad AS directCostMad, prestation_status AS prestationStatus,
              print_helper AS printHelper, invoice_helper AS invoiceHelper
         FROM proforma_lines WHERE public_id = ? AND proforma_id = ? FOR UPDATE`, [linePublicIdValue, proformas[0].id]
    );
    if (!lines.length) return undefined;
    const existing = lines[0];
    const calculated = calculateProformaLine({
      description: Object.prototype.hasOwnProperty.call(input, 'description') ? input.description : existing.description,
      serviceDate: Object.prototype.hasOwnProperty.call(input, 'serviceDate') ? input.serviceDate : existing.serviceDate,
      quantity: existing.quantity,
      unitPriceHtMad: existing.unitPriceHtMad,
      vatRate: existing.vatRate,
      directCostMad: existing.directCostMad,
      prestationStatus: Object.prototype.hasOwnProperty.call(input, 'prestationStatus') ? input.prestationStatus : existing.prestationStatus,
      printHelper: existing.printHelper,
      invoiceHelper: existing.invoiceHelper,
    });
    await connection.execute(
      `UPDATE proforma_lines
          SET description = ?, service_date = ?, line_subtotal_mad = ?, line_tax_mad = ?, line_total_mad = ?,
              direct_cost_mad = ?, margin_mad = ?, prestation_status = ?
        WHERE public_id = ? AND proforma_id = ?`,
      [calculated.description, calculated.serviceDate, calculated.lineSubtotalMad, calculated.lineTaxMad, calculated.lineTotalMad,
        calculated.directCostMad, calculated.marginMad, calculated.prestationStatus, linePublicIdValue, proformas[0].id]
    );
    const [totals] = await connection.execute(
      `SELECT COALESCE(SUM(line_subtotal_mad), 0.00) AS subtotalMad, COALESCE(SUM(line_tax_mad), 0.00) AS taxTotalMad,
              COALESCE(SUM(line_total_mad), 0.00) AS totalMad FROM proforma_lines WHERE proforma_id = ?`, [proformas[0].id]
    );
    await connection.execute('UPDATE proformas SET subtotal_mad = ?, tax_total_mad = ?, total_mad = ?, updated_by = ? WHERE id = ?',
      [totals[0].subtotalMad, totals[0].taxTotalMad, totals[0].totalMad, actorId, proformas[0].id]);
    return hydrate(connection, proformas[0].id);
  });
}

export async function deleteProformaLine(publicIdValue, linePublicIdValue, actorId = null) {
  if (!ID.test(String(publicIdValue || '')) || !ID.test(String(linePublicIdValue || ''))) throw validationError('Valid proforma and prestation IDs are required.');
  return withTransaction(async (connection) => {
    const [proformas] = await connection.execute('SELECT id, status FROM proformas WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!proformas.length) return null;
    if (!['draft', 'issued'].includes(proformas[0].status)) throw validationError('Prestations can only be deleted before the proforma is performed or cancelled.');
    const [lines] = await connection.execute('SELECT id FROM proforma_lines WHERE public_id = ? AND proforma_id = ? FOR UPDATE', [linePublicIdValue, proformas[0].id]);
    if (!lines.length) return undefined;
    await connection.execute('DELETE FROM proforma_lines WHERE id = ?', [lines[0].id]);
    const [totals] = await connection.execute(
      `SELECT COALESCE(SUM(line_subtotal_mad), 0.00) AS subtotalMad, COALESCE(SUM(line_tax_mad), 0.00) AS taxTotalMad,
              COALESCE(SUM(line_total_mad), 0.00) AS totalMad FROM proforma_lines WHERE proforma_id = ?`, [proformas[0].id]
    );
    await connection.execute('UPDATE proformas SET subtotal_mad = ?, tax_total_mad = ?, total_mad = ?, updated_by = ? WHERE id = ?',
      [totals[0].subtotalMad, totals[0].taxTotalMad, totals[0].totalMad, actorId, proformas[0].id]);
    return hydrate(connection, proformas[0].id);
  });
}

export async function markProformaPerformed(publicIdValue, actorId = null) {
  if (!ID.test(String(publicIdValue || ''))) throw validationError('A valid proforma ID is required.');
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, status FROM proformas WHERE public_id = ? FOR UPDATE', [publicIdValue]);
    if (!rows.length) return null;
    if (rows[0].status !== 'issued') throw validationError('Only a numbered proforma can be marked as performed.');
    const [lines] = await connection.execute('SELECT id FROM proforma_lines WHERE proforma_id = ? AND prestation_status <> \'cancelled\' FOR UPDATE', [rows[0].id]);
    if (!lines.length) throw validationError('The proforma has no active prestations.');
    await connection.execute('UPDATE proforma_lines SET prestation_status = \'completed\' WHERE proforma_id = ? AND prestation_status <> \'cancelled\'', [rows[0].id]);
    await connection.execute('UPDATE proformas SET status = \'accepted\', issued_at = NOW(), updated_by = ? WHERE id = ?', [actorId, rows[0].id]);
    return hydrate(connection, rows[0].id);
  });
}

export async function listProformas({ page = 1, pageSize = 25 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const rows = await query(
    `SELECT p.public_id AS publicId, p.proforma_number AS proformaNumber, p.status, p.currency,
            p.subtotal_mad AS subtotalMad, p.tax_total_mad AS taxTotalMad, p.total_mad AS totalMad, p.created_at AS createdAt,
            i.public_id AS invoicePublicId, i.invoice_reference AS invoiceReference, i.status AS invoiceStatus,
            l.enquiry_reference AS enquiryReference,
            c.public_id AS customerPublicId, c.full_name AS customerName
       FROM proformas p JOIN customers c ON c.id = p.customer_id
       LEFT JOIN invoices i ON i.proforma_id = p.id
       LEFT JOIN leads l ON l.id = p.lead_id
      ORDER BY p.id DESC LIMIT ? OFFSET ?`, [safePageSize, (safePage - 1) * safePageSize]
  );
  const [count] = await query('SELECT COUNT(*) AS total FROM proformas');
  return { proformas: rows, page: safePage, pageSize: safePageSize, total: Number(count?.total || 0) };
}

export async function getProforma(publicIdValue) {
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id FROM proformas WHERE public_id = ? LIMIT 1', [String(publicIdValue || '').slice(0, 32)]);
    return rows.length ? hydrate(connection, rows[0].id) : null;
  });
}

export async function validateAndNumberProforma(publicIdValue, actorId = null) {
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, status, proforma_number FROM proformas WHERE public_id = ? FOR UPDATE', [String(publicIdValue || '').slice(0, 32)]);
    if (!rows.length) return null;
    if (rows[0].status !== 'draft') throw validationError('Only draft proformas can be validated.');
    if (rows[0].proforma_number) return hydrate(connection, rows[0].id);
    await connection.execute('INSERT IGNORE INTO proforma_counters (id, last_number) VALUES (1, 0)');
    const [counters] = await connection.execute('SELECT last_number FROM proforma_counters WHERE id = 1 FOR UPDATE');
    const next = BigInt(counters[0].last_number) + 1n;
    const number = `PF-${next.toString().padStart(3, '0')}`;
    await connection.execute('UPDATE proforma_counters SET last_number = ? WHERE id = 1', [next.toString()]);
    await connection.execute('UPDATE proformas SET proforma_number = ?, status = \'issued\', issued_at = NOW(), updated_by = ? WHERE id = ?', [number, actorId, rows[0].id]);
    return hydrate(connection, rows[0].id);
  });
}

export async function updateProformaStatus(publicIdValue, status, actorId = null) {
  if (status !== 'cancelled') {
    if (status === 'accepted') throw validationError('Use the performed action to confirm completed prestations.');
    if (status === 'issued') {
      throw validationError('Use the validation action to assign a proforma number before issuing.');
    }
    throw validationError('Proforma status is invalid.');
  }
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id, status, proforma_number FROM proformas WHERE public_id = ? FOR UPDATE', [String(publicIdValue || '').slice(0, 32)]);
    if (!rows.length) return null;
    if (rows[0].status !== 'issued' && !(rows[0].status === 'draft' && status === 'cancelled')) {
      throw validationError('Only issued proformas can be accepted, and only draft or issued proformas can be cancelled.');
    }
    if (status === 'accepted' && !rows[0].proforma_number) {
      throw validationError('Only numbered proformas can be accepted.');
    }
    await connection.execute('UPDATE proformas SET status = ?, issued_at = ?, updated_by = ? WHERE id = ?', [status, status === 'accepted' ? new Date() : null, actorId, rows[0].id]);
    return hydrate(connection, rows[0].id);
  });
}

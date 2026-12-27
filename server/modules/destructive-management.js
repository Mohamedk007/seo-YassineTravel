import { withTransaction } from '../db.js';

const ID = /^[a-f0-9]{32}$/i;
const CUSTOMER_ID = /^(?:[a-f0-9]{26}|[a-f0-9]{32})$/i;
const CONFIRMATION = 'SUPPRIMER';

function validationError(message) {
  const error = new Error(message);
  error.code = 'VALIDATION';
  error.details = [message];
  return error;
}

function normalizeReason(value) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason || reason.length > 500) throw validationError('A deletion reason is required and must be 500 characters or fewer.');
  return reason;
}

export function validateDestructiveRequest(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Deletion data must be an object.');
  if (input.confirmation !== CONFIRMATION) throw validationError(`Type ${CONFIRMATION} to confirm this permanent deletion.`);
  return { reason: normalizeReason(input.reason) };
}

function normalizeIds(values, pattern, label) {
  if (!Array.isArray(values) || values.length < 1 || values.length > 100) {
    throw validationError(`${label} must contain between 1 and 100 IDs.`);
  }
  const ids = [...new Set(values.map((value) => String(value || '').trim()))];
  if (ids.some((value) => !pattern.test(value))) throw validationError(`${label} contains an invalid ID.`);
  return ids;
}

async function deleteInvoiceById(connection, invoiceId) {
  const [rows] = await connection.execute('SELECT public_id AS publicId FROM invoices WHERE id = ? FOR UPDATE', [invoiceId]);
  if (!rows.length) return null;
  await connection.execute('DELETE FROM payments WHERE invoice_id = ?', [invoiceId]);
  await connection.execute('DELETE FROM invoice_lines WHERE invoice_id = ?', [invoiceId]);
  await connection.execute('DELETE FROM invoices WHERE id = ?', [invoiceId]);
  return rows[0].publicId;
}

async function deleteProformaById(connection, proformaId) {
  const [rows] = await connection.execute('SELECT public_id AS publicId FROM proformas WHERE id = ? FOR UPDATE', [proformaId]);
  if (!rows.length) return null;
  const [invoices] = await connection.execute('SELECT id FROM invoices WHERE proforma_id = ? FOR UPDATE', [proformaId]);
  const deletedInvoiceIds = [];
  for (const invoice of invoices) {
    const publicId = await deleteInvoiceById(connection, invoice.id);
    if (publicId) deletedInvoiceIds.push(publicId);
  }
  await connection.execute('DELETE FROM proforma_lines WHERE proforma_id = ?', [proformaId]);
  await connection.execute('DELETE FROM proformas WHERE id = ?', [proformaId]);
  return { publicId: rows[0].publicId, invoicePublicIds: deletedInvoiceIds };
}

export async function deleteInvoice(publicIdValue) {
  const publicId = String(publicIdValue || '').trim();
  if (!ID.test(publicId)) throw validationError('A valid invoice ID is required.');
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id FROM invoices WHERE public_id = ? FOR UPDATE', [publicId]);
    if (!rows.length) return null;
    await deleteInvoiceById(connection, rows[0].id);
    return { publicId };
  });
}

export async function deleteInvoices(publicIds) {
  const ids = normalizeIds(publicIds, ID, 'Invoice IDs');
  return withTransaction(async (connection) => {
    const deleted = [];
    for (const publicId of ids) {
      const [rows] = await connection.execute('SELECT id FROM invoices WHERE public_id = ? FOR UPDATE', [publicId]);
      if (!rows.length) continue;
      await deleteInvoiceById(connection, rows[0].id);
      deleted.push(publicId);
    }
    return { deleted };
  });
}

export async function deleteProforma(publicIdValue) {
  const publicId = String(publicIdValue || '').trim();
  if (!ID.test(publicId)) throw validationError('A valid proforma ID is required.');
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute('SELECT id FROM proformas WHERE public_id = ? FOR UPDATE', [publicId]);
    if (!rows.length) return null;
    return deleteProformaById(connection, rows[0].id);
  });
}

export async function deleteProformas(publicIds) {
  const ids = normalizeIds(publicIds, ID, 'Proforma IDs');
  return withTransaction(async (connection) => {
    const deleted = [];
    const deletedInvoices = [];
    for (const publicId of ids) {
      const [rows] = await connection.execute('SELECT id FROM proformas WHERE public_id = ? FOR UPDATE', [publicId]);
      if (!rows.length) continue;
      const result = await deleteProformaById(connection, rows[0].id);
      if (result) {
        deleted.push(result.publicId);
        deletedInvoices.push(...result.invoicePublicIds);
      }
    }
    return { deleted, deletedInvoices };
  });
}

export async function deleteCustomer(publicIdValue) {
  const publicId = String(publicIdValue || '').trim();
  if (!CUSTOMER_ID.test(publicId)) throw validationError('A valid customer ID is required.');
  return withTransaction(async (connection) => {
    const [customers] = await connection.execute('SELECT id FROM customers WHERE public_id = ? FOR UPDATE', [publicId]);
    if (!customers.length) return null;
    const [proformas] = await connection.execute('SELECT id FROM proformas WHERE customer_id = ? FOR UPDATE', [customers[0].id]);
    const deletedProformas = [];
    const deletedInvoices = [];
    for (const proforma of proformas) {
      const result = await deleteProformaById(connection, proforma.id);
      if (result) {
        deletedProformas.push(result.publicId);
        deletedInvoices.push(...result.invoicePublicIds);
      }
    }
    await connection.execute('DELETE FROM customers WHERE id = ?', [customers[0].id]);
    return { publicId, deletedProformas, deletedInvoices };
  });
}

export async function deleteCustomers(publicIds) {
  const ids = normalizeIds(publicIds, CUSTOMER_ID, 'Customer IDs');
  return withTransaction(async (connection) => {
    const deleted = [];
    const deletedProformas = [];
    const deletedInvoices = [];
    for (const publicId of ids) {
      const [customers] = await connection.execute('SELECT id FROM customers WHERE public_id = ? FOR UPDATE', [publicId]);
      if (!customers.length) continue;
      const [proformas] = await connection.execute('SELECT id FROM proformas WHERE customer_id = ? FOR UPDATE', [customers[0].id]);
      for (const proforma of proformas) {
        const result = await deleteProformaById(connection, proforma.id);
        if (result) {
          deletedProformas.push(result.publicId);
          deletedInvoices.push(...result.invoicePublicIds);
        }
      }
      await connection.execute('DELETE FROM customers WHERE id = ?', [customers[0].id]);
      deleted.push(publicId);
    }
    return { deleted, deletedProformas, deletedInvoices };
  });
}

export async function deletePayment(invoicePublicId, paymentPublicId) {
  const invoiceIdValue = String(invoicePublicId || '').trim();
  const paymentIdValue = String(paymentPublicId || '').trim();
  if (!ID.test(invoiceIdValue) || !ID.test(paymentIdValue)) throw validationError('Valid invoice and payment IDs are required.');
  return withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      `SELECT pay.id FROM payments pay JOIN invoices i ON i.id = pay.invoice_id
        WHERE i.public_id = ? AND pay.public_id = ? FOR UPDATE`, [invoiceIdValue, paymentIdValue]
    );
    if (!rows.length) return null;
    await connection.execute('DELETE FROM payments WHERE id = ?', [rows[0].id]);
    return { invoicePublicId: invoiceIdValue, paymentPublicId: paymentIdValue };
  });
}

export const DESTRUCTIVE_CONFIRMATION = CONFIRMATION;

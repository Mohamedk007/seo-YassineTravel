import crypto from 'node:crypto';
import { query, withTransaction } from '../db.js';

const ID = /^[a-f0-9]{32}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RATE = /^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/;
const ROUNDING_MODES = new Set(['half_up', 'half_even', 'down']);
const REFUND_POLICIES = new Set(['credit_note_required', 'refund_record_only', 'accountant_review']);

function publicId() {
  return crypto.randomBytes(16).toString('hex');
}

function validationError(message) {
  const error = new Error(message);
  error.code = 'VALIDATION';
  error.details = [message];
  return error;
}

function requiredText(value, label, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > maxLength) throw validationError(`${label} is required and must be ${maxLength} characters or fewer.`);
  return text;
}

function normalizeRate(value, label) {
  const text = String(value ?? '').trim();
  if (!RATE.test(text)) throw validationError(`${label} must be a non-negative percentage with at most two decimals.`);
  const [whole, fraction = ''] = text.split('.');
  const hundredths = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (hundredths > 10000n) throw validationError(`${label} must be between 0 and 100.`);
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

function normalizeRates(value) {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',').map((item) => item.trim()).filter(Boolean)
      : [];
  if (values.length > 50) throw validationError('At most 50 VAT rates may be configured.');
  const rates = [...new Set(values.map((item, index) => normalizeRate(item, `VAT rate ${index + 1}`)))];
  if (!rates.length) throw validationError('At least one VAT rate is required, including 0 if applicable.');
  return rates.sort((a, b) => Number(a) - Number(b));
}

function normalizeLegalFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw validationError('Required legal fields must be an object of labels and values.');
  const entries = Object.entries(value);
  if (!entries.length) throw validationError('At least one required legal field must be provided.');
  if (entries.length > 40) throw validationError('At most 40 legal fields may be configured.');
  return Object.fromEntries(entries.map(([key, item]) => {
    const label = String(key).trim();
    const fieldValue = typeof item === 'string' ? item.trim() : String(item ?? '').trim();
    if (!/^[\wÀ-ÿ .:/()-]{1,80}$/u.test(label) || !fieldValue || fieldValue.length > 500) throw validationError('Each legal field must have a short label and non-empty value.');
    return [label, fieldValue];
  }));
}

export function validateTaxRuleInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw validationError('Tax rule data must be an object.');
  const versionLabel = requiredText(input.versionLabel, 'Tax rule version', 80);
  const effectiveOn = String(input.effectiveOn || '').trim();
  if (!DATE.test(effectiveOn)) throw validationError('Tax rule effective date must use YYYY-MM-DD.');
  const vatRates = normalizeRates(input.vatRates);
  const exemptCases = requiredText(input.exemptCases, 'Exempt cases', 4000);
  const zeroRatedCases = requiredText(input.zeroRatedCases, 'Zero-rated cases', 4000);
  const legalFields = normalizeLegalFields(input.legalFields);
  const roundingMode = String(input.roundingMode || '').trim();
  if (!ROUNDING_MODES.has(roundingMode)) throw validationError('Rounding mode is invalid.');
  const invoiceWording = requiredText(input.invoiceWording, 'Invoice wording', 4000);
  const refundPolicy = String(input.refundPolicy || '').trim();
  if (!REFUND_POLICIES.has(refundPolicy)) throw validationError('Refund policy is invalid.');
  return { versionLabel, effectiveOn, vatRates, exemptCases, zeroRatedCases, legalFields, roundingMode, invoiceWording, refundPolicy };
}

function parseJson(value, fallback) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

function mapRule(row) {
  if (!row) return null;
  return {
    id: row.id,
    publicId: row.publicId,
    versionLabel: row.versionLabel,
    effectiveOn: row.effectiveOn,
    vatRates: parseJson(row.vatRates, []),
    exemptCases: row.exemptCases,
    zeroRatedCases: row.zeroRatedCases,
    legalFields: parseJson(row.legalFields, {}),
    roundingMode: row.roundingMode,
    invoiceWording: row.invoiceWording,
    refundPolicy: row.refundPolicy,
    isActive: Boolean(row.isActive),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

const SELECT = `SELECT id, public_id AS publicId, version_label AS versionLabel, effective_on AS effectiveOn,
  vat_rates_json AS vatRates, exempt_cases_text AS exemptCases, zero_rated_cases_text AS zeroRatedCases,
  legal_fields_json AS legalFields, rounding_mode AS roundingMode, invoice_wording AS invoiceWording,
  refund_policy AS refundPolicy, is_active AS isActive, created_by AS createdBy, created_at AS createdAt
  FROM tax_rule_versions`;

export async function getActiveTaxRule() {
  const rows = await query(`${SELECT} WHERE is_active = 1 ORDER BY effective_on DESC, id DESC LIMIT 1`);
  return mapRule(rows[0] || null);
}

export async function listTaxRules({ page = 1, pageSize = 25 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safePageSize = Math.min(100, Math.max(1, Number.parseInt(pageSize, 10) || 25));
  const rows = await query(`${SELECT} ORDER BY id DESC LIMIT ? OFFSET ?`, [safePageSize, (safePage - 1) * safePageSize]);
  const count = await query('SELECT COUNT(*) AS total FROM tax_rule_versions');
  return { taxRules: rows.map(mapRule), page: safePage, pageSize: safePageSize, total: Number(count[0]?.total || 0) };
}

export async function createTaxRule(input, actorId = null) {
  const rule = validateTaxRuleInput(input);
  const id = publicId();
  return withTransaction(async (connection) => {
    await connection.execute('UPDATE tax_rule_versions SET is_active = 0 WHERE is_active = 1');
    const [result] = await connection.execute(
      `INSERT INTO tax_rule_versions
        (public_id, version_label, effective_on, vat_rates_json, exempt_cases_text, zero_rated_cases_text,
         legal_fields_json, rounding_mode, invoice_wording, refund_policy, is_active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [id, rule.versionLabel, rule.effectiveOn, JSON.stringify(rule.vatRates), rule.exemptCases, rule.zeroRatedCases,
        JSON.stringify(rule.legalFields), rule.roundingMode, rule.invoiceWording, rule.refundPolicy, actorId]
    );
    const rows = await connection.execute(`${SELECT} WHERE id = ? LIMIT 1`, [result.insertId]);
    return mapRule(rows[0][0]);
  });
}

export function rateToHundredths(value) {
  const normalized = normalizeRate(value, 'VAT rate');
  const [whole, fraction] = normalized.split('.');
  return BigInt(whole) * 100n + BigInt(fraction);
}

export const taxRuleConstants = {
  roundingModes: [...ROUNDING_MODES],
  refundPolicies: [...REFUND_POLICIES],
};

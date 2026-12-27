import crypto from 'node:crypto';

export const OUTREACH_FIELDS = [
  'email',
  'name',
  'company',
  'country',
  'type',
  'language',
  'source',
  'consent',
  'consentReason',
];

const MAX_CSV_BYTES = 200 * 1024;
const MAX_ROWS = 1000;
const MAX_FIELD_LENGTH = 500;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_VARIABLES = new Set(['name', 'company']);
const HEADER_ALIASES = {
  email: ['email', 'e mail', 'mail', 'adresse email', 'adresse e mail', 'courriel'],
  name: ['name', 'full name', 'nom', 'nom complet', 'contact'],
  company: ['company', 'company name', 'societe', 'société', 'entreprise'],
  country: ['country', 'pays'],
  type: ['type', 'contact type', 'type de contact'],
  language: ['language', 'lang', 'langue'],
  source: ['source', 'origine', 'provenance'],
  consent: ['consent', 'consentement', 'opt in', 'opt-in'],
  consentReason: ['consent reason', 'reason', 'reason for contact', 'motif', 'motif de contact', 'raison'],
};

export class OutreachValidationError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'OutreachValidationError';
    this.code = 'VALIDATION';
    this.details = details;
  }
}

function cleanText(value, maxLength = MAX_FIELD_LENGTH) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, maxLength);
}

function normalizeHeader(value) {
  return cleanText(value, 120)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEmail(value) {
  return cleanText(value, 254).toLowerCase();
}

function isAllowedSimulationDomain(email) {
  const domain = email.split('@')[1] || '';
  return domain === 'example.com'
    || domain === 'example.org'
    || domain === 'example.net'
    || domain.endsWith('.test')
    || domain.endsWith('.invalid')
    || domain.endsWith('.example');
}

export function maskEmail(value) {
  const email = normalizeEmail(value);
  const at = email.indexOf('@');
  if (at <= 0) return 'adresse masquée';
  const local = email.slice(0, at);
  return `${local.slice(0, 1)}***@${email.slice(at + 1)}`;
}

function countDelimiter(line, delimiter) {
  let quoted = false;
  let count = 0;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index + 1] === '"' && quoted) {
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && char === delimiter) {
      count += 1;
    }
  }
  return count;
}

function detectDelimiter(text) {
  const firstLine = String(text).replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] || '';
  return [',', ';', '\t']
    .map((delimiter) => ({ delimiter, count: countDelimiter(firstLine, delimiter) }))
    .sort((a, b) => b.count - a.count)[0].delimiter;
}

export function parseCsv(csvText) {
  const text = String(csvText ?? '').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new OutreachValidationError('Le fichier CSV est vide.');
  if (Buffer.byteLength(text, 'utf8') > MAX_CSV_BYTES) {
    throw new OutreachValidationError(`Le fichier CSV dépasse ${Math.round(MAX_CSV_BYTES / 1024)} Ko.`);
  }
  const delimiter = detectDelimiter(text);
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;

  const pushValue = () => {
    row.push(value);
    value = '';
  };
  const pushRow = () => {
    pushValue();
    if (row.some((cell) => cleanText(cell))) rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && char === delimiter) {
      pushValue();
    } else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      pushRow();
    } else {
      value += char;
    }
  }
  if (quoted) throw new OutreachValidationError('Le fichier CSV contient un guillemet non fermé.');
  if (value || row.length) pushRow();
  if (rows.length < 2) throw new OutreachValidationError('Le fichier CSV doit contenir une ligne d’en-têtes et au moins une ligne de données.');
  if (rows.length - 1 > MAX_ROWS) throw new OutreachValidationError(`Le fichier CSV dépasse la limite de ${MAX_ROWS} lignes.`);

  const headers = rows[0].map((header) => cleanText(header, 120));
  if (headers.some((header) => !header)) throw new OutreachValidationError('Chaque colonne CSV doit avoir un en-tête.');
  const normalizedHeaders = headers.map(normalizeHeader);
  if (new Set(normalizedHeaders).size !== normalizedHeaders.length) {
    throw new OutreachValidationError('Les en-têtes CSV doivent être uniques.');
  }

  return {
    delimiter,
    headers,
    rows: rows.slice(1).map((cells, rowIndex) => ({
      rowNumber: rowIndex + 2,
      cells: headers.map((_, columnIndex) => cleanText(cells[columnIndex])),
    })),
  };
}

function autoMap(headers) {
  const mapping = {};
  for (const field of OUTREACH_FIELDS) {
    const aliases = new Set([normalizeHeader(field), ...(HEADER_ALIASES[field] || []).map(normalizeHeader)]);
    const header = headers.find((candidate) => aliases.has(normalizeHeader(candidate)));
    if (header) mapping[field] = header;
  }
  return mapping;
}

function normalizeMapping(mapping, headers) {
  const source = mapping && typeof mapping === 'object' && !Array.isArray(mapping) ? mapping : {};
  const headerSet = new Set(headers);
  const normalized = autoMap(headers);
  for (const [field, header] of Object.entries(source)) {
    if (!OUTREACH_FIELDS.includes(field)) {
      throw new OutreachValidationError(`Colonne de mapping inconnue : ${field}.`);
    }
    if (header === '' || header === null || header === undefined) {
      delete normalized[field];
      continue;
    }
    if (typeof header !== 'string' || !headerSet.has(header)) {
      throw new OutreachValidationError(`L’en-tête sélectionné pour « ${field} » est introuvable.`);
    }
    normalized[field] = header;
  }
  if (!normalized.email) throw new OutreachValidationError('La colonne e-mail est obligatoire.');
  if (!normalized.source) throw new OutreachValidationError('La colonne source est obligatoire.');
  return normalized;
}

function parseConsent(value) {
  const normalized = cleanText(value, 40).toLowerCase();
  if (['true', '1', 'yes', 'oui', 'y', 'granted', 'accord'].includes(normalized)) return true;
  if (['false', '0', 'no', 'non', 'n', 'withdrawn', 'refused'].includes(normalized)) return false;
  return null;
}

function getMappedValue(cells, headers, mapping, field) {
  const header = mapping[field];
  if (!header) return '';
  return cleanText(cells[headers.indexOf(header)]);
}

function renderVariable(template, values, fallbacks) {
  return template.replace(/{{\s*([a-zA-Z]+)\s*}}/g, (match, variable) => {
    if (!ALLOWED_VARIABLES.has(variable)) return match;
    return values[variable] || fallbacks[variable] || '';
  });
}

function validateTemplate(template, label) {
  const value = cleanText(template, 4000);
  const unknown = [];
  for (const match of value.matchAll(/{{\s*([^{}\s]+)\s*}}/g)) {
    if (!ALLOWED_VARIABLES.has(match[1])) unknown.push(match[1]);
  }
  if (unknown.length) throw new OutreachValidationError(`Variable(s) inconnue(s) dans ${label} : ${[...new Set(unknown)].join(', ')}.`);
  return value;
}

function stableSimulationId(input) {
  return `sim_${crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 20)}`;
}

export function previewOutreach(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new OutreachValidationError('Les données de simulation sont invalides.');
  const parsed = parseCsv(input.csvText);
  return {
    mode: 'simulation',
    columns: parsed.headers,
    mapping: autoMap(parsed.headers),
    rowCount: parsed.rows.length,
  };
}

export function simulateOutreach(input, { suppressedEmails = [] } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new OutreachValidationError('Les données de simulation sont invalides.');
  const parsed = parseCsv(input.csvText);
  const mapping = normalizeMapping(input.mapping, parsed.headers);
  const subject = validateTemplate(input.subject || 'Bonjour {{name}}', 'l’objet');
  const body = validateTemplate(input.body || 'Bonjour {{name}},\n\nNous vous contactons au sujet de votre activité.', 'le message');
  const fallbacks = {
    name: cleanText(input.fallbackName || 'Madame, Monsieur', 160),
    company: cleanText(input.fallbackCompany || 'votre entreprise', 160),
  };
  const suppressed = new Set((Array.isArray(suppressedEmails) ? suppressedEmails : [])
    .map(normalizeEmail)
    .filter(Boolean));
  const seen = new Set();
  const results = [];
  let validCount = 0;
  let invalidCount = 0;
  let duplicateCount = 0;
  let suppressedCount = 0;

  for (const sourceRow of parsed.rows) {
    const email = normalizeEmail(getMappedValue(sourceRow.cells, parsed.headers, mapping, 'email'));
    const name = getMappedValue(sourceRow.cells, parsed.headers, mapping, 'name');
    const company = getMappedValue(sourceRow.cells, parsed.headers, mapping, 'company');
    const source = getMappedValue(sourceRow.cells, parsed.headers, mapping, 'source');
    const consent = parseConsent(getMappedValue(sourceRow.cells, parsed.headers, mapping, 'consent'));
    const consentReason = getMappedValue(sourceRow.cells, parsed.headers, mapping, 'consentReason');
    const errors = [];

    if (!email || !EMAIL_PATTERN.test(email)) errors.push('Adresse e-mail invalide.');
    else if (!isAllowedSimulationDomain(email)) errors.push('Simulation limitée aux adresses fictives (.test, .invalid ou example.*).');
    if (!source) errors.push('Source obligatoire.');
    if (consent !== true && !consentReason) errors.push('Consentement ou raison de contact obligatoire.');

    if (email && seen.has(email)) {
      duplicateCount += 1;
      results.push({ rowNumber: sourceRow.rowNumber, status: 'duplicate', email: maskEmail(email), errors: ['Doublon dans le fichier.'] });
      continue;
    }
    if (email) seen.add(email);

    if (email && suppressed.has(email)) {
      suppressedCount += 1;
      results.push({ rowNumber: sourceRow.rowNumber, status: 'suppressed', email: maskEmail(email), source, errors: ['Adresse présente dans la liste de suppression.'] });
      continue;
    }
    if (errors.length) {
      invalidCount += 1;
      results.push({ rowNumber: sourceRow.rowNumber, status: 'invalid', email: email ? maskEmail(email) : 'adresse absente', source, errors });
      continue;
    }

    validCount += 1;
    results.push({
      rowNumber: sourceRow.rowNumber,
      status: 'simulated',
      email: maskEmail(email),
      name: name || fallbacks.name,
      company: company || fallbacks.company,
      source,
      consent: consent === true,
      consentReason: consentReason || null,
      rendered: {
        subject: renderVariable(subject, { name, company }, fallbacks),
        body: renderVariable(body, { name, company }, fallbacks),
      },
    });
  }

  const summary = {
    totalRows: parsed.rows.length,
    validCount,
    invalidCount,
    duplicateCount,
    suppressedCount,
  };
  return {
    mode: 'simulation',
    status: 'simulated',
    simulationId: stableSimulationId({ csvText: input.csvText, mapping, subject, body, fallbacks }),
    columns: parsed.headers,
    mapping,
    summary,
    rows: results,
    warning: 'Aucun e-mail n’a été envoyé. Cette fonctionnalité est une simulation uniquement.',
  };
}

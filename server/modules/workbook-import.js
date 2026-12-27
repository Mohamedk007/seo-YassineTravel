const BOM = /^\uFEFF/;

function clean(value) {
  return String(value ?? '').replace(BOM, '').trim();
}

function parseCsvLine(line, delimiter = ',') {
  const values = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === delimiter && !quoted) {
      values.push(value);
      value = '';
    } else {
      value += char;
    }
  }
  values.push(value);
  return values.map(clean);
}

export function parseCsv(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const nonEmpty = lines.filter((line) => line.trim());
  if (!nonEmpty.length) return [];
  const delimiter = (nonEmpty[0].match(/;/g) || []).length > (nonEmpty[0].match(/,/g) || []).length ? ';' : ',';
  const headers = parseCsvLine(nonEmpty[0], delimiter).map((header) => header.toLowerCase());
  return nonEmpty.slice(1).map((line, index) => {
    const values = parseCsvLine(line, delimiter);
    return Object.fromEntries(headers.map((header, column) => [header || `column_${column + 1}`, values[column] || '']));
  }).map((row, index) => ({ ...row, _sourceRow: index + 2 }));
}

const ALIASES = {
  fullName: ['fullname', 'full_name', 'name', 'nom', 'client', 'customer'],
  email: ['email', 'e-mail', 'mail', 'courriel'],
  phone: ['phone', 'telephone', 'téléphone', 'tel', 'mobile'],
  ice: ['ice', 'identifiant fiscal'],
  amount: ['amount', 'total', 'total_mad', 'montant', 'montant mad', 'total ttc'],
  category: ['category', 'type', 'categorie', 'catégorie'],
};

function findValue(row, aliases) {
  const key = Object.keys(row).find((candidate) => aliases.includes(candidate.toLowerCase().trim()));
  return key ? clean(row[key]) : '';
}

function normalizePhone(value) {
  return clean(value).replace(/[^+\d]/g, '').replace(/^00/, '+');
}

function normalizeEmail(value) {
  return clean(value).toLowerCase();
}

function normalizeIce(value) {
  return clean(value).toUpperCase().replace(/\s+/g, '');
}

function moneyToCents(value) {
  const text = clean(value).replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function normalizeRows(rows) {
  return rows.map((row, index) => {
    const fullName = findValue(row, ALIASES.fullName);
    const email = normalizeEmail(findValue(row, ALIASES.email));
    const phone = normalizePhone(findValue(row, ALIASES.phone));
    const ice = normalizeIce(findValue(row, ALIASES.ice));
    const amountCents = moneyToCents(findValue(row, ALIASES.amount));
    return {
      sourceRow: row._sourceRow || index + 1,
      fullName,
      email: email || null,
      phone: phone || null,
      ice: ice || null,
      amountCents,
      category: findValue(row, ALIASES.category) || null,
      valid: Boolean(fullName) && amountCents !== null,
      raw: row,
    };
  });
}

function duplicateGroups(rows) {
  const groups = [];
  for (const field of ['email', 'phone', 'ice']) {
    const byValue = new Map();
    for (const row of rows.filter((item) => item[field])) {
      const entries = byValue.get(row[field]) || [];
      entries.push(row.sourceRow);
      byValue.set(row[field], entries);
    }
    for (const [value, sourceRows] of byValue) {
      if (sourceRows.length > 1) groups.push({ field, value, sourceRows });
    }
  }
  const byName = new Map();
  for (const row of rows.filter((item) => item.fullName)) {
    const key = row.fullName.toLowerCase();
    const entries = byName.get(key) || [];
    entries.push(row.sourceRow);
    byName.set(key, entries);
  }
  for (const [value, sourceRows] of byName) {
    if (sourceRows.length > 1) groups.push({ field: 'fullName', value, sourceRows, reviewRequired: true });
  }
  return groups;
}

function formatCents(value) {
  return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
}

function formatSignedCents(value) {
  const sign = value < 0n ? '-' : '';
  const absolute = value < 0n ? -value : value;
  return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function summarize(rows) {
  const valid = rows.filter((row) => row.valid);
  const invalid = rows.filter((row) => !row.valid);
  const totalsByCategory = new Map();
  for (const row of valid) {
    const key = row.category || 'uncategorized';
    totalsByCategory.set(key, (totalsByCategory.get(key) || 0n) + row.amountCents);
  }
  return {
    rows: rows.length,
    validRows: valid.length,
    invalidRows: invalid.length,
    invalidSourceRows: invalid.map((row) => row.sourceRow),
    totalMad: formatCents(valid.reduce((sum, row) => sum + row.amountCents, 0n)),
    totalsByCategory: Object.fromEntries([...totalsByCategory].map(([key, value]) => [key, formatCents(value)])),
  };
}

export function compareWorkbookToStaging(workbookRows, stagingRows = []) {
  const workbook = normalizeRows(workbookRows);
  const staging = normalizeRows(stagingRows);
  const stagingKeys = new Set(staging.flatMap((row) => [row.email, row.phone, row.ice].filter(Boolean)));
  const unmatched = workbook.filter((row) => {
    const keys = [row.email, row.phone, row.ice].filter(Boolean);
    return row.valid && keys.length && !keys.some((key) => stagingKeys.has(key));
  }).map((row) => row.sourceRow);
  const workbookSummary = summarize(workbook);
  const stagingSummary = summarize(staging);
  return {
    workbook: workbookSummary,
    staging: stagingSummary,
    differences: {
      rowCount: workbookSummary.validRows - stagingSummary.validRows,
      totalMad: formatSignedCents(BigInt(workbookSummary.totalMad.replace('.', '')) - BigInt(stagingSummary.totalMad.replace('.', ''))),
      unmatchedWorkbookRows: unmatched,
    },
    duplicateClients: duplicateGroups(workbook),
  };
}

export function analyzeWorkbookRows(rows, stagingRows = []) {
  return compareWorkbookToStaging(rows, stagingRows);
}

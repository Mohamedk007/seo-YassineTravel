import crypto from 'node:crypto';
import zlib from 'node:zlib';

const BOM = /^\uFEFF/;
const SHEET_NAMES = ['Clients', 'Registre proformas', 'Prestations', 'Flotte', 'Entretien'];

function clean(value) { return String(value ?? '').replace(BOM, '').trim(); }
function normalizeHeader(value) { return clean(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ''); }
function stableId(...parts) { return crypto.createHash('sha256').update(parts.map((part) => clean(part).toLowerCase()).join('|')).digest('hex'); }

function parseCsvLine(line, delimiter = ',') {
  const values = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) { values.push(value); value = ''; }
    else value += char;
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
  }).map((row, index) => ({ ...row, _sourceSheet: 'CSV', _sourceRow: index + 2 }));
}

function zipEntries(buffer) {
  const bytes = Buffer.from(buffer);
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('The XLSX file has no ZIP directory.');
  const centralSize = bytes.readUInt32LE(end + 12), centralOffset = bytes.readUInt32LE(end + 16);
  const entries = new Map();
  let cursor = centralOffset;
  const centralEnd = centralOffset + centralSize;
  while (cursor < centralEnd) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('The XLSX central directory is invalid.');
    const method = bytes.readUInt16LE(cursor + 10), compressedSize = bytes.readUInt32LE(cursor + 20), nameLength = bytes.readUInt16LE(cursor + 28), extraLength = bytes.readUInt16LE(cursor + 30), commentLength = bytes.readUInt16LE(cursor + 32), localOffset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    if (localOffset + 30 > bytes.length || bytes.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('The XLSX local file header is invalid.');
    const localNameLength = bytes.readUInt16LE(localOffset + 26), localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(start, start + compressedSize);
    let content;
    if (method === 0) content = compressed;
    else if (method === 8) content = zlib.inflateRawSync(compressed);
    else throw new Error(`Unsupported XLSX compression method for ${name}.`);
    entries.set(name, content);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function xmlAttribute(xml, name) {
  const match = xml.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? match[1] : '';
}
function xmlText(xml) { return clean(xml.replace(/<[^>]+>/g, '')); }
function relationshipMap(entries) {
  const xml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8') || '';
  const map = new Map();
  for (const match of xml.matchAll(/<Relationship\b([^>]*)\/?>(?:<\/Relationship>)?/g)) {
    const attrs = match[1];
    map.set(xmlAttribute(attrs, 'Id'), xmlAttribute(attrs, 'Target').replace(/^\//, '').replace(/^xl\//, 'xl/'));
  }
  return map;
}
function sharedStrings(entries) {
  const xml = entries.get('xl/sharedStrings.xml')?.toString('utf8');
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => [...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => part[1]).join(''));
}
function columnNumber(reference) {
  const letters = String(reference).match(/^[A-Z]+/i)?.[0] || '';
  let number = 0;
  for (const char of letters.toUpperCase()) number = number * 26 + char.charCodeAt(0) - 64;
  return number;
}
function parseSheet(xml, strings) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowNumber = Number(xmlAttribute(rowMatch[1], 'r')) || rows.length + 1;
    const values = {};
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1], body = cellMatch[2], ref = xmlAttribute(attrs, 'r');
      const type = xmlAttribute(attrs, 't'), valueMatch = body.match(/<v[^>]*>([\s\S]*?)<\/v>/), inline = body.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/);
      let value = valueMatch ? valueMatch[1] : inline ? inline[1] : '';
      if (type === 's' && value !== '') value = strings[Number(value)] ?? '';
      values[columnNumber(ref)] = clean(value);
    }
    rows.push({ _sourceRow: rowNumber, _cells: values });
  }
  const header = rows.find((row) => Object.keys(row._cells).length > 0) || { _sourceRow: 1, _cells: {} };
  const headers = Object.fromEntries(Object.entries(header._cells).map(([column, value]) => [column, normalizeHeader(value) || `column${column}`]));
  return rows.filter((row) => row !== header).map((row) => Object.fromEntries(Object.entries(row._cells).map(([column, value]) => [headers[column] || `column${column}`, value]))).map((row, index) => ({ ...row, _sourceRow: rows[index + 1]?._sourceRow || index + 2 }));
}

export function parseXlsx(buffer) {
  const entries = zipEntries(buffer);
  const workbook = entries.get('xl/workbook.xml')?.toString('utf8');
  if (!workbook) throw new Error('The XLSX workbook.xml is missing.');
  const rels = relationshipMap(entries), strings = sharedStrings(entries), sheets = {};
  for (const match of workbook.matchAll(/<sheet\b([^>]*)\/?>(?:<\/sheet>)?/g)) {
    const attrs = match[1], name = xmlAttribute(attrs, 'name'), relation = xmlAttribute(attrs, 'r:id');
    const target = rels.get(relation);
    if (!name || !target) continue;
    const path = target.startsWith('xl/') ? target : `xl/${target}`;
    sheets[name] = parseSheet(entries.get(path)?.toString('utf8') || '', strings);
  }
  return sheets;
}

const ALIASES = {
  fullName: ['fullname', 'fullnameclient', 'full_name', 'name', 'nom', 'client', 'customer'],
  email: ['email', 'e_mail', 'mail', 'courriel'], phone: ['phone', 'telephone', 'tel', 'mobile'], ice: ['ice', 'identifiantfiscal'],
  amount: ['amount', 'total', 'totalmad', 'montant', 'montantmad', 'totalttc'], category: ['category', 'type', 'categorie'],
};
function findValue(row, aliases) { const key = Object.keys(row).find((candidate) => aliases.includes(normalizeHeader(candidate))); return key ? clean(row[key]) : ''; }
function normalizePhone(value) { return clean(value).replace(/[^+\d]/g, '').replace(/^00/, '+'); }
function normalizeEmail(value) { return clean(value).toLowerCase(); }
function normalizeIce(value) { return clean(value).toUpperCase().replace(/\s+/g, ''); }
function moneyToCents(value) { const text = clean(value).replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''); if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null; const [whole, fraction = ''] = text.split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); }
function formatCents(value) { return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`; }
function formatSignedCents(value) { const sign = value < 0n ? '-' : ''; const absolute = value < 0n ? -value : value; return `${sign}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`; }

export function normalizeRows(rows) {
  return rows.map((row, index) => {
    const fullName = findValue(row, ALIASES.fullName), email = normalizeEmail(findValue(row, ALIASES.email)), phone = normalizePhone(findValue(row, ALIASES.phone)), ice = normalizeIce(findValue(row, ALIASES.ice)), amountCents = moneyToCents(findValue(row, ALIASES.amount));
    return { sourceSheet: row._sourceSheet || 'CSV', sourceRow: row._sourceRow || index + 1, sourceId: row.sourceId || stableId(row._sourceSheet || 'CSV', fullName, email, phone, ice, findValue(row, ALIASES.amount), findValue(row, ALIASES.category)), fullName, email: email || null, phone: phone || null, ice: ice || null, amountCents, category: findValue(row, ALIASES.category) || null, valid: Boolean(fullName) && amountCents !== null, raw: row };
  });
}

function duplicateGroups(rows) {
  const groups = [];
  for (const field of ['email', 'phone', 'ice']) {
    const byValue = new Map();
    for (const row of rows.filter((item) => item[field])) { const entries = byValue.get(row[field]) || []; entries.push(row.sourceRow); byValue.set(row[field], entries); }
    for (const [value, sourceRows] of byValue) if (sourceRows.length > 1) groups.push({ field, value, sourceRows });
  }
  const byName = new Map();
  for (const row of rows.filter((item) => item.fullName)) { const key = row.fullName.toLowerCase(); const entries = byName.get(key) || []; entries.push(row.sourceRow); byName.set(key, entries); }
  for (const [value, sourceRows] of byName) if (sourceRows.length > 1) groups.push({ field: 'fullName', value, sourceRows, reviewRequired: true });
  return groups;
}
function summarize(rows) { const valid = rows.filter((row) => row.valid), invalid = rows.filter((row) => !row.valid), totalsByCategory = new Map(); for (const row of valid) { const key = row.category || 'uncategorized'; totalsByCategory.set(key, (totalsByCategory.get(key) || 0n) + row.amountCents); } return { rows: rows.length, validRows: valid.length, invalidRows: invalid.length, invalidSourceRows: invalid.map((row) => row.sourceRow), totalMad: formatCents(valid.reduce((sum, row) => sum + row.amountCents, 0n)), totalsByCategory: Object.fromEntries([...totalsByCategory].map(([key, value]) => [key, formatCents(value)])), sourceIds: valid.map((row) => row.sourceId) }; }

export function compareWorkbookToStaging(workbookRows, stagingRows = []) {
  const workbook = normalizeRows(workbookRows), staging = normalizeRows(stagingRows), stagingKeys = new Set(staging.flatMap((row) => [row.email, row.phone, row.ice].filter(Boolean)));
  const unmatched = workbook.filter((row) => { const keys = [row.email, row.phone, row.ice].filter(Boolean); return row.valid && keys.length && !keys.some((key) => stagingKeys.has(key)); }).map((row) => row.sourceRow);
  const workbookSummary = summarize(workbook), stagingSummary = summarize(staging);
  return { workbook: workbookSummary, staging: stagingSummary, differences: { rowCount: workbookSummary.validRows - stagingSummary.validRows, totalMad: formatSignedCents(BigInt(workbookSummary.totalMad.replace('.', '')) - BigInt(stagingSummary.totalMad.replace('.', ''))), unmatchedWorkbookRows: unmatched, duplicateSourceIds: workbookSummary.sourceIds.filter((id, index, list) => list.indexOf(id) !== index) }, duplicateClients: duplicateGroups(workbook) };
}
export function analyzeWorkbookRows(rows, stagingRows = []) { return compareWorkbookToStaging(rows, stagingRows); }

function sheetValue(row, aliases) { return findValue(row, aliases); }
function rowsFor(sheets, name) { return Array.isArray(sheets[name]) ? sheets[name].filter((row) => Object.values(row).some((value) => clean(value))) : []; }

export function normalizeYassineTravelWorkbook(sheets) {
  const clients = rowsFor(sheets, 'Clients').map((row) => { const fullName = sheetValue(row, ALIASES.fullName), email = normalizeEmail(sheetValue(row, ALIASES.email)), phone = normalizePhone(sheetValue(row, ALIASES.phone)), ice = normalizeIce(sheetValue(row, ALIASES.ice)); return { type: 'client', sourceRow: row._sourceRow, sourceId: `client:${stableId(ice || email || phone || fullName)}`, fullName, email: email || null, phone: phone || null, ice: ice || null }; });
  const proformas = rowsFor(sheets, 'Registre proformas').map((row) => { const number = sheetValue(row, ['proformanumber', 'number', 'numero', 'reference', 'ref']), date = sheetValue(row, ['date', 'issuedon', 'dateproforma']), client = sheetValue(row, ALIASES.fullName); return { type: 'proforma', sourceRow: row._sourceRow, sourceId: `proforma:${stableId(number || client, date)}`, proformaNumber: number || null, date: date || null, clientName: client || null }; });
  const occurrence = new Map();
  const prestations = rowsFor(sheets, 'Prestations').map((row) => { const proformaNumber = sheetValue(row, ['proformanumber', 'number', 'numero', 'reference', 'ref']), description = sheetValue(row, ['description', 'prestation', 'service', 'libelle', 'designation']), quantity = sheetValue(row, ['quantity', 'qty', 'qte', 'quantite']) || '1', unitPriceHtMad = sheetValue(row, ['unitpricehtmad', 'priceht', 'prixht', 'unitprice', 'prixunitaire']), vatRate = sheetValue(row, ['vatrate', 'tva', 'tauxva']) || '0', key = `${proformaNumber}|${description}|${quantity}|${unitPriceHtMad}|${vatRate}`, count = (occurrence.get(key) || 0) + 1; occurrence.set(key, count); let calculated = null, error = null; try { const whole = String(unitPriceHtMad || '').replace(',', '.'); const q = String(quantity || '1').replace(',', '.'); const vat = String(vatRate || '0').replace(',', '.'); const qtyCents = moneyToCents(q); const priceCents = moneyToCents(whole); if (qtyCents === null || priceCents === null) throw new Error('Quantity and unit price are required.'); const subtotal = (priceCents * qtyCents + 50n) / 100n; const rate = moneyToCents(vat); if (rate === null || rate > 10000n) throw new Error('VAT rate is invalid.'); const tax = (subtotal * rate + 5000n) / 10000n; calculated = { quantity: q, unitPriceHtMad: formatCents(priceCents), vatRate: vat, lineSubtotalMad: formatCents(subtotal), lineTaxMad: formatCents(tax), lineTotalMad: formatCents(subtotal + tax) }; } catch (caught) { error = caught.message; } return { type: 'prestation', sourceRow: row._sourceRow, sourceId: `line:${stableId(proformaNumber || 'new', description, quantity, unitPriceHtMad, vatRate, count)}`, proformaNumber: proformaNumber || null, description, ...calculated, valid: Boolean(calculated), error }; });
  const fleet = rowsFor(sheets, 'Flotte').map((row) => { const registration = sheetValue(row, ['registration', 'immatriculation', 'matricule', 'registrationnumber']), make = sheetValue(row, ['make', 'marque']), model = sheetValue(row, ['model', 'modele']); return { type: 'vehicle', sourceRow: row._sourceRow, sourceId: `vehicle:${stableId(registration || make, model)}`, registration, make, model, valid: Boolean(registration) }; });
  const maintenance = rowsFor(sheets, 'Entretien').map((row) => { const registration = sheetValue(row, ['registration', 'immatriculation', 'matricule']), occurredOn = sheetValue(row, ['date', 'dateentretien', 'occurredon']), description = sheetValue(row, ['description', 'libelle', 'operation']), cost = sheetValue(row, ['costmad', 'cost', 'cout', 'montant']); return { type: 'maintenance', sourceRow: row._sourceRow, sourceId: `maintenance:${stableId(registration, occurredOn, description, cost)}`, registration, occurredOn, description, costMad: cost || null, valid: Boolean(registration && occurredOn && description) }; });
  const total = prestations.filter((row) => row.valid).reduce((sum, row) => sum + BigInt(row.lineTotalMad.replace('.', '')), 0n);
  return { sheets: SHEET_NAMES, clients, proformas, prestations, fleet, maintenance, totals: { prestationTotalMad: formatCents(total) }, sourceIds: [...clients, ...proformas, ...prestations, ...fleet, ...maintenance].map((row) => row.sourceId) };
}

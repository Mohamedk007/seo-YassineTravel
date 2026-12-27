import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeWorkbookRows, normalizeYassineTravelWorkbook, parseCsv } from '../server/modules/workbook-import.js';

test('workbook dry-run parses CSV, normalizes rows, and reports duplicates and totals', () => {
  const rows = parseCsv('Nom;Email;ICE;Montant;Catégorie\nClient A;a@example.com;ICE01;100,50;tour\nClient A;a@example.com;ICE02;25;transfer\n;bad;ICE03;10;tour');
  const report = analyzeWorkbookRows(rows);
  assert.equal(report.workbook.rows, 3);
  assert.equal(report.workbook.validRows, 2);
  assert.equal(report.workbook.invalidRows, 1);
  assert.equal(report.workbook.totalMad, '125.50');
  assert.deepEqual(report.workbook.totalsByCategory, { tour: '100.50', transfer: '25.00' });
  assert.ok(report.duplicateClients.some((group) => group.field === 'email' && group.sourceRows.length === 2));
});

test('Yassine Travel workbook adapter preserves numbers and computes stable line identities', () => {
  const report = normalizeYassineTravelWorkbook({
    Clients: [{ _sourceRow: 2, Nom: 'Client A', Email: 'a@example.com', ICE: 'ICE01' }],
    'Registre proformas': [{ _sourceRow: 2, Numero: 'PF-007', Date: '2026-03-04', Client: 'Client A' }],
    Prestations: [{ _sourceRow: 2, Numero: 'PF-007', Description: 'Transfer', Quantite: '2', PrixHT: '100', TVA: '20' }],
    Flotte: [{ _sourceRow: 2, Immatriculation: 'AA-123', Marque: 'Toyota' }],
    Entretien: [{ _sourceRow: 2, Immatriculation: 'AA-123', Date: '2026-03-05', Description: 'Oil', Cout: '50' }],
  });
  assert.equal(report.proformas[0].proformaNumber, 'PF-007');
  assert.equal(report.proformas[0].date, '2026-03-04');
  assert.equal(report.prestations[0].lineTotalMad, '240.00');
  assert.equal(report.prestations[0].sourceId, normalizeYassineTravelWorkbook({
    Clients: [{ _sourceRow: 99, Nom: 'Other' }],
    'Registre proformas': [{ _sourceRow: 99, Numero: 'PF-007', Date: '2026-03-04', Client: 'Client A' }],
    Prestations: [{ _sourceRow: 99, Numero: 'PF-007', Description: 'Transfer', Quantite: '2', PrixHT: '100', TVA: '20' }],
    Flotte: [], Entretien: [],
  }).prestations[0].sourceId);
});


test('CSV dry-run compares workbook and staging totals without mutating input', () => {
  const workbook = parseCsv('name,email,amount\nA,a@example.com,100\nB,b@example.com,50');
  const staging = parseCsv('name,email,amount\nA,a@example.com,90');
  const report = analyzeWorkbookRows(workbook, staging);
  assert.equal(report.staging.validRows, 1);
  assert.equal(report.differences.rowCount, 1);
  assert.equal(report.differences.totalMad, '60.00');
  assert.deepEqual(report.differences.unmatchedWorkbookRows, [3]);
  assert.equal(workbook[0].amount, '100');
});

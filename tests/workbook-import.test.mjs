import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeWorkbookRows, parseCsv } from '../server/modules/workbook-import.js';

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

test('workbook dry-run compares valid staging rows without mutating either input', () => {
  const workbook = parseCsv('name,email,amount\nA,a@example.com,100\nB,b@example.com,50');
  const staging = parseCsv('name,email,amount\nA,a@example.com,90');
  const report = analyzeWorkbookRows(workbook, staging);
  assert.equal(report.staging.validRows, 1);
  assert.equal(report.differences.rowCount, 1);
  assert.equal(report.differences.totalMad, '60.00');
  assert.deepEqual(report.differences.unmatchedWorkbookRows, [3]);
  assert.equal(workbook[0].amount, '100');
});

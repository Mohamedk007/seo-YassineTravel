import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProforma, calculateProformaLine, validateCustomerId } from '../server/modules/proformas.js';

const line = (overrides = {}) => ({ description: 'Service', quantity: '1', unitPriceHtMad: '100', vatRate: '20', ...overrides });

test('proforma customer IDs follow the existing customer schema width', () => {
  const customerId = 'c'.repeat(26);
  assert.equal(validateCustomerId(customerId), customerId);
  assert.equal(validateCustomerId('c'.repeat(32)), 'c'.repeat(32));
  assert.throws(() => validateCustomerId('c'.repeat(27)), { code: 'VALIDATION' });
  assert.throws(() => validateCustomerId('invalid-id'), { code: 'VALIDATION' });
});

test('proforma arithmetic keeps hundredths and fractional VAT exact', () => {
  const result = calculateProforma([line({ quantity: '1.5', unitPriceHtMad: '10.01', vatRate: '5.5' })]);
  assert.deepEqual(result, {
    lines: [{ description: 'Service', quantity: '1.50', unitPriceHtMad: '10.01', vatRate: '5.50', lineSubtotalMad: '15.02', lineTaxMad: '0.83', lineTotalMad: '15.85', vehiclePublicId: null }],
    subtotalMad: '15.02', taxTotalMad: '0.83', totalMad: '15.85',
  });
});

test('proforma arithmetic rounds half cents upward and sums line totals', () => {
  const result = calculateProforma([
    line({ quantity: '1.25', unitPriceHtMad: '0.02', vatRate: '0' }),
    line({ quantity: '2', unitPriceHtMad: '0.05', vatRate: '10' }),
  ]);
  assert.equal(result.lines[0].lineSubtotalMad, '0.03');
  assert.equal(result.subtotalMad, '0.13');
  assert.equal(result.taxTotalMad, '0.01');
  assert.equal(result.totalMad, '0.14');
});

test('proforma calculation rejects malformed, negative, excessive and empty values', () => {
  for (const bad of [
    () => calculateProforma([]),
    () => calculateProforma([line({ quantity: '0' })]),
    () => calculateProforma([line({ quantity: '-1' })]),
    () => calculateProforma([line({ vatRate: '100.01' })]),
    () => calculateProforma([line({ vatRate: '5.555' })]),
    () => calculateProforma([line({ unitPriceHtMad: '-0.01' })]),
    () => calculateProforma([line({ unitPriceHtMad: '10000000000' })]),
    () => calculateProforma([line({ unitPriceHtMad: '9999999999.99', quantity: '2' })]),
    () => calculateProforma([line({ description: '' })]),
    () => calculateProforma([line({ vehiclePublicId: 'not-an-id' })]),
  ]) assert.throws(bad, { code: 'VALIDATION' });
});

test('line values normalize decimals without floating point conversion', () => {
  const value = calculateProformaLine(line({ quantity: '12', vatRate: '0', unitPriceHtMad: '3' }));
  assert.equal(value.quantity, '12.00');
  assert.equal(value.vatRate, '0.00');
  assert.equal(value.lineTotalMad, '36.00');
});

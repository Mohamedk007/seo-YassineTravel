import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInvoiceLine, calculateInvoice, calculatePaymentBalance } from '../server/modules/invoices.js';

test('invoice calculations use exact decimal arithmetic and configurable rounding', () => {
  const line = calculateInvoiceLine({ description: 'Service', quantity: '1.5', unitPriceHtMad: '100.00', vatRate: '5.5' }, 'half_up');
  assert.deepEqual(line, {
    description: 'Service', quantity: '1.50', unitPriceHtMad: '100.00', vatRate: '5.50',
    taxTreatment: 'standard', vehicleLabelSnapshot: null,
    lineSubtotalMad: '150.00', lineTaxMad: '8.25', lineTotalMad: '158.25',
  });
});

test('invoice calculations support half-even and down rounding without floating point', () => {
  assert.equal(calculateInvoiceLine({ description: 'Half up', quantity: '1.25', unitPriceHtMad: '0.02', vatRate: '0' }, 'half_up').lineSubtotalMad, '0.03');
  assert.equal(calculateInvoiceLine({ description: 'Half even', quantity: '1.25', unitPriceHtMad: '0.02', vatRate: '0' }, 'half_even').lineSubtotalMad, '0.02');
  assert.equal(calculateInvoiceLine({ description: 'Down', quantity: '1.25', unitPriceHtMad: '0.02', vatRate: '0' }, 'down').lineSubtotalMad, '0.02');
  const exactVat = { description: 'Prestation', quantity: '1', unitPriceHtMad: '1636.36', vatRate: '10' };
  assert.equal(calculateInvoiceLine(exactVat, 'down').lineTaxMad, '163.63');
  assert.equal(calculateInvoiceLine(exactVat, 'half_up').lineTaxMad, '163.64');
});

test('invoice totals aggregate normalized lines and identify zero-rated lines', () => {
  const result = calculateInvoice([
    { description: 'Transfer', quantity: '1', unitPriceHtMad: '100.00', vatRate: '20', vehicleLabelSnapshot: 'Renault · 1-A-1' },
    { description: 'Exempt candidate', quantity: '2', unitPriceHtMad: '25.00', vatRate: '0' },
  ], 'half_up');
  assert.equal(result.subtotalMad, '150.00');
  assert.equal(result.taxTotalMad, '20.00');
  assert.equal(result.totalMad, '170.00');
  assert.equal(result.lines[1].taxTreatment, 'zero_rated');
  assert.equal(result.lines[0].vehicleLabelSnapshot, 'Renault · 1-A-1');
});

test('payment balance derives partial payments and refunds from immutable entries', () => {
  assert.deepEqual(calculatePaymentBalance('170.00', [
    { entryType: 'payment', amountMad: '100.00' },
    { entryType: 'payment', amountMad: '25.50' },
    { entryType: 'refund', amountMad: '10.00' },
  ]), { totalPaidMad: '125.50', totalRefundedMad: '10.00', balanceMad: '54.50' });
  assert.throws(() => calculatePaymentBalance('170.00', [{ entryType: 'refund', amountMad: '0' }]), /greater than zero/i);
});

test('invoice calculations reject malformed or excessive values', () => {
  assert.throws(() => calculateInvoiceLine({ description: '', quantity: '1', unitPriceHtMad: '1', vatRate: '0' }), /description/i);
  assert.throws(() => calculateInvoiceLine({ description: 'x', quantity: '0', unitPriceHtMad: '1', vatRate: '0' }), /greater than zero/i);
  assert.throws(() => calculateInvoiceLine({ description: 'x', quantity: '2', unitPriceHtMad: '9999999999.99', vatRate: '0' }), /supported MAD/i);
  assert.throws(() => calculateInvoice([], 'half_up'), /between 1 and 100/i);
});

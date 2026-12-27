import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTaxRuleInput, rateToHundredths } from '../server/modules/tax-rules.js';

test('tax rule validation normalizes manual VAT rates and preserves legal fields', () => {
  const rule = validateTaxRuleInput({
    versionLabel: 'Comptable 2026',
    effectiveOn: '2026-01-01',
    vatRates: '20, 5.5, 0',
    exemptCases: 'Cases confirmed by the accountant.',
    zeroRatedCases: 'Cases confirmed by the accountant.',
    legalFields: { ICE: '123456789000012', 'Tax ID': 'VALUE-1' },
    roundingMode: 'half_up',
    invoiceWording: 'Wording confirmed by the accountant.',
    refundPolicy: 'accountant_review',
  });
  assert.deepEqual(rule.vatRates, ['0.00', '5.50', '20.00']);
  assert.equal(rule.legalFields.ICE, '123456789000012');
  assert.equal(rateToHundredths('5.5'), 550n);
});

test('tax rule validation rejects incomplete or unsupported manual values', () => {
  assert.throws(() => validateTaxRuleInput({}), /version/i);
  assert.throws(() => validateTaxRuleInput({
    versionLabel: 'v1', effectiveOn: '2026-01-01', vatRates: ['101'], exemptCases: 'x', zeroRatedCases: 'x',
    legalFields: { ICE: 'x' }, roundingMode: 'half_up', invoiceWording: 'x', refundPolicy: 'accountant_review',
  }), /between 0 and 100/i);
  assert.throws(() => validateTaxRuleInput({
    versionLabel: 'v1', effectiveOn: '2026-01-01', vatRates: ['20'], exemptCases: 'x', zeroRatedCases: 'x',
    legalFields: { ICE: 'x' }, roundingMode: 'unknown', invoiceWording: 'x', refundPolicy: 'accountant_review',
  }), /rounding/i);
});

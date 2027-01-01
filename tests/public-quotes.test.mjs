import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPublicQuoteToken,
  hashPublicQuoteToken,
  isPublicQuoteToken,
  normalizeQuoteExpiryDays,
  publicQuotePath,
} from '../server/modules/public-quotes.js';

test('public quote token is opaque, URL-safe, and hashable without storing its raw value', () => {
  const first = createPublicQuoteToken();
  const second = createPublicQuoteToken();
  assert.equal(first.token.length, 43);
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(first.tokenHash, hashPublicQuoteToken(first.token));
  assert.equal(first.tokenHash.length, 64);
  assert.notEqual(first.token, second.token);
  assert.equal(isPublicQuoteToken(first.token), true);
  assert.equal(isPublicQuoteToken(`${first.token}x`), false);
  assert.equal(publicQuotePath(first.token), `/quote/${first.token}`);
});

test('public quote link expiry is bounded to one through thirty days', () => {
  assert.equal(normalizeQuoteExpiryDays(undefined), 7);
  assert.equal(normalizeQuoteExpiryDays('1'), 1);
  assert.equal(normalizeQuoteExpiryDays(30), 30);
  for (const invalid of [0, -1, 31, 1.5, '7days', NaN]) {
    assert.throws(() => normalizeQuoteExpiryDays(invalid), { code: 'VALIDATION' });
  }
});

test('public quote paths reject invalid bearer tokens', () => {
  assert.throws(() => publicQuotePath('invalid'), { code: 'VALIDATION' });
});

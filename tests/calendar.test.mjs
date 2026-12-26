import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarRange, validateCalendarRange } from '../server/modules/calendar.js';

test('calendar range uses a ninety-day default and keeps the end exclusive', () => {
  assert.deepEqual(calendarRange({ from: '2027-01-01' }), { from: '2027-01-01', to: '2027-04-01' });
});

test('calendar range rejects malformed and reversed explicit dates', () => {
  assert.throws(() => validateCalendarRange({ from: '2027-02-30', to: '2027-03-01' }), /From date must use a valid/);
  assert.throws(() => validateCalendarRange({ from: '2027-03-02', to: '2027-03-01' }), /To date must be after/);
});

test('calendarRange itself rejects malformed and reversed explicit ranges', () => {
  assert.throws(() => calendarRange({ from: '2027-02-30' }), /From date must use a valid/);
  assert.throws(() => calendarRange({ from: '2027-03-02', to: '2027-03-01' }), /To date must be after/);
});

test('calendarRange rejects an explicit end before the default Morocco-local start', () => {
  assert.throws(
    () => calendarRange({ to: '2027-01-01' }, new Date('2027-02-01T12:00:00Z')),
    /To date must be after/
  );
});

test('calendar range accepts a valid explicit date range', () => {
  assert.deepEqual(validateCalendarRange({ from: '2027-05-01', to: '2027-05-10' }), {
    from: '2027-05-01',
    to: '2027-05-10',
  });
});

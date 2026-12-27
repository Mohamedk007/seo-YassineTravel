import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BOOKING_STATUSES,
  INITIAL_BOOKING_STATUSES,
  canTransitionBookingStatus,
  detectBookingConflicts,
  normalizeUtcTimestamp,
  validateBookingInput,
  validateBookingListFilters,
  validateBookingResourcesInput,
} from '../server/modules/bookings.js';

const base = {
  staticTourId: 'imperial-cities-sahara',
  startDate: '2027-07-14',
  endDate: '2027-07-18',
  partySize: 2,
  status: 'draft',
  currency: 'EUR',
};

test('booking validation accepts a date-only end-exclusive interval', () => {
  const result = validateBookingInput({ ...base, travelers: [{ fullName: 'Primary traveler' }] });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.travelers[0].isPrimary, true);
});

test('booking form payload includes a required primary traveler and keeps inquiry status draft', () => {
  const result = validateBookingInput({
    ...base,
    customerPublicId: 'customer-public-id',
    leadPublicId: 'lead-public-id',
    travelers: [{ fullName: 'Amina Example', email: 'amina@example.com', phone: '+212600000000', isPrimary: true }],
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.status, 'draft');
  assert.equal(result.value.customerPublicId, 'customer-public-id');
  assert.equal(result.value.leadPublicId, 'lead-public-id');
  assert.equal(result.value.travelers[0].isPrimary, true);
});

test('booking validation rejects invalid dates, reversed intervals, and invalid timezone', () => {
  const invalidDateResult = validateBookingInput({
    ...base,
    startDate: '2027-02-29',
    endDate: '2027-03-01',
    timezone: 'Not/A_Timezone',
  });
  assert.ok(invalidDateResult.errors.some((error) => error.includes('Start date')));
  assert.ok(invalidDateResult.errors.some((error) => error.includes('Timezone')));

  const reversedResult = validateBookingInput({
    ...base,
    startDate: '2027-03-01',
    endDate: '2027-02-28',
  });
  assert.ok(reversedResult.errors.some((error) => error.includes('End date')));
});

test('booking validation requires at least one traveler', () => {
  const result = validateBookingInput(base);
  assert.ok(result.errors.includes('At least one traveler is required.'));
});

test('booking validation requires exactly one explicit primary traveler', () => {
  const result = validateBookingInput({
    ...base,
    travelers: [
      { fullName: 'Traveler one', isPrimary: true },
      { fullName: 'Traveler two', isPrimary: true },
    ],
  });
  assert.ok(result.errors.includes('Exactly one traveler must be marked primary.'));
});

test('resource validation rejects duplicate resource assignments and missing offsets', () => {
  const result = validateBookingResourcesInput([
    { resourceType: 'vehicle', resourceKey: 'van-1', startsAt: '2027-07-14T09:00', endsAt: '2027-07-14T12:00+01:00' },
    { resourceType: 'vehicle', resourceKey: 'van-1' },
  ]);
  assert.ok(result.errors.some((error) => error.includes('must include a timezone offset')));
  assert.ok(result.errors.some((error) => error.includes('listed more than once')));
});

test('timestamp normalization requires an explicit timezone offset and returns UTC', () => {
  assert.match(normalizeUtcTimestamp('2027-07-14T09:30:00+01:00').value, /^2027-07-14T08:30:00/);
  assert.match(normalizeUtcTimestamp('2027-07-14T09:30:00').error, /timezone offset/);
});

test('booking validation rejects terminal initial statuses and overlength bounded fields', () => {
  const terminal = validateBookingInput({ ...base, status: 'confirmed' });
  assert.ok(terminal.errors.some((error) => error.includes('Initial booking status')));

  const oversized = validateBookingInput({
    ...base,
    staticTourId: 'x'.repeat(121),
    pickupLocation: 'x'.repeat(301),
    notes: 'x'.repeat(5001),
    idempotencyKey: 'x'.repeat(161),
    travelers: [{ fullName: 'x'.repeat(161) }],
  });
  assert.ok(oversized.errors.some((error) => error.includes('Tour product id')));
  assert.ok(oversized.errors.some((error) => error.includes('Pickup location')));
  assert.ok(oversized.errors.some((error) => error.includes('Booking notes')));
  assert.ok(oversized.errors.some((error) => error.includes('Idempotency key')));
  assert.ok(oversized.errors.some((error) => error.includes('Traveler 1 name')));
});

test('booking validation rejects impossible timestamp dates, offsets, and one-sided resource intervals', () => {
  assert.match(normalizeUtcTimestamp('2027-02-29T09:00:00+01:00').error, /invalid/);
  assert.match(normalizeUtcTimestamp('2027-07-14T09:00:00+24:00').error, /invalid/);
  const result = validateBookingResourcesInput([
    { resourceType: 'vehicle', resourceKey: 'van-1', startsAt: '2027-07-14T09:00:00+01:00' },
  ]);
  assert.ok(result.errors.some((error) => error.includes('supplied together')));
});

test('booking list filters reject malformed values instead of silently ignoring them', () => {
  assert.throws(() => validateBookingListFilters({ from: '2027-02-30' }), /filters are invalid/);
  assert.throws(() => validateBookingListFilters({ from: '2027-07-18', to: '2027-07-14' }), /filters are invalid/);
  assert.throws(() => validateBookingListFilters({ status: 'unknown' }), /filters are invalid/);
  assert.throws(() => validateBookingListFilters({ resourceKey: 'van-1' }), /filters are invalid/);
  assert.throws(() => validateBookingListFilters({ status: ['confirmed'] }), /filters are invalid/);
  assert.throws(() => validateBookingListFilters({ page: '100001' }), /filters are invalid/);
  assert.deepEqual(validateBookingListFilters({ status: 'CONFIRMED', page: '2', pageSize: '25' }), {
    from: '',
    to: '',
    status: 'confirmed',
    staticTourId: '',
    resourceType: '',
    resourceKey: '',
    page: 2,
    pageSize: 25,
  });
});

test('booking conflict check locks and reports capacity plus resource overlaps', async () => {
  const statements = [];
  const connection = {
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('SELECT max_capacity AS maxCapacity')) return [[{ maxCapacity: 8 }], []];
      if (sql.includes('COALESCE(SUM(b.party_size)')) return [[{ reserved: 6 }], []];
      if (sql.includes('INSERT IGNORE INTO booking_resource_locks')) return [{ affectedRows: 1 }, []];
      if (sql.includes('SELECT resource_type FROM booking_resource_locks')) return [[{ resourceType: values[0] }], []];
      if (sql.includes('FROM booking_resources br')) return [[{
        bookingPublicId: 'existing-booking',
        status: 'confirmed',
        startDate: '2027-07-14',
        endDate: '2027-07-16',
        startsAtUtc: '2027-07-14 08:00:00',
        endsAtUtc: '2027-07-14 10:00:00',
      }], []];
      throw new Error(`Unexpected conflict query: ${sql}`);
    },
  };
  const conflicts = await detectBookingConflicts(connection, {
    productId: 7,
    startDate: '2027-07-14',
    endDate: '2027-07-16',
    partySize: 3,
    resources: [{ resourceType: 'vehicle', resourceKey: 'van-1', startsAtUtc: '2027-07-14T09:00:00', endsAtUtc: '2027-07-14T11:00:00' }],
  });
  assert.deepEqual(conflicts.map((item) => item.type), ['capacity', 'resource']);
  assert.ok(statements.some(({ sql }) => sql.includes('INSERT IGNORE INTO booking_resource_locks')));
  assert.ok(statements.some(({ sql }) => sql.includes('FOR UPDATE')));
});

test('booking status transitions follow the guarded lifecycle', () => {
  assert.deepEqual(INITIAL_BOOKING_STATUSES, ['draft', 'provisional']);
  assert.deepEqual(BOOKING_STATUSES, ['draft', 'provisional', 'confirmed', 'cancelled', 'completed']);
  assert.equal(canTransitionBookingStatus('draft', 'provisional'), true);
  assert.equal(canTransitionBookingStatus('provisional', 'confirmed'), true);
  assert.equal(canTransitionBookingStatus('confirmed', 'draft'), false);
  assert.equal(canTransitionBookingStatus('completed', 'cancelled'), false);
});

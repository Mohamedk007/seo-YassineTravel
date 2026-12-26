import { listBookings } from './bookings.js';

const DEFAULT_TIMEZONE = 'Africa/Casablanca';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(value) {
  const date = typeof value === 'string' ? value.trim() : '';
  if (!DATE_PATTERN.test(date)) return '';
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? '' : date;
}

function todayInTimezone(now, timezone = process.env.APP_TIMEZONE || DEFAULT_TIMEZONE) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: DEFAULT_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
      return `${values.year}-${values.month}-${values.day}`;
    } catch {
      return now.toISOString().slice(0, 10);
    }
  }
}

function addDays(date, amount) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export function calendarRange({ from = '', to = '' } = {}, now = new Date()) {
  const hasFrom = from !== '' && from !== null && from !== undefined;
  const hasTo = to !== '' && to !== null && to !== undefined;
  const cleanFrom = cleanDate(from);
  const cleanTo = cleanDate(to);
  if (hasFrom && !cleanFrom) throw invalidDateError('From date');
  if (hasTo && !cleanTo) throw invalidDateError('To date');
  if (cleanFrom && cleanTo && cleanTo <= cleanFrom) {
    const error = new Error('To date must be after the from date.');
    error.code = 'VALIDATION';
    throw error;
  }
  const today = todayInTimezone(now);
  const start = cleanFrom || today;
  const end = cleanTo || addDays(start, 90);
  if (end <= start) {
    const error = new Error('To date must be after the from date.');
    error.code = 'VALIDATION';
    throw error;
  }
  return { from: start, to: end };
}

function invalidDateError(label) {
  const error = new Error(`${label} must use a valid YYYY-MM-DD date.`);
  error.code = 'VALIDATION';
  return error;
}

export function validateCalendarRange({ from = '', to = '' } = {}) {
  const hasFrom = from !== '' && from !== null && from !== undefined;
  const hasTo = to !== '' && to !== null && to !== undefined;
  const cleanFrom = cleanDate(from);
  const cleanTo = cleanDate(to);
  if (hasFrom && !cleanFrom) throw invalidDateError('From date');
  if (hasTo && !cleanTo) throw invalidDateError('To date');
  const range = calendarRange({ from: cleanFrom, to: cleanTo });
  if (cleanFrom && cleanTo && cleanTo <= cleanFrom) {
    const error = new Error('To date must be after the from date.');
    error.code = 'VALIDATION';
    throw error;
  }
  return range;
}

export async function listCalendarEvents(filters = {}) {
  const range = validateCalendarRange(filters);
  const result = await listBookings({
    ...filters,
    ...range,
    page: filters.page ?? 1,
    pageSize: filters.pageSize ?? 100,
  });
  return {
    ...result,
    from: range.from,
    to: range.to,
    events: result.bookings.map((booking) => ({
      id: booking.publicId,
      type: 'booking',
      title: booking.customerName || booking.staticTourId,
      startDate: booking.startDate,
      endDate: booking.endDate,
      status: booking.status,
      staticTourId: booking.staticTourId,
      partySize: booking.partySize,
      customerName: booking.customerName,
      pickupLocation: booking.pickupLocation,
      dropoffLocation: booking.dropoffLocation,
      booking,
    })),
  };
}

export { cleanDate, todayInTimezone };

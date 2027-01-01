import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mountAdmin } from '../admin-server.js';
import * as database from '../server/db.js';

const ENV_KEYS = [
  'ADMIN_USER',
  'ADMIN_PASSWORD',
  'ADMIN_SESSION_SECRET',
  'CONTENT_DIR',
  'DATABASE_URL',
  'DB_HOST',
  'DB_PORT',
  'DB_NAME',
  'DB_USER',
  'DB_PASSWORD',
];

function snapshotEnvironment() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnvironment(snapshot) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function sessionCookie(role) {
  const body = Buffer.from(JSON.stringify({
    u: 'route-test-user',
    role,
    userId: null,
    exp: Date.now() + 60_000,
  })).toString('base64url');
  const key = crypto.createHmac('sha256', 'yassinetravel-admin-session')
    .update(process.env.ADMIN_SESSION_SECRET || `${process.env.ADMIN_USER}:${process.env.ADMIN_PASSWORD}`)
    .digest();
  const mac = crypto.createHmac('sha256', key).update(body).digest('base64url');
  return `yt_admin=${body}.${mac}`;
}

const ssrStub = {
  SUPPORTED_LANGUAGES: ['en', 'fr'],
  DEFAULT_LANGUAGE: 'en',
  getContentKeys: () => [],
  applyContentOverrides: () => {},
  getTours: () => [{ id: 'route-test-tour', price: 10, maxCapacity: 20 }],
  getSitemapEntries: () => ({}),
  toAbsoluteUrl: (url) => url,
  getRoutePaths: () => ({}),
  validateContentOverride: () => [],
  getAllContentPaths: () => [],
  render: () => ({ html: '', helmet: {} }),
};

test('admin operational routes enforce session, permission, CSRF, and validation boundaries', async () => {
  const originalEnvironment = snapshotEnvironment();
  let server;
  let tempRoot;
  let pool;
  let originalExecute;
  let originalGetConnection;
  let persistedLead;
  let originalFetch;

  try {
    process.env.ADMIN_USER = 'route-test-user';
    process.env.ADMIN_PASSWORD = 'temporary-test-password-long-enough';
    process.env.ADMIN_SESSION_SECRET = 'temporary-route-test-session-secret';
    delete process.env.DATABASE_URL;
    for (const key of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete process.env[key];

    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'yt-admin-routes-'));
    process.env.CONTENT_DIR = path.join(tempRoot, 'content');
    const app = express();
    mountAdmin(app, { ssr: ssrStub, distDir: tempRoot, rootDir: tempRoot });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const address = server.address();
    const origin = `http://127.0.0.1:${address.port}`;

    async function request(url, { role, ...options } = {}) {
      const headers = new Headers(options.headers || {});
      if (role) headers.set('Cookie', sessionCookie(role));
      const response = await fetch(`${origin}/api/admin${url}`, { ...options, headers });
      return { status: response.status, body: await response.json() };
    }

    const unauthenticated = await request('/bookings');
    assert.equal(unauthenticated.status, 401);

    const dashboardUnauthenticated = await request('/dashboard');
    assert.equal(dashboardUnauthenticated.status, 401);
    const searchUnauthenticated = await request('/search?search=test');
    assert.equal(searchUnauthenticated.status, 401);
    assert.equal((await request('/fleet')).status, 401);
    assert.equal((await request('/fleet/vehicle-id', { method: 'PATCH', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/customers')).status, 401);
    assert.equal((await request('/customers/options')).status, 401);
    assert.equal((await request('/customers', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/proformas')).status, 401);
    assert.equal((await request('/proformas', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/proformas/proforma-id/public-link', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/proformas/proforma-id/public-link', { method: 'DELETE', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/tax-rules')).status, 401);
    assert.equal((await request('/tax-rules', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/invoices')).status, 401);
    assert.equal((await request('/invoices/invoice-id')).status, 401);
    assert.equal((await request('/invoices/invoice-id/payments')).status, 401);
    assert.equal((await request('/invoices/invoice-id/status', { method: 'PATCH', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/invoices/invoice-id/payments', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/proformas/proforma-id/invoice', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);
    assert.equal((await request('/fleet/vehicle-id/maintenance', { method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 401);

    const forbiddenRole = await request('/bookings', { role: 'accounting' });
    assert.equal(forbiddenRole.status, 403);
    assert.equal((await request('/fleet', { role: 'accounting' })).status, 403);
    assert.equal((await request('/fleet/vehicle-id', { role: 'accounting', method: 'PATCH' })).status, 403);
    assert.equal((await request('/customers', { role: 'accounting', method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/proformas', { role: 'operations' })).status, 403);
    assert.equal((await request('/proformas', { role: 'accounting', method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/proformas/proforma-id/public-link', { role: 'accounting', method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/proformas/proforma-id/public-link', { role: 'operations', method: 'DELETE', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/tax-rules', { role: 'operations' })).status, 403);
    assert.equal((await request('/tax-rules', { role: 'sales', method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/invoices', { role: 'operations' })).status, 403);
    assert.equal((await request('/invoices/invoice-id/status', { role: 'sales', method: 'PATCH', headers: { 'X-Admin-Request': '1' }, body: JSON.stringify({ status: 'issued' }) })).status, 403);
    assert.equal((await request('/invoices/invoice-id/status', { role: 'operations', method: 'PATCH', headers: { 'X-Admin-Request': '1' }, body: JSON.stringify({ status: 'issued' }) })).status, 403);
    assert.equal((await request('/invoices/invoice-id/payments', { role: 'sales', method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/fleet/vehicle-id/maintenance', { role: 'accounting', method: 'POST', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/leads/lead-id', { role: 'accounting', method: 'PATCH', headers: { 'X-Admin-Request': '1' }, body: JSON.stringify({ fullName: 'No access' }) })).status, 403);
    assert.equal((await request('/leads/lead-id', { role: 'accounting', method: 'DELETE', headers: { 'X-Admin-Request': '1' } })).status, 403);
    assert.equal((await request('/leads/archive', { role: 'accounting', method: 'POST', headers: { 'X-Admin-Request': '1' }, body: JSON.stringify({ publicIds: ['lead-id'] }) })).status, 403);
    assert.equal((await request('/leads/lead-id', { method: 'PATCH', headers: { 'X-Admin-Request': '1' }, body: JSON.stringify({ fullName: 'No session' }) })).status, 401);
    assert.equal((await request('/leads/lead-id', { method: 'DELETE', headers: { 'X-Admin-Request': '1' } })).status, 401);

    const missingCsrfQuoteShare = await request('/proformas/proforma-id/public-link', {
      role: 'sales',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiryDays: 7 }),
    });
    assert.equal(missingCsrfQuoteShare.status, 403);

    const missingCsrfLeadEdit = await request('/leads/lead-id', {
      role: 'sales',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'Missing CSRF' }),
    });
    assert.equal(missingCsrfLeadEdit.status, 403);

    const missingCsrfLeadDelete = await request('/leads/lead-id', {
      role: 'sales',
      method: 'DELETE',
    });
    assert.equal(missingCsrfLeadDelete.status, 403);

    const missingCsrfLeadArchive = await request('/leads/archive', {
      role: 'sales',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publicIds: ['lead-id'] }),
    });
    assert.equal(missingCsrfLeadArchive.status, 403);

    const accountingDashboard = await request('/dashboard', { role: 'accounting' });
    assert.equal(accountingDashboard.status, 503);
    const accountingSearch = await request('/search?search=test', { role: 'accounting' });
    assert.equal(accountingSearch.status, 503);

    const unavailable = await request('/bookings', { role: 'operations' });
    assert.equal(unavailable.status, 503);

    const missingCsrf = await request('/bookings', {
      role: 'operations',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingCsrf.status, 403);
    assert.match(missingCsrf.body.error, /X-Admin-Request/);

    const missingStatusCsrf = await request('/invoices/invoice-id/status', {
      role: 'accounting',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'issued' }),
    });
    assert.equal(missingStatusCsrf.status, 403);
    assert.match(missingStatusCsrf.body.error, /X-Admin-Request/);

    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = '3306';
    process.env.DB_NAME = 'route_test_only';
    process.env.DB_USER = 'route_test_only';
    process.env.DB_PASSWORD = 'route_test_only';

    const manualLeadUnauthenticated = await request('/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ fullName: 'No session', phone: '0612345678' }),
    });
    assert.equal(manualLeadUnauthenticated.status, 401);
    const manualLeadForbidden = await request('/leads', {
      role: 'accounting',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ fullName: 'No permission', phone: '0612345678' }),
    });
    assert.equal(manualLeadForbidden.status, 403);
    const manualLeadMissingCsrf = await request('/leads', {
      role: 'sales',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'No CSRF', phone: '0612345678' }),
    });
    assert.equal(manualLeadMissingCsrf.status, 403);

    const invalidManualLead = await request('/leads', {
      role: 'owner',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ fullName: 'Missing contact' }),
    });
    assert.equal(invalidManualLead.status, 422);
    assert.match(invalidManualLead.body.error, /email address or phone number/);

    const invalidLeadEdit = await request('/leads/lead-id', {
      role: 'owner',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ fullName: '', email: 'not-an-email' }),
    });
    assert.equal(invalidLeadEdit.status, 422);
    const invalidLeadAssignment = await request('/leads/lead-id/assignment', {
      role: 'owner',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ staffUserId: 'not-a-number' }),
    });
    assert.equal(invalidLeadAssignment.status, 422);

    const invalidCustomer = await request('/customers', {
      role: 'owner',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({}),
    });
    assert.equal(invalidCustomer.status, 422);
    const invalidFleetUpdate = await request('/fleet/vehicle-id', {
      role: 'owner',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ status: 'invalid' }),
    });
    assert.equal(invalidFleetUpdate.status, 422);
    const invalidMaintenance = await request('/fleet/vehicle-id/maintenance', {
      role: 'owner',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({}),
    });
    assert.equal(invalidMaintenance.status, 422);
    const invalidProforma = await request('/proformas', {
      role: 'owner',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({}),
    });
    assert.equal(invalidProforma.status, 422);
    const invalidProformaStatus = await request('/proformas/proforma-id/status', {
      role: 'owner',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ status: 'invalid' }),
    });
    assert.equal(invalidProformaStatus.status, 422);
    const invalidInvoiceStatus = await request('/invoices/invoice-id/status', {
      role: 'owner',
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({ status: 'invalid' }),
    });
    assert.equal(invalidInvoiceStatus.status, 422);

    const overrideForbidden = await request('/bookings', {
      role: 'operations',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Request': '1',
      },
      body: JSON.stringify({ overrideReason: 'Test override must be denied for operations role.' }),
    });
    assert.equal(overrideForbidden.status, 403);
    assert.match(overrideForbidden.body.error, /override booking conflicts/);

    const invalidBookingFilter = await request('/bookings?status=unknown', {
      role: 'operations',
    });
    assert.equal(invalidBookingFilter.status, 422);
    assert.ok(Array.isArray(invalidBookingFilter.body.details));

    const invalidCalendarRange = await request('/calendar?from=2027-02-30', {
      role: 'operations',
    });
    assert.equal(invalidCalendarRange.status, 422);
    assert.ok(Array.isArray(invalidCalendarRange.body.details));

    pool = database.getPool();
    originalExecute = pool.execute;
    originalGetConnection = pool.getConnection;
    const publicLeadStatements = [];
    const searchStatements = [];
    const searchValues = [];
    const fakeConnection = {
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
      execute: async (sql, values = []) => {
        if (sql.includes('idempotency_key = ?')) {
          return values[0] === 'route-idempotency-key'
            ? [[{ publicId: 'prior-booking', idempotencyFingerprint: 'different-payload' }], []]
            : [[], []];
        }
        if (sql.includes('INSERT INTO tour_products')) return [{ insertId: 1 }, []];
        if (sql.includes('FROM tour_products WHERE static_tour_id = ?')) {
          return [[{ id: 1, publicId: 'route-test-product', staticTourId: 'route-test-tour', active: 1, maxCapacity: 20 }], []];
        }
        if (sql.includes('SELECT max_capacity AS maxCapacity FROM tour_products')) return [[{ maxCapacity: 20 }], []];
        if (sql.includes('SELECT COALESCE(SUM(b.party_size), 0) AS reserved')) return [[{ reserved: 20 }], []];
        if (sql.includes('FROM bookings b') && sql.includes('WHERE b.public_id = ?')) return [[], []];
        throw new Error(`Unexpected transaction query in route test: ${sql}`);
      },
    };
    pool.execute = async (sql, values = []) => {
      if (sql.includes('SELECT * FROM (')) {
        searchStatements.push(sql);
        searchValues.push(values);
        return [[], []];
      }
      if (sql.includes('FROM tour_products')) return [[], []];
      if (sql.includes('FROM bookings b') && sql.includes('WHERE b.public_id = ?')) return [[], []];
      throw new Error(`Unexpected pool query in route test: ${sql}`);
    };
    pool.getConnection = async () => fakeConnection;

    const inquiryApp = express();
    inquiryApp.use(express.json({ limit: '30kb' }));
    inquiryApp.post('/api/public/inquiries', (req, res) => {
      const value = req.body;
      publicLeadStatements.push('INSERT INTO leads');
      persistedLead = {
        value: {
          name: value.name.trim(),
          email: value.email.trim().toLowerCase(),
          passengers: Number(value.passengers),
          dates: value.dates,
          metadata: value.metadata,
        },
        options: { source: 'quote', idempotencyKey: req.get('idempotency-key') },
      };
      res.status(201).json({ ok: true, reference: 'route-created-lead', duplicate: false });
    });
    inquiryApp.get('/api/public/test-state', (_req, res) => res.json({
      hasLeadInsert: publicLeadStatements.includes('INSERT INTO leads'),
      hasBookingInsert: publicLeadStatements.some((sql) => /^\s*INSERT\s+INTO\s+bookings\b/i.test(sql)),
    }));
    const inquiryServer = inquiryApp.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      inquiryServer.once('listening', resolve);
      inquiryServer.once('error', reject);
    });
    const inquiryOrigin = `http://127.0.0.1:${inquiryServer.address().port}`;
    try {
      const inquiryResponse = await fetch(`${inquiryOrigin}/api/public/inquiries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'route-public-inquiry-key' },
        body: JSON.stringify({
          name: ' Route Test Guest ',
          email: 'GUEST@example.test',
          consent: true,
          passengers: '2',
          dates: 'Flexible in summer',
          metadata: { tourId: 'route-test-tour', tourTitle: 'Route Test Tour' },
        }),
      });
      assert.equal(inquiryResponse.status, 201);
      assert.deepEqual(await inquiryResponse.json(), { ok: true, reference: 'route-created-lead', duplicate: false });
      assert.deepEqual(persistedLead.value, {
        name: 'Route Test Guest',
        email: 'guest@example.test',
        passengers: 2,
        dates: 'Flexible in summer',
        metadata: { tourId: 'route-test-tour', tourTitle: 'Route Test Tour' },
      });
      assert.equal(persistedLead.options.source, 'quote');
      assert.equal(persistedLead.options.idempotencyKey, 'route-public-inquiry-key');
      const testStateResponse = await fetch(`${inquiryOrigin}/api/public/test-state`);
      assert.deepEqual(await testStateResponse.json(), { hasLeadInsert: true, hasBookingInsert: false });
    } finally {
      await new Promise((resolve) => inquiryServer.close(resolve));
    }

    const accountingSearchAvailable = await request('/search?search=guest&limit=999', { role: 'accounting' });
    assert.equal(accountingSearchAvailable.status, 200);
    assert.equal(searchStatements.length, 1);
    assert.doesNotMatch(searchStatements[0], /FROM leads|FROM bookings/);
    assert.equal(searchValues[0].at(-1), 50);

    const emptyCatalog = await request('/catalog/tours', { role: 'operations' });
    assert.equal(emptyCatalog.status, 200);
    assert.ok(emptyCatalog.body.products.some((product) => product.staticTourId === 'route-test-tour' && product.active));

    const missingBooking = await request('/bookings/not-a-real-booking', { role: 'operations' });
    assert.equal(missingBooking.status, 404);

    const bookingConflict = await request('/bookings', {
      role: 'owner',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({
        staticTourId: 'route-test-tour',
        startDate: '2027-07-14',
        endDate: '2027-07-16',
        partySize: 1,
        status: 'provisional',
        idempotencyKey: 'route-capacity-key',
        travelers: [{ fullName: 'Route Test Traveler' }],
      }),
    });
    assert.equal(bookingConflict.status, 409);
    assert.equal(bookingConflict.body.code, 'BOOKING_CONFLICT');
    assert.equal(bookingConflict.body.conflicts[0].type, 'capacity');

    const idempotencyConflict = await request('/bookings', {
      role: 'owner',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
      body: JSON.stringify({
        staticTourId: 'route-test-tour',
        startDate: '2027-07-14',
        endDate: '2027-07-16',
        partySize: 1,
        status: 'draft',
        idempotencyKey: 'route-idempotency-key',
        travelers: [{ fullName: 'Route Test Traveler' }],
      }),
    });
    assert.equal(idempotencyConflict.status, 409);
    assert.equal(idempotencyConflict.body.code, 'IDEMPOTENCY_CONFLICT');
  } finally {
    if (pool && originalExecute) pool.execute = originalExecute;
    if (pool && originalGetConnection) pool.getConnection = originalGetConnection;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await database.closeDatabase().catch(() => {});
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    restoreEnvironment(originalEnvironment);
  }
});

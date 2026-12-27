import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mountAdmin } from '../admin-server.js';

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
    u: 'outreach-route-test-user',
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
  getTours: () => [],
  getSitemapEntries: () => ({}),
  toAbsoluteUrl: (url) => url,
  getRoutePaths: () => ({}),
  validateContentOverride: () => [],
  getAllContentPaths: () => [],
  render: () => ({ html: '', helmet: {} }),
};

const validBody = {
  csvText: [
    'email,name,company,source,consent',
    'contact@example.test,Nora,Atlas Voyages,partenaire,oui',
  ].join('\n'),
  subject: 'Bonjour {{name}}',
  body: 'Votre société : {{company}}',
};

test('Outreach routes enforce session, permission and CSRF, then simulate safely', async () => {
  const originalEnvironment = snapshotEnvironment();
  let server;
  let tempRoot;

  try {
    process.env.ADMIN_USER = 'outreach-route-test-user';
    process.env.ADMIN_PASSWORD = 'temporary-outreach-route-password';
    process.env.ADMIN_SESSION_SECRET = 'temporary-outreach-route-secret';
    delete process.env.DATABASE_URL;
    for (const key of ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) delete process.env[key];

    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'yt-outreach-routes-'));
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

    async function request(url, { role, csrf = false, ...options } = {}) {
      const headers = new Headers(options.headers || {});
      if (role) headers.set('Cookie', sessionCookie(role));
      if (csrf) headers.set('X-Admin-Request', '1');
      const response = await fetch(`${origin}/api/admin${url}`, { ...options, headers });
      return { status: response.status, body: await response.json() };
    }

    const unauthenticated = await request('/outreach/preview', {
      method: 'POST',
      csrf: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    assert.equal(unauthenticated.status, 401);

    const forbiddenRole = await request('/outreach/simulate', {
      role: 'accounting',
      csrf: true,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
    });
    assert.equal(forbiddenRole.status, 403);

    const missingCsrf = await request('/outreach/preview', {
      role: 'owner',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
      method: 'POST',
    });
    assert.equal(missingCsrf.status, 403);
    assert.match(missingCsrf.body.error, /X-Admin-Request/);

    const preview = await request('/outreach/preview', {
      role: 'sales',
      csrf: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
      method: 'POST',
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.mode, 'simulation');
    assert.equal(preview.body.rowCount, 1);
    assert.equal(preview.body.mapping.email, 'email');
    assert.equal(preview.body.mapping.source, 'source');

    const simulated = await request('/outreach/simulate', {
      role: 'sales',
      csrf: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validBody),
      method: 'POST',
    });
    assert.equal(simulated.status, 200);
    assert.equal(simulated.body.status, 'simulated');
    assert.equal(simulated.body.summary.validCount, 1);
    assert.equal(simulated.body.rows[0].email, 'c***@example.test');
    assert.equal(simulated.body.rows[0].rendered.subject, 'Bonjour Nora');
    assert.doesNotMatch(JSON.stringify(simulated.body), /contact@example\.test/);
    assert.match(simulated.body.warning, /Aucun e-mail n’a été envoyé/);

    const realAddress = await request('/outreach/simulate', {
      role: 'owner',
      csrf: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...validBody,
        csvText: validBody.csvText.replace('contact@example.test', 'contact@company.fr'),
      }),
      method: 'POST',
    });
    assert.equal(realAddress.status, 200);
    assert.equal(realAddress.body.summary.validCount, 0);
    assert.equal(realAddress.body.summary.invalidCount, 1);
    assert.match(realAddress.body.rows[0].errors.join(' '), /fictives/);
    assert.doesNotMatch(JSON.stringify(realAddress.body), /contact@company\.fr/);

    const invalidCsv = await request('/outreach/simulate', {
      role: 'owner',
      csrf: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvText: 'name\nNora' }),
      method: 'POST',
    });
    assert.equal(invalidCsv.status, 422);
    assert.match(invalidCsv.body.error, /e-mail est obligatoire/);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
    restoreEnvironment(originalEnvironment);
  }
});

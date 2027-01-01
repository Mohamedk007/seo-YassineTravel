import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mountPublicQuoteRoutes } from '../server/routes/public-quotes.js';

const ENV_KEYS = ['DATABASE_URL', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];

test('public quote routes fail closed without a configured SQL database', async () => {
  const originalEnvironment = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  const app = express();
  let server;
  try {
    for (const key of ENV_KEYS) delete process.env[key];
    mountPublicQuoteRoutes(app);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const token = 'a'.repeat(43);
    const page = await fetch(`${origin}/quote/${token}`);
    assert.equal(page.status, 503);
    assert.match(page.headers.get('cache-control'), /no-store/);
    assert.match(page.headers.get('x-robots-tag'), /noindex/);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.match(await page.text(), /Quote unavailable/);
    const acceptance = await fetch(`${origin}/api/public/quotes/${token}/accept`, { method: 'POST' });
    assert.equal(acceptance.status, 503);
    assert.deepEqual(await acceptance.json(), { error: 'Quote links are temporarily unavailable.' });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    for (const [key, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { consumeRateLimit } from '../server/modules/rate-limit.js';

const originalDatabaseUrl = process.env.DATABASE_URL;
const originalDbHost = process.env.DB_HOST;
const originalDbName = process.env.DB_NAME;
const originalDbUser = process.env.DB_USER;
const originalDbPassword = process.env.DB_PASSWORD;

function restoreDatabaseEnv() {
  for (const [key, value] of Object.entries({
    DATABASE_URL: originalDatabaseUrl,
    DB_HOST: originalDbHost,
    DB_NAME: originalDbName,
    DB_USER: originalDbUser,
    DB_PASSWORD: originalDbPassword,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test('database rate limiter increments a bucket and enforces the limit', async () => {
  process.env.DB_HOST = '127.0.0.1';
  process.env.DB_NAME = 'test';
  process.env.DB_USER = 'test';
  process.env.DB_PASSWORD = 'test';
  delete process.env.DATABASE_URL;

  const db = await import('../server/db.js');
  const pool = db.getPool();
  const originalExecute = pool.execute;
  const calls = [];
  let count = 0;
  pool.execute = async (sql, values) => {
    calls.push({ sql, values });
    if (sql.startsWith('INSERT')) {
      count += 1;
      return [{ affectedRows: 1 }];
    }
    return [[{ hit_count: count, window_started_at: new Date() }]];
  };
  try {
    const first = await consumeRateLimit('test-bucket', { limit: 2, windowMs: 60_000 });
    const second = await consumeRateLimit('test-bucket', { limit: 2, windowMs: 60_000 });
    const third = await consumeRateLimit('test-bucket', { limit: 2, windowMs: 60_000 });
    assert.equal(first.allowed, true);
    assert.equal(second.allowed, true);
    assert.equal(third.allowed, false);
    assert.equal(calls.filter(({ sql }) => sql.startsWith('INSERT')).length, 3);
  } finally {
    pool.execute = originalExecute;
    await db.closeDatabase();
    restoreDatabaseEnv();
  }
});

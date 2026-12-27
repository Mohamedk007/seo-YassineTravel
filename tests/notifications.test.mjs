import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMailTransport,
  formatLeadEmail,
  formatNewsletterEmail,
  isNotificationConfigured,
  MAX_ATTEMPTS,
  processNotificationBatch,
  retryDelaySeconds,
} from '../server/modules/notification-worker.js';

const smtpEnv = {
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_SECURE: 'false',
  SMTP_USER: 'mailer@example.com',
  SMTP_PASSWORD: 'local-test-secret',
  NOTIFICATION_FROM: 'admin@yassinetravel.com',
  NOTIFICATION_TO: 'contact@yassinetravel.com',
};

test('notification delivery is disabled until all required SMTP settings exist', () => {
  assert.equal(isNotificationConfigured({}), false);
  assert.equal(isNotificationConfigured(smtpEnv), true);
});

test('mail formatter includes transfer details and escapes user-provided HTML', () => {
  const email = formatLeadEmail({
    source: 'airport_transfer',
    publicId: 'ref-123',
    name: '<img src=x onerror=alert(1)>',
    airportCode: 'RAK',
    arrivalDate: '2026-12-27',
    arrivalTime: '15:30',
    flightNumber: 'AT123',
    passengers: 2,
    dropoff: 'Marrakech',
  });
  assert.match(email.subject, /airport transfer/i);
  assert.match(email.text, /Airport: RAK/);
  assert.match(email.text, /Flight: AT123/);
  assert.doesNotMatch(email.html, /<img/);
  assert.match(email.html, /&lt;img/);
});

test('mail formatter includes the requested tour name', () => {
  const email = formatLeadEmail({ source: 'quote', tourTitle: 'Atlas day tour', name: 'Guest' });
  assert.match(email.text, /Service \/ tour: Atlas day tour/);
});
test('newsletter formatter creates a safe staff alert', () => {
  const email = formatNewsletterEmail({ email: '<subscriber@example.com>', locale: 'fr', source: 'newsletter' });
  assert.match(email.subject, /newsletter/i);
  assert.match(email.text, /Language: fr/);
  assert.doesNotMatch(email.html, /<subscriber/);
});
test('retry delays are exponential and capped; terminal attempts are bounded', () => {
  assert.equal(retryDelaySeconds(1), 60);
  assert.equal(retryDelaySeconds(3), 240);
  assert.equal(retryDelaySeconds(99), 21600);
  assert.equal(MAX_ATTEMPTS, 8);
});

test('worker sends and marks a claimed event sent', async () => {
  const sql = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(statement) {
      sql.push(statement);
      if (statement.startsWith('SELECT')) return [[{ id: 8, event_type: 'lead.created', payload_json: { source: 'quote', name: 'Amina' }, attempts: 0 }]];
      return [{ affectedRows: 1 }];
    },
  };
  const pool = {
    async getConnection() { return connection; },
    async execute(statement) { sql.push(statement); return [{ affectedRows: 1 }]; },
  };
  const sent = [];
  const result = await processNotificationBatch({
    pool,
    env: smtpEnv,
    transport: { async sendMail(message) { sent.push(message); } },
    limit: 1,
  });
  assert.deepEqual(result, { sent: 1, retried: 0, failed: 0 });
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Name: Amina/);
  assert.equal(sent[0].from, 'admin@yassinetravel.com');
  assert.equal(sent[0].to, 'contact@yassinetravel.com');
  assert.equal(sent[0].replyTo, undefined);
  assert.ok(sql.some((statement) => statement.includes("status = 'sent'")));
});

test('worker uses a validated guest email as Reply-To for lead requests', async () => {
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(statement) {
      if (statement.startsWith('SELECT')) {
        return [[{
          id: 10,
          event_type: 'lead.created',
          payload_json: { source: 'quote', name: 'Guest', email: 'guest@example.com' },
          attempts: 0,
        }]];
      }
      return [{ affectedRows: 1 }];
    },
  };
  const pool = {
    async getConnection() { return connection; },
    async execute() { return [{ affectedRows: 1 }]; },
  };
  const sent = [];
  await processNotificationBatch({
    pool,
    env: smtpEnv,
    transport: { async sendMail(message) { sent.push(message); } },
    limit: 1,
  });
  assert.equal(sent[0].replyTo, 'guest@example.com');
});

test('worker schedules retry and stores only a safe error code', async () => {
  const sql = [];
  const connection = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async query(statement) {
      sql.push(statement);
      if (statement.startsWith('SELECT')) return [[{ id: 9, event_type: 'lead.created', payload_json: { source: 'quote' }, attempts: 0 }]];
      return [{ affectedRows: 1 }];
    },
  };
  const pool = {
    async getConnection() { return connection; },
    async execute(statement, values) { sql.push({ statement, values }); return [{ affectedRows: 1 }]; },
  };
  const result = await processNotificationBatch({
    pool,
    env: smtpEnv,
    transport: { async sendMail() { throw Object.assign(new Error('password=TOPSECRET'), { code: 'ETIMEDOUT' }); } },
    limit: 1,
  });
  assert.deepEqual(result, { sent: 0, retried: 1, failed: 0 });
  const update = sql.find((entry) => typeof entry === 'object' && entry.statement.includes("status = 'pending'"));
  assert.deepEqual(update.values, [60, 'Notification delivery failed (ETIMEDOUT).', 9]);
  assert.doesNotMatch(JSON.stringify(update), /TOPSECRET/);
});

test('SMTP transport rejects invalid host and validates required options', () => {
  assert.throws(() => createMailTransport({ ...smtpEnv, SMTP_HOST: 'smtp.example.com;evil' }), /SMTP_HOST is invalid/);
  assert.throws(() => createMailTransport({ ...smtpEnv, SMTP_PORT: '70000' }), /SMTP_PORT is invalid/);
});

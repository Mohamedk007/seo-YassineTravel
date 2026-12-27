import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OutreachValidationError,
  maskEmail,
  normalizeEmail,
  parseCsv,
  previewOutreach,
  simulateOutreach,
} from '../server/modules/outreach.js';

const validCsv = [
  'email,name,company,source,consent',
  'Samira@Example.TEST,Samira,Atlas Voyages,partenaire,oui',
  'other@example.org,,,salon,non',
].join('\n');

test('outreach normalizes and masks test addresses', () => {
  assert.equal(normalizeEmail('  Contact@Example.TEST '), 'contact@example.test');
  assert.equal(maskEmail('Contact@Example.TEST'), 'c***@example.test');
  assert.equal(maskEmail('not-an-email'), 'adresse masquée');
});

test('outreach parses BOM, quoted fields and delimiters', () => {
  const parsed = parseCsv('\uFEFFemail;name;source\n"one@example.test";"Nom; test";"salon"');
  assert.deepEqual(parsed.headers, ['email', 'name', 'source']);
  assert.equal(parsed.rows[0].cells[1], 'Nom; test');
  assert.equal(parsed.delimiter, ';');
});

test('outreach preview maps bilingual headers without processing contacts', () => {
  const result = previewOutreach({ csvText: 'Adresse e-mail;Nom;Origine\none@example.test;Nora;partenaire' });
  assert.equal(result.mode, 'simulation');
  assert.equal(result.rowCount, 1);
  assert.equal(result.mapping.email, 'Adresse e-mail');
  assert.equal(result.mapping.name, 'Nom');
  assert.equal(result.mapping.source, 'Origine');
});

test('outreach simulation accepts only fake domains and reports every row state', () => {
  const csv = [
    'email,name,company,source,consent',
    'valid@example.test,Nora,Atlas,partner,oui',
    'VALID@example.test,Duplicate,Atlas,partner,oui',
    'real@company.fr,Real,Company,partner,oui',
    'missing-source@example.org,No source,,,' ,
    'suppressed@example.net,Blocked,Company,partner,oui',
  ].join('\n');
  const result = simulateOutreach({
    csvText: csv,
    subject: 'Bonjour {{name}}',
    body: 'Votre société : {{company}}',
  }, { suppressedEmails: ['suppressed@example.net'] });

  assert.deepEqual(result.summary, {
    totalRows: 5,
    validCount: 1,
    invalidCount: 2,
    duplicateCount: 1,
    suppressedCount: 1,
  });
  assert.equal(result.rows[0].status, 'simulated');
  assert.equal(result.rows[0].rendered.subject, 'Bonjour Nora');
  assert.equal(result.rows[0].rendered.body, 'Votre société : Atlas');
  assert.equal(result.rows[1].status, 'duplicate');
  assert.equal(result.rows[2].status, 'invalid');
  assert.match(result.rows[2].errors.join(' '), /fictives/);
  assert.equal(result.rows[4].status, 'suppressed');
  assert.equal(result.rows[0].email, 'v***@example.test');
  assert.doesNotMatch(JSON.stringify(result), /Samira@|real@company|suppressed@example/);
});

test('outreach requires email, source and consent or a contact reason', () => {
  assert.throws(
    () => simulateOutreach({ csvText: 'name\nNora' }),
    (error) => error instanceof OutreachValidationError && /e-mail est obligatoire/.test(error.message),
  );
  assert.throws(
    () => simulateOutreach({ csvText: 'email\none@example.test' }),
    (error) => error instanceof OutreachValidationError && /source est obligatoire/.test(error.message),
  );
  const result = simulateOutreach({
    csvText: 'email,source,consentReason\none@example.test,partenaire,Premier contact professionnel',
  });
  assert.equal(result.summary.validCount, 1);
  assert.equal(result.rows[0].consent, false);
  assert.equal(result.rows[0].consentReason, 'Premier contact professionnel');
});

test('outreach applies fallbacks and keeps the simulation identifier stable', () => {
  const input = {
    csvText: 'email,name,company,source,consent\none@example.test,,,partenaire,oui',
    subject: 'Bonjour {{name}}',
    body: 'Votre société : {{company}}',
    fallbackName: 'Madame, Monsieur',
    fallbackCompany: 'votre entreprise',
  };
  const first = simulateOutreach(input);
  const second = simulateOutreach(input);
  assert.equal(first.simulationId, second.simulationId);
  assert.equal(first.rows[0].name, 'Madame, Monsieur');
  assert.equal(first.rows[0].company, 'votre entreprise');
  assert.equal(first.rows[0].rendered.subject, 'Bonjour Madame, Monsieur');
  assert.equal(first.rows[0].rendered.body, 'Votre société : votre entreprise');
});

test('outreach rejects duplicate CSV headers', () => {
  assert.throws(
    () => parseCsv('email,email,source\none@example.test,other@example.test,partner'),
    (error) => error instanceof OutreachValidationError && /en-têtes CSV doivent être uniques/.test(error.message),
  );
});

test('outreach rejects unknown template variables', () => {
  assert.throws(
    () => simulateOutreach({ csvText: validCsv, subject: 'Bonjour {{country}}' }),
    (error) => error instanceof OutreachValidationError && /Variable\(s\) inconnue/.test(error.message),
  );
});

test('outreach rejects malformed CSV before simulation', () => {
  assert.throws(
    () => parseCsv('email,source\n"broken@example.test,partner'),
    (error) => error instanceof OutreachValidationError && /guillemet non fermé/.test(error.message),
  );
});

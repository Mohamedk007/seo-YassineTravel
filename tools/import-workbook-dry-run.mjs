#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { analyzeWorkbookRows, parseCsv } from '../server/modules/workbook-import.js';

function usage(message) {
  if (message) console.error(`Error: ${message}`);
  console.error('Usage: node tools/import-workbook-dry-run.mjs --dry-run --input <private.csv> [--staging <staging.csv>] [--report <report.json>] [--target <staging-label>]');
  process.exit(2);
}

function argumentsMap(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith('--')) continue;
    if (item === '--dry-run') values.set(item, true);
    else values.set(item, argv[++index]);
  }
  return values;
}

const args = argumentsMap(process.argv.slice(2));
if (!args.has('--dry-run')) usage('This command requires --dry-run and never performs an import.');
const input = args.get('--input');
if (!input) usage('Provide a private CSV file with --input.');
const target = String(args.get('--target') || 'staging').toLowerCase();
if (/(prod|production|live|principal)/i.test(target)) usage('Production-like targets are refused.');
if (path.extname(input).toLowerCase() !== '.csv') usage('Only CSV is supported until the optional XLSX parser is explicitly installed.');

try {
  const workbookRows = parseCsv(await fs.readFile(input, 'utf8'));
  let stagingRows = [];
  if (args.get('--staging')) {
    const stagingPath = args.get('--staging');
    if (path.extname(stagingPath).toLowerCase() !== '.csv') usage('The staging comparison file must be CSV.');
    stagingRows = parseCsv(await fs.readFile(stagingPath, 'utf8'));
  }
  const report = {
    mode: 'dry-run',
    target,
    sourceFormat: 'csv',
    ...analyzeWorkbookRows(workbookRows, stagingRows),
  };
  const json = JSON.stringify(report, null, 2);
  if (args.get('--report')) await fs.writeFile(args.get('--report'), `${json}\n`, 'utf8');
  console.log(json);
} catch (error) {
  usage(error.message);
}

import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from '../server/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, '..', 'server', 'migrations');

function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let quote = null;
  let delimiter = ';';
  let lineStart = 0;
  const lines = sql.split(/(?<=\n)/);
  let offset = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!quote && trimmed.toUpperCase().startsWith('DELIMITER ')) {
      delimiter = trimmed.slice('DELIMITER '.length).trim();
      offset += line.length;
      start = offset;
      lineStart = offset;
      continue;
    }
    offset += line.length;
    if (delimiter !== ';' && !quote && trimmed === delimiter) {
      const statement = sql.slice(start, lineStart).trim();
      if (statement) statements.push(statement);
      start = offset;
      lineStart = offset;
      delimiter = ';';
      continue;
    }
    lineStart = offset;
  }

  let buffer = '';
  quote = null;
  for (const char of sql.slice(start)) {
    if (quote) {
      buffer += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      buffer += char;
    } else if (char === ';') {
      if (buffer.trim()) statements.push(buffer.trim());
      buffer = '';
    } else {
      buffer += char;
    }
  }
  if (buffer.trim()) statements.push(buffer.trim());
  return statements;
}

async function main() {
  const pool = getPool();
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(100) NOT NULL PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    const files = (await readdir(migrationsDir))
      .filter((file) => /^\d+_.+\.sql$/.test(file))
      .sort();
    const [applied] = await pool.query('SELECT version, checksum FROM schema_migrations');
    const appliedByVersion = new Map(applied.map((row) => [row.version, row.checksum]));

    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      const checksum = crypto.createHash('sha256').update(sql).digest('hex');
      const previous = appliedByVersion.get(version);
      if (previous) {
        if (previous !== checksum) throw new Error(`Migration ${version} was changed after it was applied.`);
        continue;
      }

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        for (const statement of splitSqlStatements(sql)) {
          await connection.query(statement);
        }
        await connection.query('INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)', [version, checksum]);
        await connection.commit();
        console.log(`Applied migration ${version}`);
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }
    console.log('Database migrations are up to date.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});

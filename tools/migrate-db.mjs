import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from '../server/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, '..', 'server', 'migrations');
const pool = getPool();

try {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(100) NOT NULL PRIMARY KEY,
    checksum CHAR(64) NOT NULL,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  const files = (await readdir(migrationsDir)).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();
  const [applied] = await pool.query('SELECT version, checksum FROM schema_migrations');
  const appliedByVersion = new Map(applied.map((row) => [row.version, row.checksum]));

  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const previous = appliedByVersion.get(version);
    if (previous) {
      if (previous !== checksum) throw new Error(`Migration ${version} was changed after it was applied.`);
      continue;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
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

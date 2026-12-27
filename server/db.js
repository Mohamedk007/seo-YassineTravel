import mysql from 'mysql2/promise';

const REQUIRED_ENV = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
let pool;

function getConfig() {
  if (process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    if (url.protocol !== 'mysql:' && url.protocol !== 'mysql2:') {
      const error = new Error('DATABASE_URL must use the mysql:// scheme.');
      error.code = 'DB_CONFIG_INVALID';
      throw error;
    }
    return {
      host: url.hostname,
      port: Number(url.port || 3306),
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      waitForConnections: true,
      connectionLimit: Math.max(1, Math.min(Number(process.env.DB_POOL_SIZE || 3), 10)),
      queueLimit: 0,
      connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS || 10000),
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
      ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}),
    };
  }

  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length) {
    const error = new Error(`Database configuration is incomplete: set DATABASE_URL or ${missing.join(', ')}`);
    error.code = 'DB_CONFIG_MISSING';
    throw error;
  }

  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    waitForConnections: true,
    connectionLimit: Math.max(1, Math.min(Number(process.env.DB_POOL_SIZE || 3), 10)),
    queueLimit: 0,
    connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS || 10000),
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}),
  };
}

export function isDatabaseConfigured() {
  return Boolean(process.env.DATABASE_URL) || REQUIRED_ENV.every((key) => Boolean(process.env[key]));
}

export function getPool() {
  if (!pool) pool = mysql.createPool(getConfig());
  return pool;
}

export async function query(sql, values = []) {
  const [rows] = await getPool().execute(sql, values);
  return rows;
}

export async function withTransaction(work) {
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function checkDatabase() {
  if (!isDatabaseConfigured()) {
    return { configured: false, connected: false };
  }
  try {
    await query('SELECT 1 AS ok');
    return { configured: true, connected: true };
  } catch {
    return { configured: true, connected: false };
  }
}

export async function closeDatabase() {
  if (!pool) return;
  await pool.end();
  pool = undefined;
}

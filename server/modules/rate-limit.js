import { query } from '../db.js';

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;

export async function consumeRateLimit(bucketKey, { limit = 12, windowMs = DEFAULT_WINDOW_MS } = {}) {
  const key = String(bucketKey || 'unknown').slice(0, 255);
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  const result = await query(
    `INSERT INTO rate_limit_buckets (bucket_key, window_started_at, hit_count)
     VALUES (?, ?, 1)
     ON DUPLICATE KEY UPDATE
       hit_count = IF(window_started_at <= ?, 1, hit_count + 1),
       window_started_at = IF(window_started_at <= ?, VALUES(window_started_at), window_started_at)`,
    [key, now, cutoff, cutoff]
  );
  const rows = await query('SELECT hit_count, window_started_at FROM rate_limit_buckets WHERE bucket_key = ? LIMIT 1', [key]);
  const row = rows[0];
  return {
    allowed: Number(row?.hit_count || 0) <= limit,
    remaining: Math.max(0, limit - Number(row?.hit_count || 0)),
    resetAt: row?.window_started_at ? new Date(new Date(row.window_started_at).getTime() + windowMs) : new Date(now.getTime() + windowMs),
    result,
  };
}

export async function cleanupRateLimitBuckets(maxAgeMs = 24 * 60 * 60 * 1000) {
  const cutoff = new Date(Date.now() - maxAgeMs);
  const result = await query('DELETE FROM rate_limit_buckets WHERE updated_at < ?', [cutoff]);
  return result.affectedRows || 0;
}

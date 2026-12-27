import { closeDatabase } from '../server/db.js';
import { isNotificationConfigured, processNotificationBatch } from '../server/modules/notification-worker.js';

let exitCode = 0;
try {
  if (!isNotificationConfigured()) {
    console.log(JSON.stringify({ ok: true, enabled: false, reason: 'SMTP settings are incomplete.' }));
  } else {
    const result = await processNotificationBatch({ limit: process.env.NOTIFICATION_BATCH_SIZE || 10 });
    console.log(JSON.stringify({ ok: true, enabled: true, ...result }));
  }
} catch (error) {
  exitCode = 1;
  console.error('[notification-worker] run failed:', error.message);
} finally {
  await closeDatabase();
}
if (exitCode) process.exitCode = exitCode;

import { checkDatabase, closeDatabase } from '../server/db.js';

const result = await checkDatabase();
console.log(JSON.stringify({
  ok: result.connected,
  databaseConfigured: result.configured,
}, null, 2));
await closeDatabase();
if (!result.connected) process.exitCode = 1;

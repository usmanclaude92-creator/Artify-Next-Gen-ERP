import { fileURLToPath } from 'node:url';
import { connect } from '../db/connect.ts';
import { allPassed, expectedMigrationCount, verifyDatabase } from './verifyRestore.ts';

// Usage: DATABASE_URL=<the restored copy> npm run verify-restore -w @artify/api   (read-only; exit 1 on any failed check)
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required: point it at the RESTORED COPY, never at production.');
  process.exit(2);
}
const connection = await connect(url);
const journal = fileURLToPath(new URL('../../drizzle/meta/_journal.json', import.meta.url));
const checks = await verifyDatabase(connection.db, { expectedMigrations: expectedMigrationCount(journal) });
for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.detail}`);
await connection.close();
console.log(allPassed(checks) ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exit(allPassed(checks) ? 0 : 1);

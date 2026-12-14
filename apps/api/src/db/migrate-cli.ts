import { connect } from './connect.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required, e.g. postgres://artify:artify@localhost:5432/artify or pglite://./.data/dev');
  process.exit(1);
}
const connection = await connect(url);
await connection.migrate();
await connection.close();
console.log(`Migrations applied (${connection.kind}).`);

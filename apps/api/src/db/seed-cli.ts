import { connect } from './connect.ts';
import { seedDemo } from './seed.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to load demo data in production.');
  process.exit(1);
}
const connection = await connect(url);
await connection.migrate();
await seedDemo(connection.db);
await connection.close();
console.log('Demo Holding tenant is seeded.');

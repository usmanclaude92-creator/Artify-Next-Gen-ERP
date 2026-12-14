import { buildApp } from './app.ts';
import { createTokenVerifier } from './auth.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/connect.ts';
import { assertRlsReady } from './db/rls.ts';

const config = loadConfig();
const connection = await connect(config.DATABASE_URL);
if (config.AUTO_MIGRATE) await connection.migrate();
await assertRlsReady(connection.db); // refuse to serve without tenant isolation

const app = await buildApp({ config, db: connection.db, verify: createTokenVerifier(config) });
await app.listen({ port: config.PORT, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await connection.close();
    process.exit(0);
  });
}

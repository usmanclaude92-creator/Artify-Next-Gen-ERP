// Neon Function entry point: serves the Fastify app through a web-standard fetch handler (no listening port).
// Configuration comes from the function's environment (see docs/operations/neon-function.md). Migrations are applied
// as a separate step (npm run migrate), never at request time.
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { createTokenVerifier } from './auth.ts';
import { loadConfig } from './config.ts';
import { connect } from './db/connect.ts';
import { assertRlsReady } from './db/rls.ts';

let appPromise: Promise<FastifyInstance> | undefined;

function start(): Promise<FastifyInstance> {
  return (async () => {
    // Neon injects DATABASE_URL for its owner role; the tables belong to role afe_dev, so the function takes its own URL.
    const config = loadConfig({ ...process.env, DATABASE_URL: process.env.AFE_DATABASE_URL ?? process.env.DATABASE_URL });
    const connection = await connect(config.DATABASE_URL);
    if (config.AUTO_MIGRATE) await connection.migrate();
    await assertRlsReady(connection.db);
    const app = await buildApp({ config, db: connection.db, verify: createTokenVerifier(config) });
    await app.ready();
    return app;
  })().catch(error => {
    appPromise = undefined; // try again on the next request instead of caching the failure
    throw error;
  });
}

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'host', 'content-length']);

export default {
  async fetch(request: Request): Promise<Response> {
    let app: FastifyInstance;
    try {
      app = await (appPromise ??= start());
    } catch (error) {
      console.error('API failed to start', error instanceof Error ? error.message : error);
      return new Response(JSON.stringify({ code: 'unavailable', title: 'The API is not available' }), { status: 503, headers: { 'content-type': 'application/problem+json' } });
    }
    const url = new URL(request.url);
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      if (!HOP_BY_HOP.has(key)) headers[key] = value;
    });
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const res = await app.inject({ method: request.method as 'GET', url: `${url.pathname}${url.search}`, headers, ...(hasBody ? { payload: await request.text() } : {}) });
    const out = new Headers();
    for (const [key, value] of Object.entries(res.headers)) {
      if (value === undefined || HOP_BY_HOP.has(key)) continue;
      for (const v of Array.isArray(value) ? value : [String(value)]) out.append(key, v);
    }
    const noBody = res.statusCode === 204 || res.statusCode === 304;
    return new Response(noBody ? null : res.rawPayload, { status: res.statusCode, headers: out });
  }
};

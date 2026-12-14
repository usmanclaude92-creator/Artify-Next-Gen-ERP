import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import type { TokenVerifier } from './auth.ts';
import type { Config } from './config.ts';
import type { Database } from './db/connect.ts';
import { AppError } from './errors.ts';
import { buildOpenApi } from './openapi.ts';
import { registerRoutes, type AnyRoute } from './route.ts';
import { auditRoutes } from './routes/audit.ts';
import { companyRoutes } from './routes/companies.ts';
import { meRoute } from './routes/me.ts';
import { healthRoute } from './routes/system.ts';

export interface AppDeps {
  config: Config;
  db: Database;
  verify: TokenVerifier;
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,100}$/;

export function allRoutes(db: Database): AnyRoute[] {
  return [healthRoute(db), meRoute(db), ...companyRoutes(db), ...auditRoutes(db)] as AnyRoute[];
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.config.NODE_ENV === 'test' ? false : { level: 'info', redact: ['req.headers.authorization'] },
    trustProxy: true,
    genReqId: req => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    }
  });

  await app.register(helmet);
  await app.register(cors, {
    origin: deps.config.CORS_ORIGINS.length ? deps.config.CORS_ORIGINS : false,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Company-Id', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Idempotency-Replayed']
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Request-Id', req.id);
  });

  const problem = (status: number, code: string, title: string, requestId: string, detail?: string, extra?: Record<string, unknown>) => ({
    type: `urn:artify:error:${code}`,
    title,
    status,
    ...(detail && detail !== title ? { detail } : {}),
    code,
    requestId,
    ...extra
  });

  app.setErrorHandler((error, req, reply) => {
    reply.type('application/problem+json');
    if (error instanceof AppError) {
      return reply.code(error.status).send(problem(error.status, error.code, error.title, req.id, error.message, error.extra));
    }
    if (error instanceof ZodError) {
      return reply.code(400).send(problem(400, 'invalid_request', 'The request could not be read', req.id));
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send(problem(status, 'invalid_request', 'The request could not be read', req.id));
    }
    req.log.error({ err: error }, 'Unhandled error');
    return reply.code(500).send(problem(500, 'internal_error', 'Something went wrong on our side', req.id));
  });
  app.setNotFoundHandler((req, reply) => {
    reply.type('application/problem+json').code(404).send(problem(404, 'not_found', 'No such endpoint', req.id));
  });

  const routes = allRoutes(deps.db);
  registerRoutes(app, deps, routes);

  const openapi = buildOpenApi(routes, { title: 'Artify Financial Ecosystem API', version: '0.1.0' });
  app.get('/openapi.json', async () => openapi);
  return app;
}

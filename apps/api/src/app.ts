import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import type { TokenVerifier } from './auth.ts';
import type { Config } from './config.ts';
import type { Database } from './db/connect.ts';
import { AppError } from './errors.ts';
import { createWindowLimiter, rateLimited } from './rateLimit.ts';
import { buildOpenApi } from './openapi.ts';
import { registerRoutes, type AnyRoute } from './route.ts';
import { auditRoutes } from './routes/audit.ts';
import { companyRoutes } from './routes/companies.ts';
import { meRoute } from './routes/me.ts';
import { approvalRoutes } from './routes/approvals.ts';
import { financeRoutes } from './routes/finance.ts';
import { financeSetupRoutes } from './routes/financeSetup.ts';
import { o2cRoutes } from './routes/o2c.ts';
import { crmRoutes } from './routes/crm.ts';
import { treasuryRoutes } from './routes/treasury.ts';
import { bankStatementRoutes } from './routes/bankStatements.ts';
import { paymentRunRoutes } from './routes/paymentRuns.ts';
import { bankTransferRoutes } from './routes/bankTransfers.ts';
import { pettyCashRoutes } from './routes/pettyCash.ts';
import { postDatedChequeRoutes } from './routes/postDatedCheques.ts';
import { branchRoutes } from './routes/branches.ts';
import { userRoutes } from './routes/users.ts';
import { facilityRoutes } from './routes/facilities.ts';
import { p2pRoutes } from './routes/p2p.ts';
import { healthRoute, readyRoute } from './routes/system.ts';

export interface AppDeps {
  config: Config;
  db: Database;
  verify: TokenVerifier;
}

/** Privacy-safe operational logging (T-11): credentials never reach the log; bodies are not logged at all (Fastify's default request log has none). */
export const LOGGER_OPTIONS = { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]', 'res.headers["set-cookie"]'] };

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,100}$/;

export function allRoutes(db: Database): AnyRoute[] {
  return [healthRoute(db), readyRoute(db), meRoute(db), ...companyRoutes(db), ...auditRoutes(db), ...approvalRoutes(db), ...financeRoutes(db), ...financeSetupRoutes(db), ...p2pRoutes(db), ...o2cRoutes(db), ...crmRoutes(db), ...treasuryRoutes(db), ...bankStatementRoutes(db), ...paymentRunRoutes(db), ...bankTransferRoutes(db), ...pettyCashRoutes(db), ...postDatedChequeRoutes(db), ...facilityRoutes(db), ...userRoutes(db), ...branchRoutes(db)] as AnyRoute[];
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.config.NODE_ENV === 'test' ? false : LOGGER_OPTIONS,
    // A hop count becomes "trust the nearest N proxies"; false (the default) ignores X-Forwarded-For entirely.
    trustProxy: typeof deps.config.TRUST_PROXY === 'number' ? (_address: string, hop: number) => hop < (deps.config.TRUST_PROXY as number) : deps.config.TRUST_PROXY,
    genReqId: req => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    }
  });

  await app.register(helmet);
  // Per client IP (the address Fastify derives under TRUST_PROXY, so a spoofed X-Forwarded-For is ignored unless a trusted proxy sent it).
  await app.register(rateLimit, {
    max: deps.config.RATE_LIMIT_MAX,
    timeWindow: deps.config.RATE_LIMIT_WINDOW_SECONDS * 1000,
    errorResponseBuilder: (_req, context) => rateLimited(Math.max(1, Math.ceil(context.ttl / 1000))),
    addHeadersOnExceeding: { 'x-ratelimit-limit': false, 'x-ratelimit-remaining': false, 'x-ratelimit-reset': false },
    addHeaders: { 'x-ratelimit-limit': false, 'x-ratelimit-remaining': false, 'x-ratelimit-reset': false, 'retry-after': true }
  });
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
      if (error.status >= 500) req.log.error({ code: error.code }, 'Service error'); // visible to log-based alerts
      if (error.status === 429 && typeof error.extra?.retryAfter === 'number') reply.header('Retry-After', String(error.extra.retryAfter));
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

  const userLimiter = createWindowLimiter(deps.config.USER_RATE_LIMIT_MAX, deps.config.RATE_LIMIT_WINDOW_SECONDS * 1000);
  const routes = allRoutes(deps.db);
  registerRoutes(app, { ...deps, userLimiter }, routes);

  const openapi = buildOpenApi(routes, { title: 'Artify Financial Ecosystem API', version: '0.1.0' });
  app.get('/openapi.json', async () => openapi);
  return app;
}

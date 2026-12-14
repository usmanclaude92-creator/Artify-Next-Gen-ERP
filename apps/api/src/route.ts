import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z, type ZodType } from 'zod';
import { AppError } from './errors.ts';
import { runIdempotent } from './idempotency.ts';
import type { Database } from './db/connect.ts';
import { withRls } from './db/rls.ts';
import { authenticate, rlsScopeOf, type Session, type SessionDeps } from './session.ts';

export type AuthMode = 'public' | 'user';

export interface RouteContext<A extends AuthMode, P, Q, B> {
  req: FastifyRequest;
  session: A extends 'user' ? Session : undefined;
  /** The database handle for this request. For signed-in routes it is a transaction restricted by row-level security to the session's tenant and companies. */
  db: Database;
  params: P;
  query: Q;
  body: B;
}

export interface RouteDefinition<A extends AuthMode = AuthMode, P = unknown, Q = unknown, B = unknown, R = unknown> {
  method: 'get' | 'post' | 'patch' | 'delete';
  /** Fastify path syntax, for example /v1/companies/:id */
  url: string;
  tag: string;
  summary: string;
  auth: A;
  /** Requires an Idempotency-Key header and makes retries safe (see idempotency.ts). */
  idempotent?: boolean;
  /** Set to false for a route the per-IP limit must not apply to (the liveness probe). */
  rateLimit?: false;
  params?: ZodType<P>;
  query?: ZodType<Q>;
  body?: ZodType<B>;
  success: { status: number; schema: ZodType<R> };
  handler: (ctx: RouteContext<A, P, Q, B>) => Promise<R>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRoute = RouteDefinition<AuthMode, any, any, any, any>;

/** Declares a route. The same definition drives validation, the handler and the generated OpenAPI document. */
export function defineRoute<A extends AuthMode, P = undefined, Q = undefined, B = undefined, R = unknown>(def: RouteDefinition<A, P, Q, B, R>) {
  return def;
}

function parse<T>(schema: ZodType<T> | undefined, data: unknown, where: string): T {
  if (!schema) return undefined as T;
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  throw new AppError(422, 'validation_failed', 'The request is not valid', undefined, {
    errors: result.error.issues.map(issue => ({ in: where, path: issue.path.join('.'), message: issue.message }))
  });
}

export function registerRoutes(app: FastifyInstance, deps: SessionDeps, routes: AnyRoute[]) {
  for (const def of routes) {
    app.route({
      method: def.method.toUpperCase() as 'GET',
      url: def.url,
      config: def.rateLimit === false ? { rateLimit: false } : {},
      handler: async (req, reply) => {
        const session = def.auth === 'user' ? await authenticate(req, deps) : undefined;
        const params = parse(def.params, req.params, 'path');
        const query = parse(def.query, req.query, 'query');
        const body = parse(def.body, req.body, 'body');
        const run = async () =>
          def.success.schema.parse(
            session
              ? await withRls(deps.db, rlsScopeOf(session), db => def.handler({ req, session: session as never, db, params, query, body }))
              : await def.handler({ req, session: undefined as never, db: deps.db, params, query, body })
          );

        if (def.idempotent && session) {
          const result = await runIdempotent(
            deps.db,
            {
              tenantId: session.tenantId,
              key: req.headers['idempotency-key'] as string | undefined,
              scope: session.user.id,
              method: def.method,
              url: req.url,
              body,
              successStatus: def.success.status
            },
            run
          );
          if (result.replayed) reply.header('Idempotency-Replayed', 'true');
          return reply.code(result.status).send(result.body);
        }
        return reply.code(def.success.status).send(await run());
      }
    });
  }
}

export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: z.string(),
  requestId: z.string(),
  errors: z.array(z.object({ in: z.string(), path: z.string(), message: z.string() })).optional()
});

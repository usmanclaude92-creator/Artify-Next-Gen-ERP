import { z } from 'zod';
import { problemSchema, type AnyRoute } from './route.ts';

type JsonSchema = Record<string, unknown>;

const toSchema = (schema: z.ZodType): JsonSchema => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }) as JsonSchema;
  return rest;
};

function parametersOf(schema: z.ZodType | undefined, where: 'path' | 'query'): unknown[] {
  if (!schema) return [];
  const json = toSchema(schema) as { properties?: Record<string, JsonSchema>; required?: string[] };
  return Object.entries(json.properties ?? {}).map(([name, s]) => ({ name, in: where, required: where === 'path' || (json.required ?? []).includes(name), schema: s }));
}

/** Builds an OpenAPI 3.1 document from the route definitions, so the docs can never drift from the code. */
export function buildOpenApi(routes: AnyRoute[], info: { title: string; version: string }) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const path = route.url.replace(/:(\w+)/g, '{$1}');
    const parameters = [...parametersOf(route.params, 'path'), ...parametersOf(route.query, 'query')];
    if (route.auth === 'user') {
      parameters.push({ name: 'X-Company-Id', in: 'header', required: false, description: 'Company the request acts in; must be one the user belongs to.', schema: { type: 'string', format: 'uuid' } });
    }
    if (route.idempotent) {
      parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, description: 'Unique key per logical request; retries with the same key and body return the stored response.', schema: { type: 'string', maxLength: 200 } });
    }
    const problem = { description: 'Error', content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } } };
    (paths[path] ??= {})[route.method] = {
      tags: [route.tag],
      summary: route.summary,
      security: route.auth === 'user' ? [{ bearerAuth: [] }] : [],
      parameters,
      ...(route.body ? { requestBody: { required: true, content: { 'application/json': { schema: toSchema(route.body) } } } } : {}),
      responses: {
        [String(route.success.status)]: { description: 'Success', content: { 'application/json': { schema: toSchema(route.success.schema) } } },
        '400': problem,
        ...(route.auth === 'user' ? { '401': problem, '403': problem } : {}),
        ...(route.body || route.query || route.params ? { '422': problem } : {})
      }
    };
  }
  return {
    openapi: '3.1.0',
    info,
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: { Problem: toSchema(problemSchema) }
    }
  };
}

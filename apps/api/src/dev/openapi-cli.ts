// Prints the OpenAPI document built from the route definitions (no database needed): npm run openapi -w @artify/api > openapi.json
import type { Database } from '../db/connect.ts';
import { allRoutes } from '../app.ts';
import { buildOpenApi } from '../openapi.ts';

const doc = buildOpenApi(allRoutes(null as unknown as Database), { title: 'Artify Financial Ecosystem API', version: '0.1.0' });
process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);

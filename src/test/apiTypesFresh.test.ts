import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('apiTypes.ts', () => {
  it('matches the API routes (run `npm run api:types` after changing a route)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'afe-types-'));
    const spec = join(dir, 'openapi.json');
    const out = join(dir, 'apiTypes.ts');
    execSync(`npm run -s openapi -w @artify/api > ${spec} && npx openapi-typescript ${spec} -o ${out}`, { stdio: 'pipe' });
    expect(readFileSync(out, 'utf8')).toBe(readFileSync('src/services/apiTypes.ts', 'utf8'));
  }, 60_000);
});

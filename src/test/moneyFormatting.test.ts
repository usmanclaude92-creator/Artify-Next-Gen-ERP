import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Guard for plan A6: amounts held in OMR fields must go through src/utils/money.ts
// (3 decimals) rather than raw toFixed/toLocaleString, which show 2 decimals or none.
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' ? [] : walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });

const RAW_OMR = /\b\w*OMR\)?\s*\.(toFixed|toLocaleString)\(/;

describe('money formatting', () => {
  it('no OMR amount is formatted with raw toFixed or toLocaleString', () => {
    const offenders: string[] = [];
    for (const file of walk('src')) {
      if (file.endsWith('utils/money.ts')) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (RAW_OMR.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});

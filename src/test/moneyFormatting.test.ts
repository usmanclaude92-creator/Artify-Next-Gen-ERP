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
// `{x.currency} {value.toLocaleString()}` and `{value.toLocaleString()} {x.currency}` in JSX: the number gets
// no fixed decimals. Use formatMoney / formatAmount with the currency instead. (Compact forms such as
// `(v / 1e6).toFixed(1)M` are intentional and not flagged.)
const RAW_WITH_CURRENCY = /\{[\w.]*[cC]urrency\}\s*\{[^{}]*\.toLocaleString\(\)|\.toLocaleString\(\)\}\s*\{[\w.]*[cC]urrency\}/;

describe('money formatting', () => {
  it('no money amount is formatted with raw toFixed or toLocaleString', () => {
    const offenders: string[] = [];
    for (const file of walk('src')) {
      if (file.endsWith('utils/money.ts')) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (RAW_OMR.test(line) || RAW_WITH_CURRENCY.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`);
        });
    }
    expect(offenders).toEqual([]);
  });
});

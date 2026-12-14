import { describe, expect, it } from 'vitest';
import { evaluateArithmetic } from '@/src/modules/business-intelligence/services/safeArithmetic';
import { executeReportQuery } from '@/src/modules/business-intelligence/services/reportExecutionEngine';
import { MOCK_REPORT_DEFINITIONS } from '@/src/modules/business-intelligence/data-sources/mockDataProviders';

// The previous evaluator was `new Function("'use strict'; return (expr);")`. The production CSP forbids
// 'unsafe-eval', so evaluateArithmetic replaces it. This reference runs the old way (tests are not under the CSP).
// The [ ... ][0] wrapper makes unbalanced parentheses a syntax error, so only whole expressions count.
const ERROR = Symbol('error');
function reference(expr: string): number | typeof ERROR {
  try {
    const v = new Function(`'use strict'; return [ ${expr} ][0];`)();
    return typeof v === 'number' ? v : ERROR;
  } catch {
    return ERROR;
  }
}
function candidate(expr: string): number | typeof ERROR {
  try {
    return evaluateArithmetic(expr);
  } catch {
    return ERROR;
  }
}

describe('evaluateArithmetic', () => {
  it.each([
    ['(50 / 200) * 100', 25],
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['10 - 4 - 3', 3],
    ['100 / 4 / 5', 5],
    ['5 - -3', 8],
    ['5 + +3', 8],
    ['- -3', 3],
    ['2 ** 3 ** 2', 512],
    ['(-2) ** 2', 4],
    ['2 ** -1', 0.5],
    ['.5 + 5.', 5.5],
    ['1/0', Infinity]
  ])('%s = %s', (expr, expected) => {
    expect(evaluateArithmetic(expr)).toBe(expected);
  });

  it.each([
    '',
    '   ',
    '5--3',
    '5++3',
    '-2 ** 2',
    '01',
    '00.5',
    '1.2.3',
    '1..2',
    '2 3',
    '(1',
    '1)',
    '1) + (2',
    '()',
    '*2',
    '2 *',
    '1 +',
    'abc',
    '1e3',
    '2 ** ',
    '2***3'
  ])('rejects %j', expr => {
    expect(() => evaluateArithmetic(expr)).toThrow();
  });

  it('matches the previous new Function evaluation on a corpus of generated expressions', () => {
    let seed = 20260101;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const pick = <T,>(items: T[]) => items[Math.floor(rand() * items.length)];
    const spaces = () => pick(['', '', ' ', '  ']);
    const numbers = ['0', '1', '2', '3', '7', '0.5', '.25', '10.', '100', '12.75', '0.1', '3.14159'];
    const ops = ['+', '-', '*', '/', '**'];

    const term = (depth: number): string => {
      const roll = rand();
      if (depth <= 0 || roll < 0.4) return pick(numbers);
      if (roll < 0.55) return `${pick(['-', '+'])}${spaces()}${term(depth - 1)}`;
      if (roll < 0.75) return `(${spaces()}${expr(depth - 1)}${spaces()})`;
      return pick(numbers);
    };
    const expr = (depth: number): string => {
      let out = term(depth);
      const n = Math.floor(rand() * 4);
      for (let i = 0; i < n; i++) out += `${spaces()}${pick(ops)}${spaces()}${term(depth)}`;
      return out;
    };
    const noise = () => {
      const alphabet = '0123456789.+-*/() ';
      let out = '';
      const len = 1 + Math.floor(rand() * 12);
      for (let i = 0; i < len; i++) out += alphabet[Math.floor(rand() * alphabet.length)];
      return out;
    };

    let bothValid = 0;
    let bothInvalid = 0;
    for (let i = 0; i < 6000; i++) {
      const source = i % 3 === 0 ? noise() : expr(3);
      const a = reference(source);
      const b = candidate(source);
      if (a === ERROR || b === ERROR) {
        expect({ source, result: b === ERROR ? 'error' : b }).toEqual({ source, result: a === ERROR ? 'error' : a });
        bothInvalid++;
      } else {
        expect({ source, result: Object.is(b, a) ? a : b }).toEqual({ source, result: a });
        bothValid++;
      }
    }
    // Guard against a vacuous comparison: the corpus must exercise both outcomes.
    expect(bothValid).toBeGreaterThan(1500);
    expect(bothInvalid).toBeGreaterThan(300);
  });
});

describe('BI calculated fields', () => {
  it('computes the seeded margin percentage without eval', () => {
    const report = MOCK_REPORT_DEFINITIONS.find(r => r.calculatedFields?.some(c => c.name === 'MarginPercentage'));
    expect(report).toBeDefined();
    const result = executeReportQuery({ ...report!, groupByFields: [], filters: [] });
    expect(result.rows.length).toBeGreaterThan(0);
    for (const row of result.rows) {
      const margin = Number(row.sl_margin_amt);
      const revenue = Number(row.sl_revenue);
      const expected = revenue === 0 ? 0 : Number(((margin / revenue) * 100).toFixed(2));
      expect(row.MarginPercentage).toBe(Number.isFinite(expected) ? expected : 0);
    }
  });
});

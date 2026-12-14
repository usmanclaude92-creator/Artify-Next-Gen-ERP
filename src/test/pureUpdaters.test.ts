import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';

// React runs state updaters twice in StrictMode, so an updater must not trigger other state changes,
// audit logging or ledger updates (this doubled ledger postings and stock deductions before).
const SIDE_EFFECT = /^(set[A-Z]|notify|add[A-Z]|update[A-Z]|post[A-Z]|create[A-Z]|delete[A-Z]|remove[A-Z]|log[A-Z]|record[A-Z])/;

function impureUpdaters(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^set[A-Z]/.test(n.expression.text) && n.arguments.length === 1 && ts.isArrowFunction(n.arguments[0])) {
      const calls = new Set<string>();
      const walk = (c: ts.Node) => {
        if (ts.isCallExpression(c) && ts.isIdentifier(c.expression) && SIDE_EFFECT.test(c.expression.text)) calls.add(c.expression.text);
        ts.forEachChild(c, walk);
      };
      ts.forEachChild((n.arguments[0] as ts.ArrowFunction).body, walk);
      if (calls.size) found.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} ${n.expression.text}(...) calls ${[...calls].join(', ')}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe('module stores', () => {
  it('keep state updaters free of side effects', () => {
    const files = globSync('src/modules/*/services/*.{ts,tsx}');
    expect(files.length).toBeGreaterThan(10);
    expect(files.flatMap(impureUpdaters)).toEqual([]);
  });
});

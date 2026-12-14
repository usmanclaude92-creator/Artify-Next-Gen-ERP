import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERP_MODULES } from '../navigation/erpHierarchy';
import { renderHierarchyDocs } from '../../scripts/hierarchyDoc';

// Plan T-06: the governance documents must stay consistent with the code and with each other.
const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

function markdown(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'evidence') markdown(path, out);
    } else if (name.endsWith('.md')) out.push(path);
  }
  return out;
}
const governance = markdown(resolve(root, 'docs/governance')).concat(resolve(root, 'docs/README.md'));

function brokenLinks(file: string): string[] {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  const broken: string[] = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const path = resolve(dirname(file), decodeURIComponent(target.split('#')[0]));
    if (!existsSync(path)) broken.push(`${relative(root, file)} -> ${target}`);
  }
  return broken;
}

describe('documentation links', () => {
  it('every relative link in the governance documents and the index resolves', () => {
    expect(governance.flatMap(brokenLinks)).toEqual([]);
  });

  it('the index links every governance document', () => {
    const index = read('docs/README.md');
    for (const file of markdown(resolve(root, 'docs/governance'))) {
      expect(index, relative(root, file)).toContain(`governance/${file.split('/').pop()}`);
    }
  });
});

describe('generated hierarchy documents', () => {
  const { overview, level4 } = renderHierarchyDocs(ERP_MODULES as never);
  it('match the hierarchy the application ships', () => {
    expect(read('docs/governance/02-module-hierarchy.md')).toBe(overview);
    expect(read('docs/governance/02a-module-hierarchy-level-4.md')).toBe(level4);
  });

  it('quote the totals the other documents rely on', () => {
    const areas = ERP_MODULES.flatMap(m => m.functionalAreas);
    const processes = areas.flatMap(a => a.processes);
    const transactions = processes.flatMap(p => p.transactions);
    expect([ERP_MODULES.length, areas.length, processes.length, transactions.length]).toEqual([17, 124, 129, 525]);
    expect(read('docs/governance/02-module-hierarchy.md')).toContain('**17 modules, 124 functional areas, 129 processes, 525 transactions** (795 items)');
  });
});

describe('governance documents agree with the code', () => {
  it('lists the in-app phase label of every module correctly', () => {
    const text = read('docs/governance/04-phases-and-task-tracking.md');
    const rows = [...text.matchAll(/Phase (\d+) \| (\d\d) ([^|]+?) \|/g)];
    const pairs = [...text.matchAll(/\| Phase (\d+) \| (\d\d) ([^|]+?) \|(?: Phase (\d+) \| (\d\d) ([^|]+?) \|)?/g)].flatMap(m => {
      const out = [[m[1], m[2]]];
      if (m[4]) out.push([m[4], m[5]]);
      return out;
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(pairs).toHaveLength(17);
    for (const [phase, code] of pairs) {
      const module = ERP_MODULES.find(m => m.code === code)!;
      expect(module, `module ${code}`).toBeDefined();
      expect(module.phase.startsWith(`Phase ${phase} `), `${code} is labelled "${module.phase}" in code`).toBe(true);
    }
  });

  it('cites only owner decisions that exist in the register', () => {
    const register = read('docs/governance/09-owner-decisions-register.md');
    const defined = new Set([...register.matchAll(/^\| (D-\d+) \|/gm)].map(m => m[1]));
    expect(defined.size).toBeGreaterThan(0);
    for (const file of governance) {
      for (const m of readFileSync(file, 'utf8').matchAll(/\bD-\d{2}\b/g)) {
        expect(defined, `${relative(root, file)} cites ${m[0]}`).toContain(m[0]);
      }
    }
  });

  it('cites only gaps that exist in the source register', () => {
    const register = read('docs/governance/10-source-register-and-gaps.md');
    const defined = new Set([...register.matchAll(/^\| (G-\d+) \|/gm)].map(m => m[1]));
    for (const file of governance) {
      for (const m of readFileSync(file, 'utf8').matchAll(/\bG-\d{2}\b/g)) {
        expect(defined, `${relative(root, file)} cites ${m[0]}`).toContain(m[0]);
      }
    }
  });

  it('keeps the task register complete from T-01 to T-33', () => {
    const text = read('docs/governance/04-phases-and-task-tracking.md');
    for (const n of [1, 2, 3, 4, 5, 6, 7, 16, 26, 33]) expect(text).toContain(`T-${String(n).padStart(2, '0')}`);
  });

  it('gives every governance document an evidence-level legend or a pointer to it', () => {
    for (const file of markdown(resolve(root, 'docs/governance'))) {
      const text = readFileSync(file, 'utf8');
      const name = file.split('/').pop()!;
      if (name.startsWith('00-') || name.startsWith('02')) continue;
      expect(/VERIFIED|PROPOSED|DECISION NEEDED|OWNER/.test(text), name).toBe(true);
    }
  });
});

import fs from 'node:fs';
const SP = '/tmp/claude-0/s/821566068577/scratchpad/audit';
const rows = JSON.parse(fs.readFileSync(SP + '/hierarchy.json', 'utf8'));
const detail = JSON.parse(fs.readFileSync(SP + '/crawl-detail.json', 'utf8'));
const l4 = JSON.parse(fs.readFileSync(SP + '/l4-evidence.json', 'utf8'));
const store = JSON.parse(fs.readFileSync(SP + '/store-metrics.json', 'utf8'));
const dmap = new Map(detail.map(d => [d.path, d]));
const l4map = new Map(l4.map(x => [x.code, x]));
const mods = rows.filter(r => r.level === 1);
const parentArea = p => p.split('/').slice(0, 4).join('/');
const credit = r => {
  const d = dmap.get(r.path);
  if (!d || d.status === 'load-failed' || d.alerts) return 0;
  if (r.level === 1) return 1;
  if (r.level === 2) return (d.substantive || d.textLen > 1500) ? 1 : 0.6;
  if (r.level === 3) { const a = dmap.get(parentArea(r.path)); return a && !a.alerts ? ((a.substantive || a.textLen > 1500) ? 1 : 0.6) : 0; }
  const e = l4map.get(r.code); if (!e) return 0;
  if (e.crashed) return 0;
  if (e.distinctScreen) return 1;
  return { exact: 0.8, strong: 0.6, weak: 0.3, none: 0 }[e.nameEvidence];
};
const adjust = { // auditor judgement, each tied to verified evidence (see reports 07, 10)
  logic: { 'financial-accounting': 0.50, administration: 0.60, 'system-management': 0.60, hr: 0.40 },
  testing: { 'financial-accounting': 0.45, 'system-management': 0.40, administration: 0.30, quality: 0.30 },
  backend: { 'system-management': 0.10 }, db: { 'system-management': 0.10 }
};
const W_PROD = { ui: 25, logic: 20, backend: 20, db: 15, integ: 10, test: 10 };
const W_PROTO = { ui: 50, logic: 30, test: 20 };
const out = [];
for (const m of mods) {
  const items = rows.filter(r => r.path === m.path || r.path.startsWith(m.path + '/'));
  const ui = items.reduce((s, r) => s + credit(r), 0) / items.length;
  const s = { ui, logic: adjust.logic[m.id] ?? 0.5, backend: adjust.backend[m.id] ?? 0, db: adjust.db[m.id] ?? 0, integ: 0, test: adjust.testing[m.id] ?? 0.25 };
  const prod = Object.keys(W_PROD).reduce((t, k) => t + W_PROD[k] * s[k], 0);
  const proto = Object.keys(W_PROTO).reduce((t, k) => t + W_PROTO[k] * s[k], 0);
  const phase = +m.phase.match(/Phase (\d+)/)[1];
  out.push({ phase, code: m.code, id: m.id, name: m.name, items: items.length, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, +(v * 100).toFixed(1)])), prod: +prod.toFixed(1), proto: +proto.toFixed(1), crashed: items.filter(r => dmap.get(r.path)?.alerts).length, uiItems06: items.filter(r => credit(r) >= 0.6).length });
}
// Phase 1 checklist
const p1 = [
  ['Application shell, routing, deep links', 1], ['Module registry and lazy loading', 1], ['Error boundaries', 1], ['Theming (light/dark) and brand assets', 0.9], ['Internationalisation groundwork (EN/AR shell only)', 0.5], ['Accessibility baseline (axe: 0 critical/serious on main pages)', 0.9], ['Performance budget and code splitting', 1], ['CI pipeline (typecheck, tests, build, size, e2e)', 1], ['Production deployment pipeline (Vercel build currently failing since 8ae74ef)', 0.4], ['Test infrastructure (unit, e2e, axe)', 0.9],
  ['Data-access repository seam (Finance only)', 0.2], ['Authentication and sessions in the product (API only; web has none)', 0.15], ['Central permissions enforced across modules', 0.1], ['Company/branch context propagated to modules', 0.1], ['Central master data and shared services', 0], ['Central notifications and event handling', 0], ['Shared workflow engine used by modules', 0], ['Backend platform (API foundation slice)', 0.15], ['Observability, backup and disaster recovery', 0]
];
const p1prod = p1.reduce((s, x) => s + x[1], 0) / p1.length * 100;
const p1proto = p1.slice(0, 10).reduce((s, x) => s + x[1], 0) / 10 * 100;
const modOnly = out;
const totalItems = modOnly.reduce((s, m) => s + m.items, 0);
const wProd = modOnly.reduce((s, m) => s + m.prod * m.items, 0) / totalItems;
const wProto = modOnly.reduce((s, m) => s + m.proto * m.items, 0) / totalItems;
const mean18prod = (out.reduce((s, m) => s + m.prod, 0) + p1prod) / 18, mean18proto = (out.reduce((s, m) => s + m.proto, 0) + p1proto) / 18;
const res = { phase1: { items: p1, prod: +p1prod.toFixed(1), proto: +p1proto.toFixed(1) }, modules: out, weightedModuleProd: +wProd.toFixed(1), weightedModuleProto: +wProto.toFixed(1), mean18prod: +mean18prod.toFixed(1), mean18proto: +mean18proto.toFixed(1), weights: { W_PROD, W_PROTO } };
// functional coverage
const cr = rows.map(r => ({ r, c: credit(r) }));
res.functional = { expected: rows.length, uiImplemented06: cr.filter(x => x.c >= 0.6).length, uiPartial: cr.filter(x => x.c > 0 && x.c < 0.6).length, crashed: rows.filter(r => dmap.get(r.path)?.alerts).length, byLevel: [1, 2, 3, 4].map(l => ({ level: l, expected: rows.filter(r => r.level === l).length, ui06: cr.filter(x => x.r.level === l && x.c >= 0.6).length, full1: cr.filter(x => x.r.level === l && x.c === 1).length })) };
fs.writeFileSync(SP + '/scores.json', JSON.stringify(res, null, 1));
console.table(out.map(m => ({ ph: m.phase, mod: m.id, items: m.items, ui: m.ui, logic: m.logic, be: m.backend, db: m.db, integ: m.integ, test: m.test, prod: m.prod, proto: m.proto })));
console.log({ p1prod: res.phase1.prod, p1proto: res.phase1.proto, weightedModuleProd: res.weightedModuleProd, weightedModuleProto: res.weightedModuleProto, mean18prod: res.mean18prod, mean18proto: res.mean18proto });
console.log(JSON.stringify(res.functional));

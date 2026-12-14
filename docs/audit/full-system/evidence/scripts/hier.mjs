import { buildSync } from '/home/user/Artify-Next-Gen-ERP/node_modules/esbuild/lib/main.js';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const SP = '/tmp/claude-0/s/821566068577/scratchpad/audit';
buildSync({ entryPoints: ['/home/user/Artify-Next-Gen-ERP/src/navigation/erpHierarchy.ts', '/home/user/Artify-Next-Gen-ERP/src/navigation/routeUrl.ts'], bundle: true, platform: 'node', format: 'cjs', outdir: SP + '/out', alias: { '@': '/home/user/Artify-Next-Gen-ERP' }, logLevel: 'error' });
const require = createRequire(import.meta.url);
const { ERP_MODULES } = require(SP + '/out/erpHierarchy.js');
const { routeToPath, pathToRoute } = require(SP + '/out/routeUrl.js');
const rows = []; const issues = [];
const seenIds = new Map(), seenCodes = new Map();
const note = (map, key, where) => { if (map.has(key)) issues.push(`duplicate ${where}: ${key} (also ${map.get(key)})`); else map.set(key, where); };
for (const m of ERP_MODULES) {
  rows.push({ level: 1, code: m.code, name: m.name, short: m.shortName, id: m.id, phase: m.phase ?? null, route: { view: 'module', moduleId: m.id } });
  for (const fa of m.functionalAreas) {
    rows.push({ level: 2, code: fa.code, name: fa.name, id: fa.id, parent: m.id, phase: fa.phase ?? null, route: { view: 'functional_area', moduleId: m.id, functionalAreaId: fa.id } });
    if (!String(fa.code).startsWith(m.code)) issues.push(`L2 code ${fa.code} not under module ${m.code}`);
    for (const p of fa.processes) {
      rows.push({ level: 3, code: p.code, name: p.name, id: p.id, parent: fa.id, mod: m.id, phase: p.phase ?? null, route: { view: 'process', moduleId: m.id, functionalAreaId: fa.id, processId: p.id } });
      if (!String(p.code).startsWith(fa.code)) issues.push(`L3 code ${p.code} not under area ${fa.code}`);
      for (const t of p.transactions) {
        rows.push({ level: 4, code: t.code, name: t.name, id: t.id, parent: p.id, mod: m.id, phase: t.phase ?? null, actionType: t.actionType ?? null, route: { view: 'transaction', moduleId: m.id, functionalAreaId: fa.id, processId: p.id, transactionId: t.id } });
        if (!String(t.code).startsWith(p.code)) issues.push(`L4 code ${t.code} not under process ${p.code}`);
      }
    }
  }
}
for (const r of rows) { note(seenCodes, `${r.level}:${r.code}`, r.name); }
// duplicate ids within a level
const idKey = new Map(); for (const r of rows) { const k = `${r.level}:${r.mod ?? ''}:${r.id}`; if (idKey.has(k)) issues.push(`duplicate id at L${r.level}: ${r.id}`); else idKey.set(k, 1); }
// route round trip
let routeBad = 0;
for (const r of rows) {
  const path = routeToPath(r.route); const back = pathToRoute(path);
  r.path = path;
  const same = back.view === r.route.view && back.moduleId === r.route.moduleId && back.functionalAreaId === r.route.functionalAreaId && back.processId === r.route.processId && back.transactionId === r.route.transactionId;
  if (!same) { routeBad++; if (routeBad <= 10) issues.push(`route does not round-trip: ${path} -> ${back.view}`); }
  r.routeOk = same;
}
fs.writeFileSync(SP + '/hierarchy.json', JSON.stringify(rows));
const count = l => rows.filter(r => r.level === l).length;
const perModule = ERP_MODULES.map(m => ({ code: m.code, id: m.id, name: m.name, phase: m.phase, L2: m.functionalAreas.length, L3: m.functionalAreas.reduce((s, f) => s + f.processes.length, 0), L4: m.functionalAreas.reduce((s, f) => s + f.processes.reduce((q, p) => q + p.transactions.length, 0), 0) }));
console.log(JSON.stringify({ L1: count(1), L2: count(2), L3: count(3), L4: count(4), total: rows.length, routeBad, issues: issues.slice(0, 15), issueCount: issues.length }, null, 1));
console.table(perModule);
const act = {}; rows.filter(r => r.level === 4).forEach(r => act[r.actionType] = (act[r.actionType] || 0) + 1); console.log(act);

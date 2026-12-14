import fs from 'node:fs';
const SP = '/tmp/claude-0/s/821566068577/scratchpad/audit';
const rows = JSON.parse(fs.readFileSync(SP + '/hierarchy.json', 'utf8'));
const crawl = JSON.parse(fs.readFileSync(SP + '/crawl.json', 'utf8'));
const byPath = new Map(crawl.map(c => [c.path, c]));
const PLACEHOLDER = /placeholder|coming soon|not yet implemented|under construction|lorem ipsum|\bTODO\b|\bTBD\b|schema & relational api stubs/i;
const shingles = t => { const w = t.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean); const s = new Set(); for (let i = 0; i + 2 < w.length; i++) s.add(w[i] + ' ' + w[i + 1] + ' ' + w[i + 2]); return s; };
const jac = (a, b) => { if (!a.size && !b.size) return 1; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); };
const sh = new Map();
const getSh = p => { if (!sh.has(p)) sh.set(p, shingles(byPath.get(p)?.text || '')); return sh.get(p); };
const parentOf = p => { const parts = p.split('/'); return parts.length > 3 ? parts.slice(0, -1).join('/') : null; };
const out = { total: rows.length, ok: 0, failedLoad: 0, pageErrorRoutes: 0, errorBoundaryRoutes: 0, consoleErrorRoutes: 0, wrongPath: 0, placeholderMarker: 0, byLevel: {}, byModule: {} };
const detail = [];
for (const r of rows) {
  const c = byPath.get(r.path);
  const rec = { level: r.level, code: r.code, name: r.name, path: r.path, mod: r.mod || r.id };
  if (!c || !c.ok) { out.failedLoad++; rec.status = 'load-failed'; detail.push(rec); continue; }
  out.ok++;
  if (c.errs) out.pageErrorRoutes++; if (c.alerts) out.errorBoundaryRoutes++; if (c.cons) out.consoleErrorRoutes++;
  if (c.finalPath !== r.path) out.wrongPath++;
  const ph = PLACEHOLDER.test(c.text); if (ph) out.placeholderMarker++;
  const par = parentOf(r.path);
  let sim = null; if (r.level >= 3 && par && byPath.get(par)?.ok) sim = jac(getSh(r.path), getSh(par));
  // for L4 also compare with its L3 parent's parent (area); L3 pages compare to the area (parent)
  let simArea = null; if (r.level === 4) { const area = parentOf(parentOf(r.path)); if (byPath.get(area)?.ok) simArea = jac(getSh(r.path), getSh(area)); }
  const substantive = (c.tables + c.forms + c.charts) > 0 && c.text.length > 1200;
  Object.assign(rec, { status: ph ? 'placeholder-text' : 'ok', textLen: c.text.length, tables: c.tables, tableRows: c.rows, forms: c.forms, inputs: c.inputs, buttons: c.buttons, charts: c.charts, tabs: c.tabs, errs: c.errs, alerts: c.alerts, sim, simArea, substantive, h: c.h });
  detail.push(rec);
}
const levels = [1, 2, 3, 4];
for (const l of levels) {
  const d = detail.filter(x => x.level === l && x.status !== 'load-failed');
  const subs = d.filter(x => x.substantive).length;
  const same = d.filter(x => x.level >= 3 && x.sim !== null && x.sim >= 0.9).length;
  const sameArea = d.filter(x => x.level === 4 && x.simArea !== null && x.simArea >= 0.9).length;
  const variant = d.filter(x => x.level >= 3 && x.sim !== null && x.sim >= 0.5 && x.sim < 0.9).length;
  const distinct = d.filter(x => x.level >= 3 && x.sim !== null && x.sim < 0.5).length;
  out.byLevel[l] = { count: rows.filter(x => x.level === l).length, rendered: d.length, substantive: subs, sameAsParent90: same, variant50to90: variant, distinct: distinct, sameAsArea90: sameArea };
}
// L2 area uniqueness within module
const l2 = detail.filter(x => x.level === 2 && x.status !== 'load-failed');
const l2Shared = [];
for (const m of new Set(l2.map(x => x.mod))) {
  const list = l2.filter(x => x.mod === m); let dup = 0;
  for (let i = 0; i < list.length; i++) { let isDup = false; for (let j = 0; j < i; j++) if (jac(getSh(list[i].path), getSh(list[j].path)) >= 0.9) { isDup = true; break; } if (isDup) dup++; }
  l2Shared.push({ mod: m, areas: list.length, duplicateOfEarlierArea: dup });
}
out.l2Shared = l2Shared;
// per module aggregates
const mods = [...new Set(rows.filter(r => r.level === 1).map(r => r.id))];
for (const m of mods) {
  const d = detail.filter(x => x.mod === m || (x.level === 1 && x.path === '/m/' + m));
  const mm = rows.filter(r => (r.mod === m) || (r.level === 1 && r.id === m) || (r.level === 2 && r.parent === m));
  const dd = detail.filter(x => x.path === '/m/' + m || x.path.startsWith('/m/' + m + '/'));
  const A = l => dd.filter(x => x.level === l);
  out.byModule[m] = {
    L2: A(2).length, L2substantive: A(2).filter(x => x.substantive).length,
    L3: A(3).length, L3distinctFromArea: A(3).filter(x => x.sim !== null && x.sim < 0.9).length,
    L4: A(4).length, L4distinctFromParent: A(4).filter(x => x.sim !== null && x.sim < 0.9).length, L4sameAsParent: A(4).filter(x => x.sim !== null && x.sim >= 0.9).length,
    L4withForm: A(4).filter(x => x.forms > 0).length, L4withTable: A(4).filter(x => x.tables > 0).length,
    pageErrors: dd.filter(x => x.errs).length, loadFailed: dd.filter(x => x.status === 'load-failed').length, errorBoundary: dd.filter(x => x.alerts).length
  };
}
fs.writeFileSync(SP + '/crawl-detail.json', JSON.stringify(detail));
fs.writeFileSync(SP + '/crawl-summary.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, byModule: undefined, l2Shared: out.l2Shared.filter(x => x.duplicateOfEarlierArea) }, null, 1));
console.table(out.byModule);

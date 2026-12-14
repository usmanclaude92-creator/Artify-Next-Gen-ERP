import fs from 'node:fs'; import path from 'node:path';
const SP = '/tmp/claude-0/s/821566068577/scratchpad/audit';
const rows = JSON.parse(fs.readFileSync(SP + '/hierarchy.json', 'utf8'));
const detail = JSON.parse(fs.readFileSync(SP + '/crawl-detail.json', 'utf8'));
const dmap = new Map(detail.map(d => [d.path, d]));
const modDir = { 'system-management': 'system-management', 'business-intelligence': 'business-intelligence', administration: 'administration', 'banking-treasury': 'banking-treasury', procurement: 'procurement', 'sales-crm': 'sales-crm', inventory: 'inventory', manufacturing: 'manufacturing', hr: 'hr', projects: 'projects', budgeting: 'budgeting', scm: 'scm', assets: 'assets', quality: 'quality', construction: 'construction', 'financial-accounting': 'finance', 'compliance-risk-audit': 'compliance' };
const readAll = d => { let s = ''; const walk = p => { for (const f of fs.readdirSync(p)) { const q = path.join(p, f); if (fs.statSync(q).isDirectory()) { if (f === 'data' || f === 'types') continue; walk(q); } else if (/\.(tsx|ts)$/.test(f) && !/Store\.tsx$/.test(f)) s += fs.readFileSync(q, 'utf8').toLowerCase() + '\n'; } }; walk(d); return s; };
const src = {}; for (const [id, dir] of Object.entries(modDir)) src[id] = readAll(`/home/user/Artify-Next-Gen-ERP/src/modules/${dir}`);
const STOP = new Set(['and', 'the', 'for', 'with', 'of', 'to', 'in', 'on', 'a', 'an', 'by', 'vs', 'per', 'or']);
const tok = n => n.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
const stem = w => w.replace(/(ing|ion|ions|ies|es|s|ment|ments)$/, '');
const res = { byModule: {}, total: { exact: 0, strong: 0, weak: 0, none: 0 } };
const l4detail = [];
for (const r of rows.filter(x => x.level === 4)) {
  const s = src[r.mod]; const phrase = r.name.toLowerCase();
  const exact = s.includes(phrase);
  const toks = tok(r.name); const found = toks.filter(t => s.includes(t) || s.includes(stem(t))).length;
  const ratio = toks.length ? found / toks.length : 1;
  const cls = exact ? 'exact' : ratio >= 0.8 ? 'strong' : ratio >= 0.5 ? 'weak' : 'none';
  const d = dmap.get(r.path);
  const distinct = d && d.sim !== null && d.sim < 0.5;
  l4detail.push({ code: r.code, name: r.name, mod: r.mod, actionType: r.actionType, nameEvidence: cls, distinctScreen: !!distinct, crashed: !!(d && d.alerts) });
  res.total[cls]++; const m = (res.byModule[r.mod] ??= { exact: 0, strong: 0, weak: 0, none: 0, distinctScreen: 0, n: 0 }); m[cls]++; m.n++; if (distinct) m.distinctScreen++;
}
fs.writeFileSync(SP + '/l4-evidence.json', JSON.stringify(l4detail));
console.log(res.total); console.table(res.byModule);
// by action type
const byType = {}; for (const x of l4detail) { const k = x.actionType; (byType[k] ??= { n: 0, exactOrStrong: 0, distinct: 0 }); byType[k].n++; if (x.nameEvidence === 'exact' || x.nameEvidence === 'strong') byType[k].exactOrStrong++; if (x.distinctScreen) byType[k].distinct++; }
console.table(byType);

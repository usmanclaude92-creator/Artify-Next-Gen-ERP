const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const SP = '/tmp/claude-0/s/821566068577/scratchpad/audit';
const rows = JSON.parse(fs.readFileSync(SP + '/hierarchy.json', 'utf8')).filter(r => r.level <= 2);
const CONC = 3;
const BASE = process.env.BASE || 'http://localhost:4173';
const results = new Array(rows.length);
let next = 0;
const PLACEHOLDER = /placeholder|coming soon|not yet implemented|under construction|lorem ipsum|\bTODO\b|\bTBD\b|schema & relational api stubs/i;
async function worker(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { localStorage.setItem('artify_erp_theme', 'light'); localStorage.setItem('artify_erp_locale', 'en'); });
  const page = await ctx.newPage();
  let errs = []; let cons = 0;
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  page.on('console', m => { if (m.type() === 'error') cons++; });
  while (true) {
    const i = next++; if (i >= rows.length) break;
    const r = rows[i]; errs = []; cons = 0;
    const out = { i, level: r.level, code: r.code, path: r.path, ok: false };
    try {
      await page.goto(BASE + r.path, { waitUntil: 'load', timeout: 30000 });
      await page.waitForFunction(() => document.querySelector('main') && !/Loading module/.test(document.querySelector('main').innerText), null, { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(250);
      const d = await page.evaluate(() => {
        const main = document.querySelector('main');
        const text = (main?.innerText || '').replace(/\s+/g, ' ').trim();
        const q = s => main ? main.querySelectorAll(s).length : 0;
        return { finalPath: location.pathname, text, h: (main?.querySelector('h1,h2')?.textContent || '').trim().slice(0, 90), tables: q('table'), rows: q('tbody tr'), forms: q('form'), inputs: q('input,select,textarea'), buttons: q('button'), charts: q('svg.recharts-surface'), alerts: q('[role=alert]'), tabs: q('[role=tab]') };
      });
      Object.assign(out, d, { ok: true, errs: errs.length, errSample: errs[0] || null, cons });
    } catch (e) { out.error = String(e.message).slice(0, 160); }
    results[i] = out;
    if (i % 100 === 0) process.stderr.write(`...${i}\n`);
  }
  await ctx.close();
}
(async () => {
  const browser = await chromium.launch();
  await Promise.all(Array.from({ length: CONC }, () => worker(browser)));
  await browser.close();
  fs.writeFileSync(SP + '/crawl-prod.json', JSON.stringify(results));
  console.log('crawled', results.filter(Boolean).length);
})();

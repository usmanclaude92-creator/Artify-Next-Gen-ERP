const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const fs = require('fs');
const SP = '/tmp/claude-0/s/821566068577/scratchpad/audit';
const rows = JSON.parse(fs.readFileSync(SP + '/hierarchy.json', 'utf8')).filter(r => r.level === 2);
const results = []; let next = 0;
async function worker(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { localStorage.setItem('artify_erp_theme', 'light'); });
  const page = await ctx.newPage();
  let errs = []; page.on('pageerror', e => errs.push(e.message.slice(0, 140)));
  while (true) {
    const i = next++; if (i >= rows.length) break;
    const r = rows[i]; const rec = { code: r.code, name: r.name, path: r.path, groups: 0, clicked: 0, failures: [] };
    try {
      await page.goto('http://localhost:4173' + r.path, { waitUntil: 'load', timeout: 30000 });
      await page.waitForTimeout(700);
      // find tab bars: parents with >=3 button children (excluding the module-level NN.NN nav)
      const sel = await page.evaluate(() => {
        const main = document.querySelector('main'); if (!main) return [];
        const out = [];
        main.querySelectorAll('*').forEach((el, idx) => {
          const btns = [...el.children].filter(c => c.tagName === 'BUTTON');
          if (btns.length >= 3 && btns.every(b => b.getAttribute('type') !== 'submit' && b.innerText.trim().length > 1)) {
            const texts = btns.map(b => b.innerText.trim().replace(/\s+/g, ' '));
            if (texts.filter(t => /^\d\d\.\d\d/.test(t)).length >= 2) return; // module-level area nav
            out.push(texts);
          }
        });
        return out;
      });
      rec.groups = sel.length;
      for (const texts of sel) {
        for (const t of texts) {
          const loc = page.locator('main button', { hasText: t.slice(0, 60) }).first();
          if (!(await loc.count())) continue;
          errs = [];
          try { await loc.click({ timeout: 3000 }); } catch { continue; }
          await page.waitForTimeout(250);
          rec.clicked++;
          const alert = await page.locator('main [role=alert]').count();
          if (alert || errs.length) {
            rec.failures.push({ tab: t.slice(0, 80), alert, err: (errs[0] || (alert ? await page.locator('[role=alert]').first().innerText().then(x => x.replace(/\s+/g, ' ').slice(60, 200)).catch(() => '') : '')) });
            await page.goto('http://localhost:4173' + r.path, { waitUntil: 'load' }); await page.waitForTimeout(500);
          }
        }
      }
    } catch (e) { rec.error = String(e.message).slice(0, 120); }
    results[i] = rec;
  }
  await ctx.close();
}
(async () => {
  const b = await chromium.launch();
  await Promise.all(Array.from({ length: 4 }, () => worker(b)));
  await b.close();
  fs.writeFileSync(SP + '/tabsweep.json', JSON.stringify(results));
  const f = results.filter(x => x.failures.length);
  console.log('areas', results.length, 'tabGroups', results.reduce((s, x) => s + x.groups, 0), 'tabsClicked', results.reduce((s, x) => s + x.clicked, 0), 'areasWithCrashes', f.length);
  for (const x of f) for (const y of x.failures) console.log(' CRASH', x.code, x.name, '| tab:', y.tab, '|', y.err);
})();

const { chromium } = require('/opt/node22/lib/node_modules/playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message.slice(0, 100)));
  await p.goto('http://localhost:4173/m/hr/employee-lifecycle'); await p.waitForTimeout(1500);
  const labels = await p.$$eval('main button', bs => bs.map(x => x.innerText.trim()).filter(t => /transfer|promotion|disciplin|separation|end of service|eosb|exit/i.test(t)).slice(0, 10));
  console.log('tab-like buttons:', labels);
  for (const name of [/Disciplinary/i, /Separation|Exit/i]) {
    const btn = p.locator('main button', { hasText: name }).first();
    if (await btn.count()) { await btn.click(); await p.waitForTimeout(500); const alert = await p.locator('main [role=alert]').count(); const txt = alert ? (await p.locator('[role=alert]').innerText()).replace(/\s+/g, ' ').slice(0, 120) : ''; console.log(String(name), '-> error panel:', alert, txt); if (alert) { await p.goto('http://localhost:4173/m/hr/employee-lifecycle'); await p.waitForTimeout(800); } }
    else console.log(String(name), '-> no such button');
  }
  await b.close();
})();

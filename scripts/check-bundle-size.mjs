// Performance budget for the production build (plan A9). Run after `npm run build`.
// Fails when the JavaScript a first visit downloads, or any single chunk, grows past its budget.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET = {
  initialGzipKB: 200, // entry script + its modulepreloads, gzipped
  appChunkGzipKB: 80, // any single app chunk (module runner, view), gzipped
  vendorChunkGzipKB: 130, // react-vendor and charts (see manualChunks in vite.config.ts), gzipped
  chunkRawKB: 500 // any single chunk before compression (Vite's own warning threshold)
};
const isVendor = file => /assets\/(react-vendor|charts)-/.test(file);

const dist = 'dist';
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = [...html.matchAll(/<(?:script[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="\/([^"]+\.js)"/g)].map(m => m[1]);
const gz = file => gzipSync(readFileSync(join(dist, file))).length / 1024;

const assets = readdirSync(join(dist, 'assets')).filter(f => f.endsWith('.js')).map(f => `assets/${f}`);
const rows = assets
  .map(f => ({ file: f, rawKB: statSync(join(dist, f)).size / 1024, gzipKB: gz(f) }))
  .sort((a, b) => b.gzipKB - a.gzipKB);

const initialGzip = initial.reduce((sum, f) => sum + gz(f), 0);
const failures = [];
if (initialGzip > BUDGET.initialGzipKB) failures.push(`initial JS ${initialGzip.toFixed(1)} KB gzip > ${BUDGET.initialGzipKB} KB`);
for (const r of rows) {
  const limit = isVendor(r.file) ? BUDGET.vendorChunkGzipKB : BUDGET.appChunkGzipKB;
  // Initial files are covered by the initial budget above.
  if (!initial.includes(r.file) && r.gzipKB > limit) failures.push(`${r.file} ${r.gzipKB.toFixed(1)} KB gzip > ${limit} KB`);
  if (r.rawKB > BUDGET.chunkRawKB) failures.push(`${r.file} ${r.rawKB.toFixed(1)} KB raw > ${BUDGET.chunkRawKB} KB`);
}

console.log(`Initial JS (${initial.length} files): ${initialGzip.toFixed(1)} KB gzip (budget ${BUDGET.initialGzipKB} KB)`);
console.log('Largest chunks (gzip):');
for (const r of rows.slice(0, 8)) console.log(`  ${r.gzipKB.toFixed(1).padStart(6)} KB  ${r.file}${initial.includes(r.file) ? '  [initial]' : ''}`);
if (failures.length) {
  console.error('\nPerformance budget exceeded:\n  ' + failures.join('\n  '));
  process.exit(1);
}
console.log('Performance budget: OK');

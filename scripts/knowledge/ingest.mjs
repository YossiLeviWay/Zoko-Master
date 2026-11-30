// Fills Zoki's library of regulations from public sources.
//   node scripts/knowledge/ingest.mjs --dry            read and report only
//   node scripts/knowledge/ingest.mjs                  upload what changed since the last run
//   node scripts/knowledge/ingest.mjs --only pedagogia one source
// Upload needs LIBRARY_URL (the Worker address) and LIBRARY_TOKEN. Nothing personal is read or sent.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const root = new URL('./', import.meta.url);
const manifestPath = new URL('manifest.json', root);
const outDir = new URL('../../.knowledge-cache/', root);
const SOURCES = ['pedagogia', 'drive', 'mankal'];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function get(url, { binary = false, tries = 3 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (school knowledge reader)', 'accept-language': 'he' }, redirect: 'follow' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await sleep(120);
      return binary ? Buffer.from(await response.arrayBuffer()) : await response.text();
    } catch (error) {
      if (attempt >= tries) throw error;
      await sleep(800 * attempt);
    }
  }
}

const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
const report = [];
const all = [];
for (const name of SOURCES.filter(item => !only || only.includes(item))) {
  const path = new URL(`sources/${name}.mjs`, root);
  if (!existsSync(path)) continue;
  const source = await import(path);
  const result = await source.collect({ get, log: line => console.log(line) });
  report.push({ source: name, documents: result.documents, passages: result.passages.length, failed: result.failed });
  all.push(...result.passages.map(item => ({ ...item, source: name })));
}

mkdirSync(outDir, { recursive: true });
writeFileSync(new URL('passages.jsonl', outDir), all.map(item => JSON.stringify(item)).join('\n'));
writeFileSync(new URL('report.json', outDir), JSON.stringify(report, null, 2));
const chars = all.reduce((sum, item) => sum + item.text.length, 0);
console.log(`סה״כ ${all.length} קטעים, ${chars.toLocaleString()} תווים. דוח: .knowledge-cache/report.json`);
if (dry) process.exit(0);

const base = process.env.LIBRARY_URL;
const token = process.env.LIBRARY_TOKEN;
if (!base || !token) { console.error('חסרים LIBRARY_URL / LIBRARY_TOKEN'); process.exit(2); }
async function post(path, body) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-library-token': token }, body: JSON.stringify(body) });
    if (response.ok) return response.json();
    if (attempt >= 4 || response.status < 500) throw new Error(`${path} ${response.status} ${(await response.text()).slice(0, 200)}`);
    await sleep(1500 * attempt);
  }
}

const seenSources = new Set(report.map(item => item.source));
const changed = all.filter(item => manifest[item.id] !== item.hash);
// A passage that is gone from a source that was read this run is removed; other sources are left alone.
const current = new Set(all.map(item => item.id));
const gone = Object.keys(manifest).filter(id => seenSources.has(id.split(':')[0]) && !current.has(id));
for (let index = 0; index < changed.length; index += 20) {
  const batch = changed.slice(index, index + 20);
  await post('/v1/library/upsert', { items: batch.map(({ id, text, meta }) => ({ id, text, meta })) });
  for (const item of batch) manifest[item.id] = item.hash;
  writeFileSync(manifestPath, JSON.stringify(manifest));
  process.stdout.write(`\rהועלו ${Math.min(index + 20, changed.length)}/${changed.length}`);
}
for (let index = 0; index < gone.length; index += 400) {
  const ids = gone.slice(index, index + 400);
  await post('/v1/library/delete', { ids });
  for (const id of ids) delete manifest[id];
}
writeFileSync(manifestPath, JSON.stringify(manifest));
console.log(`\nעודכנו ${changed.length}, הוסרו ${gone.length}, ללא שינוי ${all.length - changed.length}.`);

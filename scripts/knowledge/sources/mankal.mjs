// The Ministry of Education's circulars: standing directives that are in force and apply to secondary schools.
// Each directive is one page (Horaa.aspx?siduri=N). Pages are kept on disk between runs so a re-run is quick.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { htmlToText, passagesFor } from '../lib.mjs';

export const name = 'mankal';
const BASE = 'https://apps.education.gov.il/mankal/Horaa.aspx?siduri=';
const cacheDir = new URL('../../../.knowledge-cache/mankal/', import.meta.url);
const MAX_ID = Number(process.env.MANKAL_MAX_ID || 700);
const DELAY_MS = Number(process.env.MANKAL_DELAY_MS || 2500);
const MAX_PASSAGES = Number(process.env.MANKAL_MAX_PASSAGES || 0);

// Who a directive applies to. Kindergarten-only and primary-only directives are left out.
const SECONDARY = /על[- ־]?יסודי|חטיב|תיכונ|כלל מערכת החינוך|כל מוסדות החינוך|כלל מוסדות החינוך|מוסדות החינוך|כל בתי הספר|כלל בתי הספר|בתי הספר מכל|כל שלבי החינוך|ז'?-י"?ב|י'?-י"?ב/u;
const YOUNGER_ONLY = /^.{0,40}(?:גני |גן |קדם[- ]יסודי|מעונות|בתי הספר היסודיים|בית הספר היסודי|החינוך היסודי)/u;
const NAMES_SECONDARY = /על[- ־]?יסודי|חטיב|תיכונ|כל שלבי|ובתי הספר(?! היסודיים)|כל בתי הספר/u;
export const appliesToSecondary = scope => SECONDARY.test(scope) && !(YOUNGER_ONLY.test(scope) && !NAMES_SECONDARY.test(scope));

const PRIORITY = [
  /טיול|חוץ[- ־]בית[- ]ספרי|משלחות/u,
  /חובת הדיווח|פגיעה|התעללות|מוגנות|אובדנ|אלימות|אקלים|משמעת|הרחק/u,
  /חירום|בטיחות|ביטחון|עזרה ראשונה|בריאות|תאונ/u,
  /ביקור סדיר|נשירה|נוכחות|העברת תלמיד|רישום|זכויות התלמיד|תשלומי הורים|הורים/u,
  /בגרות|בחינ|היבחנות|הערכה|תעוד|התאמות|לקויות|חינוך מיוחד|שילוב|הכלה/u,
  /ייעוץ|יועצ|כישורי חיים|סמים|מיניות|משבר/u,
  /מנהל|ניהול|עובדי הוראה|מורים|העסקה|סטודנט|מתנדב|אמצעי קצה|טלפונ|רשת|פרטיות|מצלמ/u,
];
const priorityOf = title => { const index = PRIORITY.findIndex(rule => rule.test(title)); return index < 0 ? PRIORITY.length : index; };

const between = (html, startMark, endMark) => {
  const start = html.indexOf(startMark);
  if (start < 0) return '';
  const end = endMark ? html.indexOf(endMark, start) : -1;
  return html.slice(start, end > start ? end : undefined);
};

export function parseDirective(html) {
  if (!html.includes('id="KoteretUc"')) return null;
  const head = htmlToText(`<div ${between(html, 'id="KoteretUc"', 'id="divicons"')}`);
  const lines = head.split('\n').map(line => line.trim()).filter(Boolean);
  const title = (lines[0] || '').replace(/^[^>]*>\s*/u, '').trim();
  const ref = (head.match(/הוראת (?:קבע|שעה) מס'? ?[\d.]+/u) || [''])[0];
  const date = (head.match(/(\d{1,2}) ב([א-ת]+) (\d{4})/u) || [''])[0];
  // A replaced version stays on the site with an end date ("תקף ההוראה עד לתאריך"): only the one without it is in force.
  const valid = /הוראה תקפה מתאריך/u.test(head) && !/תקף ההוראה עד לתאריך/u.test(head);
  const scope = htmlToText(`<div ${between(html, 'id="divTchula"', 'id="ctl00_Main_DivToc"')}`).replace(/^[^>]*>\s*/u, '').split('\n').slice(0, 4).join(' ').slice(0, 400);
  const summary = htmlToText(`<div ${between(html, 'id="divTamtsitHoraa"', 'id="ctl00_Main_HoraotMevutalot"')}`).replace(/^[^>]*>\s*/u, '').replace(/השוואה לגירסה הקודמת/gu, '').replace(/<div\s*$/u, '').trim();
  const body = between(html, 'id="ctl00_Main_divTochen"', 'id="footer"');
  return { title, ref, date, valid, scope, summary, body };
}

// The body is one long text with numbered headings ("2.3 ..."): it is split on them so a passage carries its heading.
export function directiveParts(directive) {
  const parts = [];
  const summary = String(directive.summary || '').replace(/^>?\s*השוואה לגירסה הקודמת/u, '').replace(/<div\s*$/u, '').trim();
  if (summary.length >= 40) parts.push({ section: 'תמצית ההוראה', text: summary.slice(0, 6000) });
  const text = htmlToText(`<div ${directive.body}`).replace(/^[^>]*>\s*/u, '');
  let section = '';
  let current = '';
  const flush = () => { if (current.trim().length >= 40) parts.push({ section, text: current.trim() }); current = ''; };
  for (const line of text.split('\n')) {
    const heading = line.length < 110 && /^\.?\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+\S/u.test(line) && !/[.:;,]$/u.test(line.trim());
    if (heading) { flush(); section = line.replace(/^\.?([\d.]+?)\.?\s+/u, '$1 ').trim(); continue; }
    if (current.length + line.length > 1300) flush();
    current += (current ? '\n' : '') + line;
  }
  flush();
  return parts;
}

export async function collect({ get, log }) {
  mkdirSync(cacheDir, { recursive: true });
  const failed = [];
  const catalog = [];
  const kept = new Map();
  let missing = 0;
  for (let id = 1; id <= MAX_ID && missing < 150; id += 1) {
    const file = new URL(`${id}.json`, cacheDir);
    let directive;
    try {
      if (existsSync(file)) directive = JSON.parse(readFileSync(file, 'utf8'));
      else {
        directive = parseDirective(await get(`${BASE}${id}`)) || { empty: true };
        await new Promise(resolve => setTimeout(resolve, DELAY_MS));
        // Under load the site answers with the heading and no text. Such an answer is not kept: the next run asks again.
        const bodyless = !directive.empty && directive.valid && appliesToSecondary(directive.scope) && htmlToText(`<div ${directive.body}`).length < 400;
        if (bodyless) { failed.push({ url: `${BASE}${id}`, title: directive.title, reason: 'האתר החזיר את ההוראה בלי התוכן' }); continue; }
        writeFileSync(file, JSON.stringify(directive));
      }
    } catch (error) { failed.push({ url: `${BASE}${id}`, reason: String(error.message || error).slice(0, 100) }); continue; }
    if (directive.empty || !directive.title || directive.title.startsWith('<')) { missing += 1; continue; }
    missing = 0;
    const relevant = appliesToSecondary(directive.scope);
    const parts = directive.valid && relevant ? directiveParts(directive) : [];
    const found = parts.length ? passagesFor({ source: name, key: String(id), url: `${BASE}${id}`, title: directive.title, date: directive.date, ref: directive.ref, parts }) : [];
    const entry = { id, title: directive.title, ref: directive.ref, valid: directive.valid, relevant, scope: directive.scope.slice(0, 120), passages: found.length, priority: priorityOf(directive.title) };
    catalog.push(entry);
    // The site keeps earlier versions of a directive under the same title: the newest (highest number) replaces them.
    if (found.length) kept.set(directive.title, { entry, found });
  }
  // What a secondary school asks about most goes in first, so a size limit drops the least used topics.
  const ordered = [...kept.values()].sort((a, b) => a.entry.priority - b.entry.priority || b.entry.id - a.entry.id);
  const passages = [];
  for (const item of ordered) {
    item.entry.included = !MAX_PASSAGES || passages.length + item.found.length <= MAX_PASSAGES;
    if (item.entry.included) passages.push(...item.found);
  }
  writeFileSync(new URL('../catalog.json', cacheDir), JSON.stringify(catalog, null, 1));
  const left = ordered.filter(item => !item.entry.included);
  log(`${name}: ${catalog.length} הוראות נמצאו, ${ordered.length} עדכניות ורלוונטיות לעל-יסודי, נכנסו ${ordered.length - left.length} (${passages.length} קטעים), נשארו בחוץ ${left.length} (${left.reduce((sum, item) => sum + item.found.length, 0)} קטעים), ${failed.length} נכשלו`);
  return { documents: catalog.length, passages, failed };
}

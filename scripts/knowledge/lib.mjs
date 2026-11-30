// Turns a page of public guidance into passages Zoki can search: plain text, split by the page's own headings.
import { createHash } from 'node:crypto';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', middot: '·', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', bull: '•', larr: '←', rarr: '→' };
export const decode = text => String(text)
  .replace(/&#x([0-9a-f]+);/giu, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/gu, (_, dec) => String.fromCodePoint(Number(dec)))
  .replace(/&([a-z]+);/giu, (all, name) => ENTITIES[name.toLowerCase()] ?? all);

const strip = html => decode(html.replace(/<[^>]+>/gu, ' ')).replace(/[ \t\u00a0]+/gu, ' ').trim();

// Block markup becomes line breaks; a table row becomes one line with " | " between its cells.
export function htmlToText(html) {
  return decode(String(html)
    .replace(/<(script|style|nav|svg|form|button|noscript)\b[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<!--[\s\S]*?-->/gu, ' ')
    .replace(/<\/t[dh]>\s*<t[dh][^>]*>/giu, ' | ')
    .replace(/<li[^>]*>/giu, '\n- ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/summary|\/details|\/table|\/ul|\/ol)[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' '))
    .replace(/[ \t\u00a0]+/gu, ' ').replace(/ *\n */gu, '\n').replace(/\n{2,}/gu, '\n').trim();
}

// The readable part of a page: <main> when there is one, the body otherwise.
export function pageParts(html) {
  const title = strip((html.match(/<title[^>]*>([\s\S]*?)<\/title>/iu) || [])[1] || '').split(' · ')[0];
  const main = (html.match(/<main\b[^>]*>([\s\S]*)<\/main>/iu) || html.match(/<body\b[^>]*>([\s\S]*)<\/body>/iu) || [0, html])[1];
  return { title, main };
}

// One section per h2/h3, each remembering the headings above it.
export function sections(mainHtml, pageTitle) {
  const out = [];
  const pieces = mainHtml.split(/(?=<h[1-3]\b)/iu);
  let h2 = '';
  for (const piece of pieces) {
    const head = piece.match(/^<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/iu);
    const heading = head ? strip(head[2]) : '';
    if (head?.[1] === '2') h2 = heading;
    const path = head?.[1] === '3' ? [h2, heading] : head?.[1] === '2' ? [heading] : [];
    const text = htmlToText(head ? piece.slice(head[0].length) : piece);
    if (text.length >= 40) out.push({ section: path.filter(Boolean).join(' › '), text });
  }
  // A page whose sections are all tiny is kept whole rather than dropped.
  if (!out.length) { const text = htmlToText(mainHtml); if (text.length >= 40) out.push({ section: '', text }); }
  return merged(out).map(item => ({ ...item, title: pageTitle }));
}

// Neighbouring short sections under the same main heading are read together: a two-line passage answers nothing alone.
function merged(parts, target = 900) {
  const out = [];
  for (const part of parts) {
    const [top, sub] = part.section.split(' › ');
    const last = out[out.length - 1];
    const body = sub ? `${sub}:\n${part.text}` : part.text;
    if (last && last.top === (top || '') && last.text.length < target && last.text.length + body.length <= 1500) last.text += `\n${body}`;
    else out.push({ top: top || '', section: top || '', text: body });
  }
  return out.map(({ section, text }) => ({ section, text }));
}

// Long sections are cut on line breaks, with one line carried over so a rule is not split from its lead-in.
export function chunk(text, max = 1500) {
  if (text.length <= max) return [text];
  const lines = text.split('\n').flatMap(line => (line.length > max ? line.match(new RegExp(`[\\s\\S]{1,${max}}(?:\\s|$)`, 'gu')) || [line] : [line]));
  const chunks = [];
  let current = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length > max && current.length) {
      chunks.push(current.join('\n'));
      current = [current[current.length - 1]].filter(item => item.length < 200);
      size = current.join('\n').length;
    }
    current.push(line); size += line.length + 1;
  }
  if (current.join('\n').trim()) chunks.push(current.join('\n'));
  return chunks.map(item => item.trim()).filter(item => item.length >= 20);
}

export const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);

// Passages of one document. The id is stable for the same place in the same document.
export function passagesFor({ source, key, url, title, date = '', ref = '', parts }) {
  const out = [];
  for (const part of parts) {
    for (const text of chunk(part.text)) {
      const n = out.length;
      out.push({ id: `${source}:${hash(key)}:${n}`, text, meta: { title: title || part.title || '', section: part.section || '', url, source, date, ref } });
    }
  }
  return out.map(item => ({ ...item, hash: hash(JSON.stringify([item.text, item.meta])) }));
}

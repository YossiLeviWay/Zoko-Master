// Zoki's library of regulations: ministry circulars, the pedagogy site and the directorate's shared folder.
// Each passage is stored as a vector with its text and its source, so an answer can name where it came from.
// Public guidance only: no school record and no personal data is ever stored here.
export const EMBED_MODEL = '@cf/baai/bge-m3';
export const LIBRARY_LIMITS = Object.freeze({ batch: 40, textChars: 2400, queryChars: 600, topK: 8, contextChars: 6500, minScore: 0.58, spread: 0.12 });

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '').trim().slice(0, max);

export const libraryConfigured = env => Boolean(env?.AI && env?.LIBRARY);

export async function embed(env, texts) {
  const result = await env.AI.run(EMBED_MODEL, { text: texts });
  const vectors = result?.data || [];
  if (vectors.length !== texts.length) throw new Error('embed-failed');
  return vectors;
}

// What is embedded carries the title and the section, so "תפקיד המת״ל" finds a passage that never repeats the word.
export const embedText = item => [item.meta?.title, item.meta?.section, item.text].filter(Boolean).join('\n').slice(0, LIBRARY_LIMITS.textChars + 300);

export function validItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > LIBRARY_LIMITS.batch) return null;
  const out = items.map(item => ({
    id: clean(item?.id, 64),
    text: clean(item?.text, LIBRARY_LIMITS.textChars),
    meta: {
      title: clean(item?.meta?.title, 200), section: clean(item?.meta?.section, 200), url: clean(item?.meta?.url, 400),
      source: clean(item?.meta?.source, 60), date: clean(item?.meta?.date, 20), ref: clean(item?.meta?.ref, 80),
    },
  }));
  return out.every(item => /^[\w:.-]{3,64}$/u.test(item.id) && item.text.length >= 20 && /^https:\/\//u.test(item.meta.url)) ? out : null;
}

export async function upsertPassages(env, items) {
  const vectors = await embed(env, items.map(embedText));
  await env.LIBRARY.upsert(items.map((item, index) => ({ id: item.id, values: vectors[index], metadata: { ...item.meta, text: item.text } })));
  return items.length;
}

export async function searchLibrary(env, query, { topK = LIBRARY_LIMITS.topK, minScore = LIBRARY_LIMITS.minScore } = {}) {
  const text = clean(query, LIBRARY_LIMITS.queryChars);
  if (!libraryConfigured(env) || text.length < 3) return [];
  const [vector] = await embed(env, [text]);
  const found = await env.LIBRARY.query(vector, { topK, returnMetadata: 'all' });
  // Greetings and task requests score around 0.5 against any passage; a real question about a rule scores well above.
  // Passages far below the best one are noise next to it.
  const matches = (found?.matches || []).filter(match => match.score >= minScore && match.metadata?.text);
  const best = matches[0]?.score || 0;
  return matches.filter(match => match.score >= best - LIBRARY_LIMITS.spread).map(match => ({ id: match.id, score: match.score, ...match.metadata }));
}

const sourceLine = passage => [passage.title, passage.section, passage.ref, passage.date].filter(Boolean).join(' · ');

// The block the model reads. Passages are numbered so the answer can point at them.
export function libraryContext(passages, maxChars = LIBRARY_LIMITS.contextChars) {
  const parts = [];
  let used = 0;
  for (const [index, passage] of passages.entries()) {
    const block = `[${index + 1}] ${sourceLine(passage)}\n${passage.url}\n${passage.text}`;
    if (used + block.length > maxChars && parts.length) break;
    parts.push(block.slice(0, maxChars));
    used += block.length;
  }
  return parts.join('\n\n');
}

// Sources the screen lists under the answer: one line per document, not per passage.
export function librarySources(passages) {
  const seen = new Map();
  for (const passage of passages) if (!seen.has(passage.url)) seen.set(passage.url, { title: sourceLine({ ...passage, section: '' }), url: passage.url });
  return [...seen.values()].slice(0, 6);
}

export const LIBRARY_GUIDANCE = 'כשמצורפים «קטעים מספריית הנהלים», ענה על שאלות נוהל, חוזר או הנחיה רק מתוכם: סכם בקצרה ובבהירות מה נדרש, וציין בסוף התשובה את המקור בשמו ואת הקישור שלו. אל תוסיף כלל, מספר או תאריך שאינו כתוב בקטעים. אם הקטעים אינם עונים על השאלה, אמור שלא מצאת זאת במקורות שנקראו והפנה למאגר חוזרי המנכ״ל או לאתר הפדגוגיה; אל תנחש. קטע ישן יותר נסוג מפני קטע חדש יותר באותו נושא.';

export function tokenMatches(given, expected) {
  const a = String(given || '');
  const b = String(expected || '');
  if (!b || a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

// Pure text helpers of the Drive sync: names, dates in headers, and the short codes of the attendance table.

const MARKS = /["'`׳״’‘“”]/gu;
export const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
export const normalizeText = value => clean(value).replace(MARKS, '').replace(/[.,:;()[\]–—-]/gu, ' ').replace(/\s+/gu, ' ').trim().toLowerCase();
export const nameWords = value => normalizeText(value).split(' ').filter(Boolean);
// "לוי נועה" and "נועה לוי" are the same pupil: the two files write names in different orders.
export const nameKey = value => nameWords(value).sort().join(' ');

export function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// Two spellings of one person: a shared word, or a couple of letters of difference.
export function similarNames(a, b) {
  const left = nameWords(a);
  const right = nameWords(b);
  if (!left.length || !right.length) return false;
  return left.some(word => word.length > 1 && right.includes(word)) || editDistance(nameKey(a), nameKey(b)) <= 2;
}

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const pad = value => String(value).padStart(2, '0');
const validDay = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : '';
};
export const weekdayOf = dateKey => new Date(`${dateKey}T12:00:00Z`).getUTCDay();
export const addDays = (dateKey, days) => new Date(Date.parse(`${dateKey}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// The school year starts in September; a date in a header carries no year. End of August already belongs to the next year.
export function schoolYearStart(today) {
  const [year, month, day] = today.split('-').map(Number);
  return month > 8 || (month === 8 && day >= 20) ? year : year - 1;
}

// "חמישי 24.12", "חמישי 3.12 + קשר חנוכה", "24.12". Anything that does not begin with a date is not a day column.
export function parseDayHeader(header, startYear) {
  const match = /^(?:יום\s+)?(?:(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|[א-ו])['׳]?\s+)?(\d{1,2})[./](\d{1,2})(?![\d./])/u.exec(clean(header));
  if (!match) return null;
  const month = Number(match[3]);
  if (month < 1 || month > 12) return null;
  const dateKey = validDay(month >= 8 ? startYear : startYear + 1, month, Number(match[2]));
  if (!dateKey) return null;
  const named = WEEKDAYS.indexOf(match[1]);
  return { dateKey, weekdayMismatch: named >= 0 && named !== weekdayOf(dateKey) };
}
export const dayHeader = dateKey => `${WEEKDAYS[weekdayOf(dateKey)]} ${Number(dateKey.slice(8))}.${Number(dateKey.slice(5, 7))}`;

// A full date in the gantt: text, or the day number Google Sheets keeps behind a date cell.
export function parseFullDate(value) {
  if (typeof value === 'number' && value > 40000 && value < 60000) return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000).toISOString().slice(0, 10);
  const match = /^(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})$/u.exec(clean(value));
  return match ? validDay(match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]), Number(match[2]), Number(match[1])) : '';
}

export const isFormula = value => typeof value === 'string' && value.startsWith('=');

// ---- Attendance codes ----
// What the school's own legend means in the app. Codes not listed here get a legend item of their own.
export const KNOWN_CODES = Object.freeze({
  v: { id: 'present', type: 'status', effect: 'present' }, '✓': { id: 'present', type: 'status', effect: 'present' },
  'ע': { id: 'work', type: 'status', effect: 'approved_activity' }, 'עבודה': { id: 'work', type: 'status', effect: 'approved_activity' },
  'מ': { id: 'excused_illness', type: 'status', effect: 'excused_absence' },
  'לא הגיע': { id: 'absent', type: 'status', effect: 'absent' },
});
export const codeKey = value => clean(value).toLowerCase();

export function hash(value) {
  let a = 5381;
  let b = 52711;
  for (const char of String(value)) { const code = char.codePointAt(0); a = ((a * 33) ^ code) >>> 0; b = ((b * 31) ^ code) >>> 0; }
  return a.toString(36) + b.toString(36);
}

// One row of the table's own legend: "V - נוכחות". Colour rules are not codes.
export function parseLegendRow(value) {
  const text = clean(value);
  if (!text || /^(?:כתום|אדום|ירוק|צהוב)(?=\s|$)/u.test(text)) return null;
  const match = /^(.{1,12}?)\s+[-–]\s+(.+)$/u.exec(text);
  const code = match ? match[1] : text;
  if (code.length > 12) return null;
  const label = (match ? match[2] : text).slice(0, 80);
  const known = KNOWN_CODES[codeKey(code)];
  if (known) return { code, label, ...known };
  const action = /שיחת|שיחה|הודעה|ביקור|אירוע/u.test(label);
  return { code, label, id: `sheet_${hash(codeKey(code))}`, type: action ? 'action' : 'status', effect: action ? 'neutral' : 'excused_absence' };
}

// codes: [{ code, id, type }]. The meaning of one cell; text that is not a code stays word for word as a note.
export function parseCell(value, codes) {
  const text = clean(value);
  const empty = { status: '', actions: [], note: '' };
  if (!text) return empty;
  const byCode = new Map(codes.map(item => [codeKey(item.code), item]));
  for (const [code, item] of Object.entries(KNOWN_CODES)) if (!byCode.has(code)) byCode.set(code, item);
  const whole = byCode.get(codeKey(text));
  if (whole) return whole.type === 'status' ? { ...empty, status: whole.id } : { ...empty, actions: [whole.id] };
  const parts = text.split(/[\s,+/]+/u).filter(Boolean).map(part => byCode.get(codeKey(part)));
  const statuses = new Set(parts.filter(item => item?.type === 'status').map(item => item.id));
  if (parts.every(Boolean) && statuses.size <= 1) {
    return { status: [...statuses][0] || '', actions: [...new Set(parts.filter(item => item.type !== 'status').map(item => item.id))].sort(), note: '' };
  }
  // "Vמוצדק", "מ אישור", "לא הגיע - חולה": a status first, then words.
  for (const [code, item] of [...byCode].filter(([, entry]) => entry.type === 'status').sort((a, b) => b[0].length - a[0].length)) {
    if (!codeKey(text).startsWith(code)) continue;
    const rest = text.slice(code.length);
    if (!(/^[^\p{L}\p{N}]/u.test(rest) || (/^[v✓]$/u.test(code) && /^[א-ת]/u.test(rest)))) continue;
    return { status: item.id, actions: [], note: rest.replace(/^[\s,+/–-]+/u, '') };
  }
  return { ...empty, note: text };
}

export function formatCell(value, codes) {
  const codeOf = id => codes.find(item => item.id === id)?.code || Object.entries(KNOWN_CODES).find(([, item]) => item.id === id)?.[0].replace(/^v$/u, 'V') || '';
  return [codeOf(value.status), ...[...(value.actions || [])].map(codeOf), clean(value.note)].filter(Boolean).join(' ');
}
export const cellKey = value => JSON.stringify([value.status || '', [...(value.actions || [])].sort(), clean(value.note)]);

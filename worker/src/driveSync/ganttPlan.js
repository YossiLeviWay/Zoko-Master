// The yearly gantt sheet against the app's calendar: weekly blocks, one line per event. Pure planning, no network.
import { addDays, clean, isFormula, normalizeText, parseFullDate } from './text.js';

export const GANTT_LIMITS = Object.freeze({ writes: 200, removals: 10 });
const GRADES = { 'ט': 'ט׳', 'י': 'י׳', 'יא': 'י״א', 'יב': 'י״ב' };
export const PAST_DAYS = 14;

export function rowKey(label) {
  const key = normalizeText(label);
  if (GRADES[key]) return key;
  if (key === 'כללי') return 'general';
  if (key === 'צוות') return 'staff';
  return 'other';
}

const lines = value => String(value ?? '').split(/\r?\n/u).map(clean).filter(Boolean);

// { cells: Map("date|row" → { row, col, value, lines, locked }) }
export function parseGantt(grid, merges = []) {
  const covered = new Set();
  for (const merge of merges) for (let row = merge.startRowIndex; row < merge.endRowIndex; row += 1) for (let col = merge.startColumnIndex; col < merge.endColumnIndex; col += 1) {
    if (row !== merge.startRowIndex || col !== merge.startColumnIndex) covered.add(`${row}|${col}`);
  }
  const cells = new Map();
  let days = [];
  for (let row = 0; row < grid.length; row += 1) {
    const cellsOfRow = grid[row] || [];
    if (normalizeText(cellsOfRow[0]) === 'תאריך') {
      days = [];
      for (let col = 1; col <= 7; col += 1) { const dateKey = parseFullDate(cellsOfRow[col]); if (dateKey) days.push({ col, dateKey }); }
      continue;
    }
    const kind = rowKey(cellsOfRow[0]);
    for (const { col, dateKey } of days) {
      const key = `${dateKey}|${kind}`;
      const value = cellsOfRow[col] ?? '';
      const locked = covered.has(`${row}|${col}`) || isFormula(value);
      // Two unnamed rows in one week share a key; the first one is the one that is written to.
      if (cells.has(key)) { if (lines(value).length) cells.get(key).extra = [...(cells.get(key).extra || []), ...lines(value)]; continue; }
      cells.set(key, { row, col, value: String(value), lines: isFormula(value) ? [] : lines(value), locked, dateKey, kind });
    }
  }
  return cells;
}

// The row of the sheet an app event belongs to: where it came from, else its category, else its grade.
export function eventRow(event) {
  // The remembered row holds only while nobody changed the event's category or grade in the app.
  if (event.driveRow && (!event.driveCategory || event.driveCategory === event.category) && (!GRADES[event.driveRow] || !event.audience?.grade || normalizeText(event.audience.grade) === event.driveRow)) return event.driveRow;
  const byCategory = rowKey(event.category);
  if (byCategory !== 'other') return byCategory === 'general' && GRADES[normalizeText(event.audience?.grade)] ? normalizeText(event.audience.grade) : byCategory;
  const grade = normalizeText(event.audience?.grade);
  return GRADES[grade] ? grade : 'general';
}

export function eventFields({ title, dateKey, kind, categories = [] }) {
  const named = label => categories.find(item => normalizeText(item) === normalizeText(label));
  const grade = GRADES[kind] || '';
  const category = (grade && named(grade)) || (kind === 'staff' && named('צוות')) || named('כללי') || categories[0] || 'כללי';
  const [year, month] = dateKey.split('-').map(Number);
  return { title: title.slice(0, 300), description: '', time: '', category, certainty: 'confirmed', color: '#3b82f6', date: dateKey, year, month: month - 1,
    visibleTo: 'all', audience: grade ? { kind: 'activity', grade, subject: '', roleIds: [] } : null, driveRow: kind, driveCategory: category };
}

// A year holds hundreds of lines that are compared with each other, so each wording is normalised once per run.
let normalized = new Map();
const plain = value => { let key = normalized.get(value); if (key === undefined) { key = normalizeText(value); normalized.set(value, key); } return key; };
const same = (a, b) => plain(a) === plain(b);

/*
 state: { items: { eventId: { date, row, text } } }: every line both sides agreed on.
 events: all of the app's events from two weeks back and on; a partial list would read as deletions.
*/
export function planGantt({ grid, merges = [], state = { items: {} }, events = [], today, categories = [], allowClear = false, limits = GANTT_LIMITS }) {
  normalized = new Map();
  const from = addDays(today, -PAST_DAYS);
  const cells = parseGantt(grid, merges);
  const out = { app: [], cells: [] };
  const report = { toApp: 0, toSheet: 0, conflicts: [], notes: [], hold: 0, waiting: 0 };
  const next = { items: {} };
  const visible = events.filter(item => item.date >= from && !item._holidaySync && !item._holidayType && item.status !== 'archived' && (!item.visibleTo || item.visibleTo === 'all') && clean(item.title));
  const byId = new Map(visible.map(item => [item.id, item]));
  const hidden = new Set(events.filter(item => !byId.has(item.id)).map(item => item.id));

  // What stands in the sheet now, one entry per line.
  const free = [];
  for (const cell of cells.values()) {
    if (cell.dateKey < from) continue;
    for (const text of [...cell.lines, ...(cell.extra || [])]) free.push({ text, dateKey: cell.dateKey, kind: cell.kind, used: false });
  }
  const claim = test => { const found = free.find(item => !item.used && test(item)); if (found) found.used = true; return found; };

  const known = Object.entries(state.items || {}).filter(([, item]) => item.date >= from);
  const located = new Map();
  for (const [id, item] of known) located.set(id, claim(line => line.dateKey === item.date && line.kind === item.row && same(line.text, item.text)));
  // Moved to another day or row with the same words, then reworded in place.
  for (const [id, item] of known) if (!located.get(id)) located.set(id, claim(line => same(line.text, item.text)));
  for (const [id, item] of known) {
    if (located.get(id)) continue;
    const place = free.filter(line => !line.used && line.dateKey === item.date && line.kind === item.row);
    const gone = known.filter(([other, entry]) => !located.get(other) && entry.date === item.date && entry.row === item.row);
    if (place.length === 1 && gone.length === 1) { place[0].used = true; located.set(id, place[0]); }
  }

  const wanted = new Map();
  const want = (dateKey, kind) => { const key = `${dateKey}|${kind}`; if (!wanted.has(key)) wanted.set(key, []); return wanted.get(key); };
  const removals = [];
  const appGone = known.filter(([id]) => !byId.has(id) && !hidden.has(id)).length;
  const holdApp = appGone > limits.removals && !allowClear;
  if (holdApp) report.hold = appGone;
  for (const [id, item] of known) {
    const line = located.get(id);
    const event = byId.get(id);
    const inApp = event ? { text: clean(event.title), date: event.date, row: eventRow(event) } : null;
    const inFile = line ? { text: line.text, date: line.dateKey, row: line.kind } : null;
    const differs = (a, b) => !a || !b || !same(a.text, b.text) || a.date !== b.date || a.row !== b.row;
    const fileMoved = differs(inFile, item);
    const appMoved = differs(inApp, item);
    if (hidden.has(id) && events.find(row => row.id === id)?.status !== 'archived') { if (inFile) next.items[id] = inFile; continue; }
    if (!inFile && !inApp) continue;
    if (!inApp && holdApp && !hidden.has(id)) { next.items[id] = item; continue; }
    if (fileMoved) {
      if (!inFile) { removals.push([id, item]); continue; }
      if (appMoved && inApp && differs(inFile, inApp)) report.conflicts.push({ dateKey: item.date, kept: inFile.text, other: inApp.text });
      if (!inApp) { out.app.push({ op: 'eventCreate', fields: eventFields({ title: inFile.text, dateKey: inFile.date, kind: inFile.row, categories }), key: `${inFile.date}|${inFile.row}|${normalizeText(inFile.text)}`, line: inFile }); report.toApp += 1; continue; }
      if (differs(inFile, inApp)) { out.app.push({ op: 'eventUpdate', id, fields: { ...eventFields({ title: inFile.text, dateKey: inFile.date, kind: inFile.row, categories }) }, only: [...(same(inFile.text, inApp.text) ? [] : ['title']), ...(inFile.date === inApp.date ? [] : ['date', 'year', 'month']), ...(inFile.row === inApp.row ? [] : ['category', 'audience', 'driveRow', 'driveCategory'])] }); report.toApp += 1; }
      next.items[id] = inFile;
    } else if (appMoved) {
      // The line leaves its old place; the new one is added below.
      want(item.date, item.row).push({ remove: item.text, id, back: item });
      if (inApp) want(inApp.date, inApp.row).push({ add: inApp.text, id, item: inApp, replaces: inApp.date === item.date && inApp.row === item.row ? item.text : '' });
    } else next.items[id] = item;
  }
  if (removals.length > limits.removals && !allowClear) { report.hold += removals.length; for (const [id, item] of removals) next.items[id] = item; }
  else for (const [id] of removals) { if (byId.has(id)) { out.app.push({ op: 'eventArchive', id }); report.toApp += 1; } }

  // Events the file has never seen, and lines the app has never seen. The same words on the same day are one event.
  const fresh = visible.filter(item => !state.items?.[item.id]);
  for (const event of fresh) {
    const place = { text: clean(event.title), date: event.date, row: eventRow(event) };
    const line = claim(item => item.dateKey === place.date && item.kind === place.row && same(item.text, place.text)) || claim(item => item.dateKey === place.date && same(item.text, place.text));
    if (line) { next.items[event.id] = { text: line.text, date: line.dateKey, row: line.kind }; continue; }
    want(place.date, place.row).push({ add: place.text, id: event.id, item: place });
  }
  for (const line of free.filter(item => !item.used)) {
    if (out.app.length >= limits.writes) { report.waiting += 1; continue; }
    out.app.push({ op: 'eventCreate', fields: eventFields({ title: line.text, dateKey: line.dateKey, kind: line.kind, categories }), key: `${line.dateKey}|${line.kind}|${normalizeText(line.text)}`, line: { text: line.text, date: line.dateKey, row: line.kind } });
    report.toApp += 1;
  }

  const noWeek = new Set();
  for (const [key, changes] of wanted) {
    const cell = cells.get(key);
    if (!cell || cell.locked) {
      noWeek.add(key.split('|')[0]);
      for (const change of changes) if (change.back) next.items[change.id] ||= change.back;
      continue;
    }
    let content = String(cell.value).split(/\r?\n/u).map(clean).filter(Boolean);
    const drop = text => { const index = content.findIndex(item => same(item, text)); if (index >= 0) content.splice(index, 1); return index; };
    for (const change of changes.filter(item => item.add)) {
      const index = change.replaces ? content.findIndex(item => same(item, change.replaces)) : -1;
      if (index >= 0) content[index] = change.add; else content.push(change.add);
      next.items[change.id] = change.item;
    }
    for (const change of changes.filter(item => item.remove)) if (!changes.some(item => item.id === change.id && item.replaces)) drop(change.remove);
    const text = content.join('\n');
    if (text !== cell.value) out.cells.push({ row: cell.row, col: cell.col, text, expect: cell.value });
  }
  report.toSheet = out.cells.length;
  if (noWeek.size) report.notes.push(`אין מקום בגאנט לתאריכים: ${[...noWeek].sort().slice(0, 12).join(', ')}`);
  return { ...out, next, report, complete: !report.waiting };
}

// Grades of one class tab against the class's grade mapping in the app. Only columns whose heading matches a
// component that exists in the app are touched; every other column (notes, formulas, codes) stays as it is.
import { clean, isFormula, nameKey, normalizeText } from './text.js';

const HEADER_ROWS = 5;
const numeric = value => { const text = clean(value).replace('%', ''); return text !== '' && Number.isFinite(Number(text)) ? String(Number(text)) : null; };

function headerCell(grid, merges, row, col) {
  const merge = merges.find(item => row >= item.startRowIndex && row < item.endRowIndex && col >= item.startColumnIndex && col < item.endColumnIndex);
  return clean(merge ? (grid[merge.startRowIndex] || [])[merge.startColumnIndex] : (grid[row] || [])[col]);
}

// Pupils are the rows whose first or second cell is a pupil of the class; the rows above the first one are headings.
export function parseGradeTab(grid, merges, students) {
  const byName = new Map(students.map(item => [nameKey(item.fullName), item.id]));
  const found = [];
  let nameCol = 0;
  for (const col of [0, 1]) {
    const rows = grid.map((cells, row) => ({ row, id: byName.get(nameKey((cells || [])[col])) })).filter(item => item.id);
    if (rows.length > found.length) { found.splice(0, found.length, ...rows); nameCol = col; }
  }
  if (!found.length) return { rows: [], columns: [], nameCol };
  const first = Math.min(found[0].row, HEADER_ROWS);
  const width = Math.max(0, ...grid.map(row => (row || []).length));
  const columns = [];
  for (let col = nameCol + 1; col < width; col += 1) {
    const path = [];
    for (let row = 0; row < first; row += 1) { const text = headerCell(grid, merges, row, col); if (text && path.at(-1) !== text) path.push(text); }
    if (path.length) columns.push({ col, path });
  }
  return { rows: found.filter((item, index, list) => list.findIndex(other => other.id === item.id) === index), columns, nameCol };
}

// "לשון" + "גמר" is subject "לשון", component "גמר". A subject with one component may stand alone.
export function matchColumns(columns, subjects = []) {
  const links = [];
  for (const column of columns) {
    const words = column.path.map(normalizeText);
    const hits = [];
    for (const subject of subjects) for (const component of subject.components || []) {
      const at = words.indexOf(normalizeText(subject.name));
      if (at < 0) continue;
      const rest = words.slice(at + 1);
      if (rest.includes(normalizeText(component.name)) || (!rest.length && subject.components.length === 1)) hits.push({ col: column.col, subjectId: subject.id, componentId: component.id });
    }
    if (hits.length === 1) links.push(hits[0]);
  }
  // A component that fits two columns is unclear, so neither is synced.
  const key = item => `${item.subjectId}.${item.componentId}`;
  return links.filter(item => links.filter(other => key(other) === key(item)).length === 1);
}

export function planGrades({ grid, merges = [], students, subjects, grades = {}, state = {}, limit = 300, clearLimit = 15, allowClear = false }) {
  const { rows, columns } = parseGradeTab(grid, merges, students);
  const links = matchColumns(columns, subjects);
  const out = { app: [], cells: [] };
  const next = { ...state };
  const report = { toApp: 0, toSheet: 0, conflicts: [], matched: links.length, unmatched: columns.filter(item => !links.some(link => link.col === item.col)).map(item => item.path.join(' / ')), hold: 0, waiting: 0 };
  const clears = [];
  for (const { row, id } of rows) {
    const scores = structuredClone(grades[id]?.scores || {});
    let changed = false;
    for (const link of links) {
      const raw = (grid[row] || [])[link.col];
      if (isFormula(raw)) continue;
      const text = clean(raw);
      const inFile = text ? numeric(text) : '';
      if (inFile === null) continue;
      const key = `${id}|${link.subjectId}|${link.componentId}`;
      const base = state[key] ?? '';
      const own = scores[link.subjectId]?.[link.componentId];
      const inApp = own === undefined || own === null || own === '' ? '' : numeric(own) ?? clean(own);
      if (inFile === inApp) { if (inFile) next[key] = inFile; else delete next[key]; continue; }
      if (inFile !== base) {
        if (!inFile) { clears.push(key); if (!allowClear && clears.length > clearLimit) continue; }
        if (inApp !== base) report.conflicts.push({ studentId: id, kept: inFile, other: inApp });
        (scores[link.subjectId] ||= {})[link.componentId] = inFile;
        changed = true;
        report.toApp += 1;
        if (inFile) next[key] = inFile; else delete next[key];
      } else if (out.cells.length < limit) {
        out.cells.push({ row, col: link.col, text: inApp, expect: text });
        report.toSheet += 1;
        if (inApp) next[key] = inApp; else delete next[key];
      } else report.waiting += 1;
    }
    if (changed) out.app.push({ op: 'grades', studentId: id, scores });
  }
  if (clears.length > clearLimit && !allowClear) return { app: [], cells: [], next: state, report: { ...report, toApp: 0, toSheet: 0, hold: clears.length }, complete: true };
  return { ...out, next, report, complete: !report.waiting };
}

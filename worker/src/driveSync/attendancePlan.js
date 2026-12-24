// The attendance ("מיפוי דינמי") table against the app: pure planning, no network.
// Every value is compared with the last value both sides agreed on (state). Only the side that moved is copied;
// when both moved, the file wins and the app's value is kept in the log.
import { cellKey, clean, codeKey, dayHeader, formatCell, isFormula, nameKey, nameWords, normalizeText, parseCell, parseDayHeader, parseLegendRow, similarNames } from './text.js';

export const LIMITS = Object.freeze({ appWrites: 300, sheetWrites: 300, clears: 25, columns: 5 });
export const emptyAttendanceState = () => ({ rows: {}, cells: {}, legend: {} });

const CLASS_TITLE = /^(?:כיתה\s+)?(?:יא|יב|ט|י)\d?(?:\s|$)/u;
const blank = value => value === undefined || value === null || clean(value) === '';

// Class titles are rows with a name only; pupils follow until the next title; the legend closes the table.
export function parseTracker(grid, { startYear, classMap = {} }) {
  const header = grid[0] || [];
  const columns = [];
  const duplicates = [];
  const mismatched = [];
  header.forEach((value, col) => {
    if (col === 0) return;
    const parsed = parseDayHeader(value, startYear);
    if (!parsed) return;
    if (columns.some(item => item.dateKey === parsed.dateKey)) { duplicates.push(clean(value)); return; }
    if (parsed.weekdayMismatch) mismatched.push(clean(value));
    columns.push({ col, dateKey: parsed.dateKey });
  });
  const sections = [];
  const rows = [];
  const legend = [];
  let section = null;
  let inLegend = false;
  let lastLegendRow = -1;
  for (let row = 1; row < grid.length; row += 1) {
    const cells = grid[row] || [];
    const text = clean(cells[0]);
    if (/^מקרא/u.test(text)) { inLegend = true; lastLegendRow = row; continue; }
    if (inLegend) {
      if (!text) break;
      lastLegendRow = row;
      const item = parseLegendRow(text);
      if (item) legend.push({ ...item, row, text });
      continue;
    }
    if (!text) continue;
    const alone = cells.slice(1).every(blank);
    const key = normalizeText(text);
    if (alone && (key in classMap || CLASS_TITLE.test(key))) {
      section = { row, title: text, key, classId: classMap[key] || '', lastRow: row };
      sections.push(section);
      continue;
    }
    if (!section) continue;
    section.lastRow = row;
    rows.push({ row, name: text, section });
  }
  return { columns, duplicates, mismatched, sections, rows, legend, lastLegendRow };
}

// Which app class a title most likely means: the class name, or the only class of that grade.
export function suggestClass(title, classes, taken = new Set()) {
  const words = nameWords(title);
  const free = classes.filter(item => !taken.has(item.id));
  const byName = free.filter(item => normalizeText(item.name) === normalizeText(title));
  if (byName.length === 1) return byName[0].id;
  const byWords = free.filter(item => nameWords(item.name).every(word => words.includes(word)));
  if (byWords.length === 1) return byWords[0].id;
  const grade = value => normalizeText(value).replace(/^(?:שכבה|שכבת|כיתה)\s+/u, '');
  const byGrade = free.filter(item => grade(item.gradeLevel) && grade(item.gradeLevel) === words[0]);
  return byGrade.length === 1 ? byGrade[0].id : '';
}

export const questionKey = (classId, name) => `${classId}|${nameKey(name)}`;

// Which pupil each row is. An exact name always decides; the hidden id on the row only helps after a rename,
// because sorting a table moves the names but not the ids. Anything else is a question for the principal.
export function linkRows({ rows, roster, rowMeta = {}, answers = {} }) {
  const active = roster.students.filter(item => !item.status || item.status === 'active');
  const links = new Map();
  const used = new Set();
  const questions = [];
  const create = [];
  const relevant = rows.filter(item => item.section.classId);
  const take = (row, id) => { links.set(row.row, id); used.add(id); };
  const pending = [];
  for (const row of relevant) {
    const same = active.filter(item => nameKey(item.fullName) === nameKey(row.name) && !used.has(item.id));
    const here = same.filter(item => item.classId === row.section.classId);
    if (here.length === 1) take(row, here[0].id);
    else if (!here.length && same.length === 1) take(row, same[0].id);
    else pending.push({ row, same });
  }
  for (const { row, same } of pending) {
    const key = questionKey(row.section.classId, row.name);
    const answer = answers[key];
    if (answer === 'skip') continue;
    if (answer === 'new') { if (!same.length) create.push({ key, name: row.name, classId: row.section.classId, row: row.row }); continue; }
    if (answer && active.some(item => item.id === answer) && !used.has(answer)) { take(row, answer); continue; }
    const marked = active.find(item => item.id === rowMeta[row.row]);
    if (!same.length && marked && !used.has(marked.id) && similarNames(marked.fullName, row.name)) { take(row, marked.id); continue; }
    questions.push({ key, name: row.name, classTitle: row.section.title, classId: row.section.classId, row: row.row });
  }
  for (const question of questions) {
    question.options = active.filter(item => !used.has(item.id) && (similarNames(item.fullName, question.name) || item.classId === question.classId))
      .sort((a, b) => Number(similarNames(b.fullName, question.name)) - Number(similarNames(a.fullName, question.name))).slice(0, 8)
      .map(item => ({ id: item.id, name: item.fullName }));
  }
  return { links, questions, create };
}

// A new spelling in the file, cut into first and last name the way the old one was.
export function splitName(name, student = {}) {
  const parts = clean(name).split(' ');
  if (parts.length < 2) return { firstName: parts[0] || '', lastName: student.lastName || '' };
  const first = nameWords(student.firstName);
  const last = nameWords(student.lastName);
  const now = parts.map(part => normalizeText(part));
  const lastFirst = last.includes(now[0]) || (first.includes(now.at(-1)) && !first.includes(now[0]));
  const count = Math.min(parts.length - 1, Math.max(1, lastFirst ? last.length : first.length));
  return lastFirst
    ? { lastName: parts.slice(0, count).join(' '), firstName: parts.slice(count).join(' ') }
    : { firstName: parts.slice(0, count).join(' '), lastName: parts.slice(count).join(' ') };
}

const COLORS = ['#8b5cf6', '#0ea5e9', '#f97316', '#14b8a6', '#ec4899', '#64748b', '#a16207', '#6366f1'];

function planLegend({ parsed, files, state, roster, out }) {
  const legend = structuredClone(state.legend || {});
  parsed.legend.forEach((item, index) => {
    const entry = legend[item.id] || { code: item.code, label: item.label, type: item.type, ids: {}, own: {} };
    entry.own ||= {};
    const sheetRenamed = legend[item.id] && entry.label !== item.label;
    entry.code = item.code; entry.type = item.type;
    let label = item.label;
    for (const file of files) {
      const items = roster.legends[file] || [];
      let known = items.find(row => row.id === (entry.ids[file] || item.id));
      known ||= items.find(row => normalizeText(row.label) === normalizeText(item.label) || codeKey(row.shortCode) === codeKey(item.code));
      if (!known) {
        out.app.push({ op: 'legendAdd', fileId: file, item: { id: item.id, label: item.label, shortCode: item.code.slice(0, 4), color: COLORS[index % COLORS.length], type: item.type, attendanceEffect: item.effect, order: 10 + index, active: true } });
        entry.ids[file] = item.id;
        entry.own[file] = item.label;
        continue;
      }
      // The two sides may word a code differently from the start; only a later change of wording is copied.
      const appRenamed = entry.own[file] !== undefined && entry.own[file] !== known.label;
      entry.ids[file] = known.id;
      entry.own[file] = known.label;
      if (sheetRenamed && known.label !== item.label) {
        out.app.push({ op: 'legendLabel', fileId: file, id: known.id, label: item.label });
        entry.own[file] = item.label;
      } else if (appRenamed && !sheetRenamed && label === item.label && known.label !== item.label) {
        label = known.label;
        out.cells.push({ kind: 'legend', row: item.row, col: 0, text: `${item.code} - ${known.label}`, expect: item.text });
      }
    }
    entry.label = label;
    legend[item.id] = entry;
  });
  // Codes that were added in the app join the end of the file's legend.
  const listed = new Set();
  for (const file of files) {
    for (const row of roster.legends[file] || []) {
      if (row.active === false || Object.values(legend).some(entry => entry.ids[file] === row.id)) continue;
      const code = clean(row.shortCode) || clean(row.label).slice(0, 12);
      const taken = parsed.legend.some(item => codeKey(item.code) === codeKey(code));
      const name = taken ? clean(row.label).slice(0, 12) : code;
      if (!name || listed.has(codeKey(name)) || parsed.lastLegendRow < 0) continue;
      listed.add(codeKey(name));
      out.structure.push({ op: 'legendRow', after: parsed.lastLegendRow, text: `${name} - ${clean(row.label)}` });
    }
  }
  return legend;
}

/*
 roster: { classes, students, legends: {fileId: []}, days: {fileId: []}, members: {fileId: []}, fileOf: {classId: fileId} }
 changed: { studentId: { dateKey: { status, actions, note } } }  the app's records that moved since the last run, in file ids
 Returns { app, structure, cells, next, report, complete }.
*/
export function planAttendance({ grid, rowMeta = {}, startYear, classMap = {}, answers = {}, state = emptyAttendanceState(), roster, changed = {}, allowClear = false, limits = LIMITS }) {
  const parsed = parseTracker(grid, { startYear, classMap });
  const out = { app: [], structure: [], cells: [], meta: [] };
  const next = { ...state, rows: { ...state.rows }, cells: { ...state.cells } };
  const report = { conflicts: [], notes: [], questions: [], toApp: 0, toSheet: 0, waiting: 0, linked: 0, missing: [], appOnly: [], moves: [], renames: [], hold: 0 };
  report.sections = parsed.sections.map(item => ({ title: item.title, key: item.key, classId: item.classId, students: parsed.rows.filter(row => row.section === item).length }));
  const taken = new Set(Object.values(classMap).filter(Boolean));
  for (const section of report.sections) if (!section.classId) section.suggestion = suggestClass(section.title, roster.classes, taken);
  if (parsed.duplicates.length) report.notes.push(`תאריך שמופיע פעמיים בקובץ, ומסונכרן רק מהעמודה הראשונה: ${parsed.duplicates.join(', ')}`);
  if (parsed.mismatched.length) report.notes.push(`יום בשבוע שלא מתאים לתאריך: ${parsed.mismatched.join(', ')}`);

  const yearId = id => roster.classes.find(item => item.id === id)?.yearId || '';
  const className = id => roster.classes.find(item => item.id === id)?.name || '';
  const linkedSections = parsed.sections.filter(item => item.classId);
  for (const section of linkedSections) if (!roster.fileOf[section.classId]) report.notes.push(`לכיתה ${className(section.classId) || section.title} אין דף נוכחות באפליקציה. צריך לפתוח אחד.`);
  const files = [...new Set(linkedSections.map(item => roster.fileOf[item.classId]).filter(Boolean))];
  next.legend = planLegend({ parsed, files, state, roster, out });
  const codes = Object.entries(next.legend).map(([id, entry]) => ({ id, code: entry.code, type: entry.type }));
  // The table repeats a few dozen values thousands of times, and a Worker has little processor time: each is read once.
  const seen = new Map();
  const read = text => {
    let item = seen.get(text);
    if (!item) { const value = parseCell(text, codes); item = { value, key: cellKey(value) }; seen.set(text, item); }
    return item;
  };
  const fromFile = (fileId, value) => {
    const canon = id => Object.entries(next.legend).find(([, entry]) => entry.ids[fileId] === id)?.[0] || id;
    return { status: value.status ? canon(value.status) : '', actions: (value.actions || []).map(canon).sort(), note: value.note || '' };
  };
  const toFile = (fileId, value) => {
    const own = id => next.legend[id]?.ids[fileId] || id;
    return { status: value.status ? own(value.status) : '', actions: value.actions.map(own), note: value.note };
  };

  const { links, questions, create } = linkRows({ rows: parsed.rows, roster, rowMeta, answers });
  report.questions = questions;
  report.linked = links.size;
  for (const item of create) out.app.push({ op: 'createStudent', ...item, ...splitName(item.name) });

  let complete = !create.length;
  // True while something that moved in the app has not reached the file yet, so it must be read again.
  let appPending = false;
  const clears = [];
  let appBudget = limits.appWrites;
  let sheetBudget = limits.sheetWrites;
  const wantedColumns = new Set();
  for (const row of parsed.rows) {
    const studentId = links.get(row.row);
    if (!studentId) continue;
    const student = roster.students.find(item => item.id === studentId);
    const base = state.rows[studentId];
    if (rowMeta[row.row] !== studentId) out.meta.push({ row: row.row, studentId });
    const entry = { name: row.name, appName: student.fullName, classId: row.section.classId };

    // Names
    if (base) {
      const inFile = normalizeText(base.name) !== normalizeText(row.name);
      const inApp = normalizeText(base.appName) !== normalizeText(student.fullName);
      if (inFile && nameKey(row.name) !== nameKey(student.fullName)) {
        const parts = splitName(row.name, student);
        out.app.push({ op: 'rename', studentId, ...parts, fullName: `${parts.firstName} ${parts.lastName}`.trim(), previous: student.fullName });
        report.renames.push(`${student.fullName} → ${row.name} (באפליקציה)`);
        entry.appName = `${parts.firstName} ${parts.lastName}`.trim();
      } else if (inApp && !inFile && nameKey(row.name) !== nameKey(student.fullName)) {
        out.cells.push({ kind: 'name', row: row.row, col: 0, text: student.fullName, expect: row.name, studentId });
        report.renames.push(`${row.name} → ${student.fullName} (בקובץ)`);
        entry.name = student.fullName;
      }
    }

    // Class placement
    if (student.classId !== row.section.classId) {
      const appMoved = base && base.classId === row.section.classId;
      const target = appMoved && linkedSections.find(item => item.classId === student.classId);
      if (appMoved && !target) report.notes.push(`${student.fullName} עבר/ה באפליקציה לכיתה שלא מחוברת לקובץ. השורה בקובץ לא זזה.`);
      else if (target) {
        out.structure.push({ op: 'moveRow', from: row.row, to: target.lastRow + 1, expect: row.name });
        report.moves.push(`${student.fullName}: שורה עוברת בקובץ ל${target.title}`);
        entry.classId = student.classId;
      } else if (yearId(row.section.classId) !== (String(student.currentEnrollmentId || '').split('__')[1] || yearId(student.classId) || yearId(row.section.classId))) {
        report.notes.push(`${student.fullName} רשום/ה באפליקציה בשנת לימודים אחרת, ולכן לא הועבר/ה.`);
        entry.classId = student.classId;
      } else {
        out.app.push({ op: 'transfer', studentId, classId: row.section.classId });
        report.moves.push(`${student.fullName}: ${className(student.classId) || 'ללא כיתה'} ← ${className(row.section.classId)} (באפליקציה)`);
      }
    }
    next.rows[studentId] = entry;

    // Attendance
    const fileId = roster.fileOf[row.section.classId];
    if (!fileId) continue;
    const baseCells = state.cells[studentId] || {};
    const cells = { ...baseCells };
    const mine = changed[studentId] || {};
    for (const { col, dateKey } of parsed.columns) {
      const raw = (grid[row.row] || [])[col];
      if (isFormula(raw)) continue;
      const text = clean(raw);
      const { key: before } = read(baseCells[dateKey] || '');
      const { value: inFile, key: fileKey } = read(text);
      const inApp = mine[dateKey] ? fromFile(fileId, mine[dateKey]) : null;
      const fileMoved = fileKey !== before;
      const appMoved = inApp && cellKey(inApp) !== before;
      if (fileMoved && !(appMoved && cellKey(inApp) === fileKey)) {
        if (!text && baseCells[dateKey]) { clears.push({ studentId, dateKey, fileId, classId: row.section.classId, cells, appMoved, inApp }); continue; }
        if (appBudget <= 0) { report.waiting += 1; complete = false; continue; }
        appBudget -= 1;
        out.app.push({ op: 'record', studentId, fileId, classId: row.section.classId, dateKey, value: toFile(fileId, inFile), expect: toFile(fileId, read(baseCells[dateKey] || '').value) });
        if (appMoved) report.conflicts.push({ studentId, name: student.fullName, dateKey, kept: text, other: formatCell(inApp, codes) });
        report.toApp += 1;
      } else if (appMoved && !fileMoved) {
        if (sheetBudget <= 0) { report.waiting += 1; complete = false; appPending = true; continue; }
        sheetBudget -= 1;
        const written = formatCell(inApp, codes);
        out.cells.push({ kind: 'cell', row: row.row, col, text: written, expect: text, studentId, dateKey, name: row.name });
        report.toSheet += 1;
        if (written) cells[dateKey] = written; else delete cells[dateKey];
        continue;
      }
      if (text) cells[dateKey] = text; else delete cells[dateKey];
    }
    for (const [dateKey, value] of Object.entries(mine)) {
      if (parsed.columns.some(item => item.dateKey === dateKey) || (!value.status && !value.actions?.length && !value.note)) continue;
      const month = Number(dateKey.slice(5, 7));
      if (Number(dateKey.slice(0, 4)) === (month >= 8 ? startYear : startYear + 1)) wantedColumns.add(dateKey);
    }
    next.cells[studentId] = cells;
  }

  // Many cells emptied at once usually means someone cleared a range by mistake: the principal decides.
  if (clears.length > limits.clears && !allowClear) report.hold = clears.length;
  else for (const item of clears) {
    out.app.push({ op: 'record', studentId: item.studentId, fileId: item.fileId, classId: item.classId, dateKey: item.dateKey, value: { status: '', actions: [], note: '' }, expect: null });
    if (item.appMoved) report.conflicts.push({ studentId: item.studentId, dateKey: item.dateKey, kept: '', other: formatCell(item.inApp, codes) });
    delete item.cells[item.dateKey];
    report.toApp += 1;
  }

  // New days in the app get a column in date order (the newest day stands first).
  const dates = [...wantedColumns].sort().slice(0, limits.columns);
  for (const dateKey of dates) {
    const older = parsed.columns.find(item => item.dateKey < dateKey);
    out.structure.push({ op: 'column', at: older ? older.col : (parsed.columns.at(-1)?.col ?? 1) + 1, text: dayHeader(dateKey), dateKey });
  }

  const linkedIds = new Set(links.values());
  for (const [studentId, entry] of Object.entries(state.rows)) {
    if (linkedIds.has(studentId) || !linkedSections.some(item => item.classId === entry.classId)) continue;
    const student = roster.students.find(item => item.id === studentId);
    if (student && (!student.status || student.status === 'active')) report.missing.push({ studentId, name: student.fullName });
  }
  for (const section of linkedSections) {
    const waiting = questions.some(item => item.classId === section.classId);
    for (const student of roster.students.filter(item => item.classId === section.classId && (!item.status || item.status === 'active') && !linkedIds.has(item.id) && !state.rows[item.id])) {
      report.appOnly.push(student.fullName);
      // While a row in this class is still unidentified it may be this very pupil, so nothing is added.
      if (!waiting) out.structure.push({ op: 'row', at: section.lastRow + 1, text: student.fullName, studentId: student.id });
    }
  }
  if (out.structure.length) { complete = false; appPending = true; }
  return { ...out, next, report, complete, appPending, linkedIds, parsed };
}

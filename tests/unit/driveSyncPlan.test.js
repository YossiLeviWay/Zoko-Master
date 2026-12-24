import assert from 'node:assert/strict';
import test from 'node:test';
import { cellKey, formatCell, parseCell, parseDayHeader, parseFullDate, parseLegendRow, schoolYearStart, dayHeader } from '../../worker/src/driveSync/text.js';
import { emptyAttendanceState, linkRows, parseTracker, planAttendance, splitName, suggestClass } from '../../worker/src/driveSync/attendancePlan.js';
import { eventRow, parseGantt, planGantt } from '../../worker/src/driveSync/ganttPlan.js';
import { matchColumns, parseGradeTab, planGrades } from '../../worker/src/driveSync/gradesPlan.js';
import { sheetsError, spreadsheetId, structureRequests } from '../../worker/src/driveSync/sheetsApi.js';

// All names are invented.
const legendRows = ['V - נוכחות', 'ע - עבודה', 'הורה - שיחת טלפון להורה', 'לא הגיע', 'מ - מחלה עם אישור', 'כתום - חוסר ביקור סדיר'];
const codes = legendRows.map(parseLegendRow).filter(Boolean);
const table = (over = {}) => [
  ['תשפ"ז', 'אחוז', 'חמישי 24.12', 'רביעי 23.12', 'שיחה אישית - דצמבר26', 'חמישי 3.12 + קשר חנוכה'],
  ['ט מבואות - דנה'],
  over.a || ['אבי כהן', '=3/4', 'V', 'לא הגיע', 'נעשתה', 'Vמוצדק'],
  over.b || ['לוי בת אל', '', 'הורה', '', '', 'טיול משפחתי'],
  ['י"א דנה'],
  ['גיא אור', '', 'V'],
  [],
  ['מקרא טבלה:'], ...legendRows.map(item => [item]),
];
const legend = [{ id: 'present', label: 'נוכחות', shortCode: '✓', type: 'status' }, { id: 'absent', label: 'לא הגיע', shortCode: 'ל', type: 'status' }, { id: 'work', label: 'עבודה', shortCode: 'ע', type: 'status' }, { id: 'excused_illness', label: 'מחלה מאושרת', shortCode: 'מ', type: 'status' }];
const roster = () => ({
  classes: [{ id: 'c9', name: 'ט מבואות', gradeLevel: 'ט׳', yearId: 'year_2026_2027' }, { id: 'c11', name: 'רכב', gradeLevel: 'י״א', yearId: 'year_2026_2027' }],
  students: [
    { id: 's1', fullName: 'אבי כהן', firstName: 'אבי', lastName: 'כהן', classId: 'c9', status: 'active', currentEnrollmentId: 's1__year_2026_2027' },
    { id: 's2', fullName: 'בת אל לוי', firstName: 'בת אל', lastName: 'לוי', classId: 'c9', status: 'active', currentEnrollmentId: 's2__year_2026_2027' },
    { id: 's3', fullName: 'גיא אור', firstName: 'גיא', lastName: 'אור', classId: 'c11', status: 'active', currentEnrollmentId: 's3__year_2026_2027' },
  ],
  fileOf: { c9: 'f9', c11: 'f11' }, legends: { f9: structuredClone(legend), f11: structuredClone(legend) }, days: { f9: [], f11: [] }, members: { f9: [], f11: [] },
});
const classMap = { 'ט מבואות דנה': 'c9' };
const plan = over => planAttendance({ grid: table(), startYear: 2026, classMap, roster: roster(), ...over });

test('headers: dates get the school year, other columns are left alone', () => {
  assert.equal(schoolYearStart('2026-12-24'), 2026);
  assert.equal(schoolYearStart('2027-03-01'), 2026);
  assert.deepEqual(parseDayHeader('חמישי 3.12 + קשר חנוכה', 2026), { dateKey: '2026-12-03', weekdayMismatch: false });
  assert.equal(parseDayHeader('ראשון 3.1', 2026).dateKey, '2027-01-03');
  assert.equal(parseDayHeader('המלצות ביקור סדיר נכון ל- 20.12', 2026), null);
  assert.equal(parseDayHeader('שיחה אישית לתלמיד -דצמבר26', 2026), null);
  assert.equal(parseDayHeader('חמישי 31.2', 2026), null);
  assert.equal(parseDayHeader('שני 24.12', 2026).weekdayMismatch, true);
  assert.equal(dayHeader('2026-12-24'), 'חמישי 24.12');
  assert.equal(parseFullDate('01/09/2026'), '2026-09-01');
  assert.equal(parseFullDate(46266), '2026-09-01');
});

test('cells: codes are read as codes and every other word is kept', () => {
  assert.deepEqual(parseCell('v', codes), { status: 'present', actions: [], note: '' });
  assert.deepEqual(parseCell('Vמוצדק', codes), { status: 'present', actions: [], note: 'מוצדק' });
  assert.deepEqual(parseCell('הסעה לא הגיעה', codes), { status: '', actions: [], note: 'הסעה לא הגיעה' });
  assert.equal(parseCell('לא הגיע - חולה', codes).status, 'absent');
  assert.equal(parseCell('מחלה', codes).note, 'מחלה');
  const both = parseCell('V, הורה', codes);
  assert.equal(both.status, 'present'); assert.equal(both.actions.length, 1);
  assert.equal(formatCell(both, codes), 'V הורה');
  assert.equal(cellKey(parseCell(formatCell(both, codes), codes)), cellKey(both));
  assert.equal(parseLegendRow('כתום - חוסר ביקור סדיר'), null);
});

test('the table is cut into classes, pupils and legend', () => {
  const parsed = parseTracker(table(), { startYear: 2026, classMap });
  assert.deepEqual(parsed.columns.map(item => item.dateKey), ['2026-12-24', '2026-12-23', '2026-12-03']);
  assert.deepEqual(parsed.sections.map(item => item.classId), ['c9', '']);
  assert.deepEqual(parsed.rows.map(item => item.name), ['אבי כהן', 'לוי בת אל', 'גיא אור']);
  assert.equal(suggestClass('י"א דנה', roster().classes), 'c11');
});

test('first run copies the marks of the connected class only, and a second run has nothing to do', () => {
  const first = plan();
  assert.equal(first.structure.length, 0);
  const records = first.app.filter(item => item.op === 'record');
  assert.equal(records.length, 5);
  assert.ok(records.every(item => item.fileId === 'f9'));
  assert.equal(records.find(item => item.studentId === 's2' && item.dateKey === '2026-12-03').value.note, 'טיול משפחתי');
  assert.deepEqual(first.app.filter(item => item.op === 'legendAdd').map(item => item.item.label), ['שיחת טלפון להורה']);
  const withLegend = roster();
  withLegend.legends.f9.push(first.app.find(item => item.op === 'legendAdd').item);
  const second = plan({ state: first.next, roster: withLegend, rowMeta: { 2: 's1', 3: 's2' } });
  assert.deepEqual([second.app, second.cells, second.structure, second.meta], [[], [], [], []]);
});

const settled = () => { const first = plan(); const r = roster(); r.legends.f9.push(first.app.find(item => item.op === 'legendAdd').item); return { state: first.next, roster: r, rowMeta: { 2: 's1', 3: 's2' } }; };

test('a change in the app reaches the right cell; when both changed the file wins and the other value is kept', () => {
  const base = settled();
  const changed = { s2: { '2026-12-23': { status: 'absent', actions: [], note: 'קשר: התקשרתי (דנה, 2026-12-24)' } } };
  const out = plan({ ...base, changed });
  assert.deepEqual(out.cells.map(item => [item.row, item.col, item.text, item.expect]), [[3, 3, 'לא הגיע קשר: התקשרתי (דנה, 2026-12-24)', '']]);
  assert.equal(out.app.length, 0);
  const again = plan({ ...base, state: out.next, changed, grid: table({ b: ['לוי בת אל', '', 'הורה', 'לא הגיע קשר: התקשרתי (דנה, 2026-12-24)', '', 'טיול משפחתי'] }) });
  assert.deepEqual([again.cells, again.app], [[], []]);
  const clash = plan({ ...base, changed, grid: table({ b: ['לוי בת אל', '', 'הורה', 'V', '', 'טיול משפחתי'] }) });
  assert.equal(clash.app[0].value.status, 'present');
  assert.equal(clash.cells.length, 0);
  assert.match(clash.report.conflicts[0].other, /התקשרתי/u);
});

test('a new day in the app opens a column in date order', () => {
  const out = plan({ ...settled(), changed: { s1: { '2026-12-22': { status: 'present', actions: [], note: '' } } } });
  assert.deepEqual(out.structure.map(item => [item.op, item.at, item.text]), [['column', 5, 'שלישי 22.12']]);
  assert.equal(out.appPending, true);
  assert.equal(structureRequests(7, out.structure).length, 2);
});

test('names: a new spelling in the file renames the pupil, a different person is a question', () => {
  const renamed = plan({ ...settled(), grid: table({ a: ['אבי כהן-רז', '', 'V', 'לא הגיע', '', 'Vמוצדק'] }) });
  assert.deepEqual(renamed.app.map(item => [item.op, item.firstName, item.lastName]), [['rename', 'אבי', 'כהן-רז']]);
  const replaced = plan({ ...settled(), grid: table({ a: ['דורון ים', '', 'V', 'לא הגיע', '', 'Vמוצדק'] }) });
  assert.equal(replaced.app.filter(item => item.op === 'rename').length, 0);
  assert.equal(replaced.report.questions[0].name, 'דורון ים');
  assert.deepEqual(replaced.report.missing.map(item => item.studentId), ['s1']);
  assert.equal(replaced.structure.length, 0);
  assert.deepEqual(splitName('לוי בתאל', { firstName: 'בת אל', lastName: 'לוי' }), { firstName: 'בתאל', lastName: 'לוי' });
  const app = settled(); app.roster.students[0].fullName = 'אבי כהן-רז';
  assert.deepEqual(plan(app).cells.map(item => [item.kind, item.text, item.expect]), [['name', 'אבי כהן-רז', 'אבי כהן']]);
});

test('sorting the table does not mix pupils up even though hidden row ids stay behind', () => {
  const base = settled();
  const grid = table(); [grid[2], grid[3]] = [grid[3], grid[2]];
  const out = plan({ ...base, grid });
  assert.deepEqual([out.app, out.cells], [[], []]);
  assert.deepEqual(out.meta.map(item => [item.row, item.studentId]), [[2, 's2'], [3, 's1']]);
});

test('placement moves in both directions', () => {
  const both = { ...classMap, 'יא דנה': 'c11' };
  const base = plan({ classMap: both });
  const inApp = roster(); inApp.legends.f9.push(base.app.find(item => item.op === 'legendAdd').item); inApp.legends.f11.push(base.app.find(item => item.op === 'legendAdd').item);
  inApp.students[0].classId = 'c11';
  assert.deepEqual(plan({ classMap: both, state: base.next, roster: inApp }).structure.map(item => [item.op, item.from, item.to]), [['moveRow', 2, 6]]);
  const grid = table(); const [row] = grid.splice(2, 1); grid.splice(5, 0, row);
  const inFile = roster(); inFile.legends = inApp.legends;
  assert.deepEqual(plan({ classMap: both, state: base.next, roster: inFile, grid }).app.map(item => [item.op, item.studentId, item.classId]), [['transfer', 's1', 'c11']]);
});

test('clearing many cells at once waits for the principal; formulas are never touched', () => {
  const base = settled();
  for (let day = 1; day <= 28; day += 1) base.state.cells.s1[`2026-11-${String(day).padStart(2, '0')}`] = 'V';
  const grid = table(); 
  for (let day = 28; day >= 1; day -= 1) grid[0].push(`${day}.11`);
  const held = plan({ ...base, grid });
  assert.equal(held.report.hold, 28); assert.equal(held.app.length, 0); assert.equal(held.next.cells.s1['2026-11-05'], 'V');
  assert.equal(plan({ ...base, grid, allowClear: true }).app.length, 28);
  const formula = plan({ ...settled(), changed: { s1: { '2026-12-24': { status: 'absent', actions: [], note: '' } } }, grid: table({ a: ['אבי כהן', '', '=A1', 'לא הגיע', '', 'Vמוצדק'] }) });
  assert.deepEqual([formula.app, formula.cells], [[], []]);
});

test('an approved match links a differently written name, and "new" creates a pupil', () => {
  const rows = parseTracker(table({ a: ['אברהם כהן', '', 'V'] }), { startYear: 2026, classMap }).rows;
  const { questions } = linkRows({ rows, roster: roster() });
  assert.equal(questions[0].options[0].id, 's1');
  assert.equal(linkRows({ rows, roster: roster(), answers: { [questions[0].key]: 's1' } }).links.get(2), 's1');
  assert.equal(linkRows({ rows, roster: roster(), answers: { [questions[0].key]: 'new' } }).create.length, 1);
  assert.deepEqual(emptyAttendanceState().rows, {});
});

// ---- Gantt ----
const gantt = (over = {}) => [
  ['', 'א', 'ב'], ['תאריך', '20/12/2026', '21/12/2026'], ['כללי', over.general || 'חנוכה\nטקס', ''], ["ט'"], ['י״א ', '', over.exam ?? 'מתכונת'], ['[ריק]'], ['צוות', over.staff ?? '', 'ישיבת צוות'],
];
const event = (id, title, date, extra = {}) => ({ id, title, date, category: 'כללי', visibleTo: 'all', audience: null, ...extra });
const applied = out => { const items = { ...out.next.items }; out.app.forEach((item, index) => { if (item.op === 'eventCreate') items[`n${index}`] = item.line; }); return items; };

test('gantt: first run joins equal events, creates the rest on both sides', () => {
  const out = planGantt({ grid: gantt(), today: '2026-12-20', events: [event('e1', 'טקס', '2026-12-20'), event('e2', 'טיול', '2026-12-21', { audience: { grade: 'ט׳' } }), event('e3', 'אישי', '2026-12-21', { visibleTo: ['t1'] }), event('h', 'חג', '2026-12-21', { _holidaySync: true })] });
  assert.deepEqual(out.app.map(item => [item.op, item.fields.title, item.fields.driveRow]), [['eventCreate', 'חנוכה', 'general'], ['eventCreate', 'מתכונת', 'יא'], ['eventCreate', 'ישיבת צוות', 'staff']]);
  assert.equal(out.app[1].fields.audience.grade, 'י״א');
  assert.equal(out.app[1].fields.month, 11);
  assert.deepEqual(out.cells.map(item => [item.row, item.col, item.text]), [[3, 2, 'טיול']]);
  assert.equal(eventRow({ category: 'צוות' }), 'staff');
  assert.equal(eventRow({ category: 'צוות', driveRow: 'general', driveCategory: 'כללי' }), 'staff');
});

test('gantt: moves, new wording and deletions go both ways', () => {
  const state = { items: { e1: { text: 'חנוכה', date: '2026-12-20', row: 'general' }, e2: { text: 'טקס', date: '2026-12-20', row: 'general' }, e3: { text: 'מתכונת', date: '2026-12-21', row: 'יא' }, e4: { text: 'ישיבת צוות', date: '2026-12-21', row: 'staff' } } };
  const events = [event('e1', 'חנוכה', '2026-12-20'), event('e2', 'טקס', '2026-12-20'), event('e3', 'מתכונת', '2026-12-21', { audience: { grade: 'י״א' } }), event('e4', 'ישיבת צוות', '2026-12-21', { driveRow: 'staff' })];
  const calm = planGantt({ grid: gantt(), today: '2026-12-20', state, events });
  assert.deepEqual([calm.app, calm.cells], [[], []]);
  const moved = planGantt({ grid: gantt({ general: 'חנוכה', staff: 'טקס' }), today: '2026-12-20', state, events });
  assert.deepEqual(moved.app.map(item => [item.op, item.id, item.only]), [['eventUpdate', 'e2', ['category', 'audience', 'driveRow', 'driveCategory']]]);
  const worded = planGantt({ grid: gantt({ exam: 'מתכונת במתמטיקה' }), today: '2026-12-20', state, events });
  assert.deepEqual(worded.app.map(item => [item.op, item.id, item.only, item.fields.title]), [['eventUpdate', 'e3', ['title'], 'מתכונת במתמטיקה']]);
  const gone = planGantt({ grid: gantt({ exam: '' }), today: '2026-12-20', state, events });
  assert.deepEqual(gone.app, [{ op: 'eventArchive', id: 'e3' }]);
  const inApp = planGantt({ grid: gantt(), today: '2026-12-20', state, events: [{ ...events[0], title: 'חנוכה בבית הספר' }, { ...events[1], date: '2026-12-21' }, events[2]] });
  assert.deepEqual(inApp.cells.map(item => [item.row, item.col, item.text]).sort(), [[2, 1, 'חנוכה בבית הספר'], [2, 2, 'טקס'], [6, 2, '']]);
  assert.deepEqual(applied(inApp).e2, { text: 'טקס', date: '2026-12-21', row: 'general' });
});

test('gantt: a merged-over cell is never written, and mass deletion waits', () => {
  const merges = [{ startRowIndex: 2, endRowIndex: 4, startColumnIndex: 2, endColumnIndex: 3 }];
  assert.equal(parseGantt(gantt(), merges).get('2026-12-21|ט').locked, true);
  const out = planGantt({ grid: gantt(), merges, today: '2026-12-20', events: [event('e2', 'טיול', '2026-12-21', { audience: { grade: 'ט׳' } })] });
  assert.equal(out.cells.length, 0); assert.match(out.report.notes[0], /2026-12-21/u);
  const items = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`x${index}`, { text: `אירוע ${index}`, date: '2026-12-21', row: 'ט' }]));
  const events = Object.keys(items).map(id => event(id, items[id].text, '2026-12-21', { audience: { grade: 'ט׳' } }));
  const held = planGantt({ grid: gantt(), today: '2026-12-20', state: { items }, events });
  assert.equal(held.report.hold, 12); assert.equal(held.app.filter(item => item.op === 'eventArchive').length, 0);
  assert.equal(planGantt({ grid: gantt(), today: '2026-12-20', state: { items }, events: [] }).report.hold, 12);
});

// ---- Grades ----
test('grades: only a column that matches one component is synced', () => {
  const grid = [['', '', 'לשון', '', 'אזרחות'], ['', '', 'מגן', 'גמר', 'הערות'], ['', 'אבי כהן', 80, '=C3*2', 'ok'], ['', 'לוי בת אל', '', 90, '']];
  const merges = [{ startRowIndex: 0, endRowIndex: 1, startColumnIndex: 2, endColumnIndex: 4 }];
  const subjects = [{ id: 'heb', name: 'לשון', components: [{ id: 'm', name: 'מגן' }, { id: 'g', name: 'גמר' }] }];
  const { students } = roster();
  const parsed = parseGradeTab(grid, merges, students);
  assert.deepEqual(matchColumns(parsed.columns, subjects).map(item => [item.col, item.componentId]), [[2, 'm'], [3, 'g']]);
  const out = planGrades({ grid, merges, students, subjects, grades: { s2: { scores: { heb: { m: '71' } } } } });
  assert.deepEqual(out.app, [{ op: 'grades', studentId: 's1', scores: { heb: { m: '80' } } }, { op: 'grades', studentId: 's2', scores: { heb: { m: '71', g: '90' } } }]);
  assert.deepEqual(out.cells, [{ row: 3, col: 2, text: '71', expect: '' }]);
  assert.deepEqual(out.report.unmatched, ['אזרחות / הערות']);
});

test('links and Google errors become codes the screen can explain', () => {
  assert.equal(spreadsheetId('https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwxyz/edit#gid=0'), 'abcdefghijklmnopqrstuvwxyz');
  assert.equal(spreadsheetId('nope'), '');
  assert.equal(sheetsError(403, { error: { message: 'Google Sheets API has not been used in project 1 before' } }), 'sheets-api-disabled');
  assert.equal(sheetsError(400, { error: { message: 'This operation is not supported for this document' } }), 'sheet-not-native');
  assert.equal(sheetsError(403, {}), 'sheet-no-access');
});

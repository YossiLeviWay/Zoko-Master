import assert from 'node:assert/strict';
import test from 'node:test';
import { pingSync, runNow, saveSync, syncStatus } from '../../worker/src/driveSync/api.js';
import { paths, syncSchool } from '../../worker/src/driveSync/run.js';
import { handleRoutines, messagePrincipal, periodOf } from '../../worker/src/routines.js';

const NOW = Date.parse('2026-12-24T09:00:00Z');
const FILE = 'sheet_abcdefghijklmnopqrst';

// Firestore in memory: whole documents by path, with the same conditions the real one enforces.
function memoryStore(seed = {}) {
  const docs = new Map(Object.entries(seed).map(([path, value]) => [path, { ...value, _updateTime: '0' }]));
  let tick = 0;
  const clock = { now: NOW };
  const view = path => { const value = docs.get(path); return value ? { id: path.split('/').pop(), ...structuredClone(value) } : null; };
  return {
    docs, clock, writes: 0,
    async get(path) { return view(path); },
    async query(path, filters = []) {
      return [...docs.keys()].filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(view).filter(row => filters.every(([field, op, value]) => {
        const own = row[field]; const wanted = value instanceof Date ? value.toISOString() : value;
        if (own === undefined) return false;
        return { EQUAL: own === wanted, GREATER_THAN: own > wanted, GREATER_THAN_OR_EQUAL: own >= wanted, LESS_THAN: own < wanted, ARRAY_CONTAINS: Array.isArray(own) && own.includes(wanted) }[op];
      }));
    },
    async many(list) { return new Map(list.map(path => [path, view(path)]).filter(([, value]) => value)); },
    async commit(writes) {
      for (const { path, expect } of writes) if (expect !== undefined && (expect ? docs.get(path)?._updateTime !== expect : docs.has(path))) throw new Error('sync-write-conflict');
      for (const { path, fields, merge, stamps } of writes) {
        this.writes += 1; tick += 1;
        docs.set(path, { ...(merge ? docs.get(path) : {}), ...structuredClone(fields), ...Object.fromEntries((stamps || []).map(key => [key, new Date(clock.now).toISOString()])), _updateTime: String(tick) });
      }
    },
    write: (path, fields, options = {}) => ({ path, fields, ...options }),
  };
}

function memorySheets(tabs) {
  const calls = { writes: 0, changes: [] };
  const meta = {};
  return {
    tabs, calls,
    async info() { return { title: 'קובץ', tabs: Object.keys(tabs).map((title, id) => ({ id, title, hidden: false, merges: [] })) }; },
    async grid(_id, tab) { if (!tabs[tab]) throw new Error('sheet-tab-missing'); return structuredClone(tabs[tab]); },
    async write(_id, tab, cells) { for (const cell of cells) { calls.writes += 1; while (tabs[tab][cell.row].length <= cell.col) tabs[tab][cell.row].push(''); tabs[tab][cell.row][cell.col] = cell.value ?? cell.text; } },
    async change(_id, requests) {
      const grid = Object.values(tabs)[0];
      calls.changes.push(...requests.map(item => Object.keys(item)[0]));
      for (const item of requests) {
        const range = item.insertDimension?.range;
        if (range?.dimension === 'COLUMNS') for (const row of grid) if (row.length > range.startIndex) row.splice(range.startIndex, 0, '');
        if (range?.dimension === 'ROWS') grid.splice(range.startIndex, 0, []);
        if (item.updateCells) { const { rowIndex, columnIndex } = item.updateCells.start; grid[rowIndex][columnIndex] = item.updateCells.rows[0].values[0].userEnteredValue.stringValue; }
        if (item.moveDimension) { const { source, destinationIndex } = item.moveDimension; const [row] = grid.splice(source.startIndex, 1); grid.splice(destinationIndex > source.startIndex ? destinationIndex - 1 : destinationIndex, 0, row); }
        if (item.createDeveloperMetadata) { const data = item.createDeveloperMetadata.developerMetadata; meta[data.location.dimensionRange.startIndex] = data.metadataValue; }
      }
      return { replies: [] };
    },
    async rowMeta() { return { rows: { ...meta }, ids: {} }; },
  };
}

const student = (id, firstName, lastName, classId) => [`students_s1/${id}`, { firstName, lastName, fullName: `${firstName} ${lastName}`, classId, status: 'active', currentEnrollmentId: `${id}__year_2026_2027`, updatedAt: '2026-09-01T00:00:00.000Z' }];
const school = () => memoryStore(Object.fromEntries([
  ['classes_s1/c9', { name: 'ט מבואות', gradeLevel: 'ט׳', academicYearId: 'year_2026_2027', academicYear: '2026-2027', teacherId: 't1', status: 'active' }],
  student('p1', 'אבי', 'כהן', 'c9'), student('p2', 'נעה', 'לוי', 'c9'), student('p3', 'רון', 'גל', 'c9'),
  ['schools/s1/files/f9', { fileType: 'attendance', classId: 'c9', status: 'active', dateRange: { start: '2026-09-01', end: '2027-06-20' } }],
  ['schools/s1/files/f9/attendanceLegend/present', { label: 'נוכחות', shortCode: '✓', type: 'status', attendanceEffect: 'present', active: true }],
  ['schools/s1/files/f9/attendanceLegend/absent', { label: 'לא הגיע', shortCode: 'ל', type: 'status', attendanceEffect: 'absent', active: true }],
  ['schools/s1/files/f9/attendanceRecords/p2__2026-12-23', { studentId: 'p2', classId: 'c9', fileId: 'f9', dateKey: '2026-12-23', primaryStatusId: 'absent', actionIds: [], note: '', updatedAt: '2026-12-23T08:00:00.000Z' }],
  ['users/t1', { fullName: 'דנה', schoolId: 's1', role: 'editor' }], ['users/m1', { fullName: 'מנהלת', schoolId: 's1', role: 'principal' }], ['users/t2', { fullName: 'אורי', schoolId: 's1', role: 'editor' }],
]));
const table = () => ({ 'מעקב יומי': [['תשפ"ז', 'אחוז', 'חמישי 24.12', 'רביעי 23.12'], ['ט מבואות'], ['אבי כהן', '=1/2', 'V', ''], ['לוי נעה', '', '', ''], [], ['מקרא טבלה:'], ['V - נוכחות'], ['לא הגיע']] });
const record = (store, id) => store.docs.get(`schools/s1/files/f9/attendanceRecords/${id}`);

async function connected() {
  const store = school();
  const sheets = memorySheets(table());
  const tools = { store, sheets, schoolId: 's1' };
  await saveSync({ ...tools, now: NOW, body: { kind: 'attendance', sheet: `https://docs.google.com/spreadsheets/d/${FILE}/edit`, classes: { 'ט מבואות': 'c9' }, mode: 'preview' } });
  return tools;
}

test('nothing runs until the principal connects a file, and "on" needs a trial run first', async () => {
  const tools = await connected();
  assert.deepEqual(await syncSchool({ ...tools, now: NOW }), { ran: [] });
  await assert.rejects(saveSync({ ...tools, now: NOW, body: { kind: 'attendance', mode: 'on' } }), /preview-first/u);
  const before = structuredClone(tools.sheets.tabs);
  await runNow({ ...tools, now: NOW, kind: 'attendance' });
  assert.deepEqual(tools.sheets.tabs, before);
  assert.equal(record(tools.store, 'p1__2026-12-24'), undefined);
  const { attendance } = await syncStatus({ ...tools, account: 'svc' });
  assert.equal(attendance.report.toApp, 1);
  assert.equal(attendance.report.toSheet, 1);
  assert.deepEqual(attendance.report.appOnly, ['רון גל']);
});

test('switched on: both sides meet, the tab is backed up, and later changes travel each way', async () => {
  const tools = await connected();
  const { store, sheets } = tools;
  await runNow({ ...tools, now: NOW, kind: 'attendance' });
  await saveSync({ ...tools, now: NOW, body: { kind: 'attendance', mode: 'on' } });
  assert.equal(sheets.calls.changes[0], 'duplicateSheet');
  await assert.rejects(saveSync({ ...tools, now: NOW, body: { kind: 'attendance', classes: { x: 'c9' } } }), /stop-first/u);
  await syncSchool({ ...tools, now: NOW });
  assert.equal(record(store, 'p1__2026-12-24').primaryStatusId, 'present');
  assert.ok(store.docs.has('schools/s1/files/f9/attendanceDays/2026-12-24'));
  const grid = sheets.tabs['מעקב יומי'];
  assert.equal(grid[3][3], 'לא הגיע');
  assert.equal(grid[2][1], '=1/2');
  assert.equal(grid[4][0], 'רון גל');

  await syncSchool({ ...tools, now: NOW + 60000 });
  const calm = store.writes;
  for (let minute = 2; minute < 9; minute += 1) await syncSchool({ ...tools, now: NOW + minute * 60000 });
  assert.equal(store.writes, calm);

  // A teacher writes in the file.
  grid[4][2] = 'לא הגיע - חולה';
  await syncSchool({ ...tools, now: NOW + 9 * 60000 });
  assert.deepEqual([record(store, 'p3__2026-12-24').primaryStatusId, record(store, 'p3__2026-12-24').note], ['absent', 'חולה']);

  // Someone marks in the app, on a day the file does not have yet.
  store.clock.now = NOW + 10 * 60000;
  await store.commit([store.write('schools/s1/files/f9/attendanceRecords/p1__2026-12-22', { studentId: 'p1', classId: 'c9', fileId: 'f9', dateKey: '2026-12-22', primaryStatusId: 'present', actionIds: [], note: '' }, { stamps: ['updatedAt'] })]);
  await pingSync({ ...tools, now: NOW + 10 * 60000 + 1000 });
  assert.equal(grid[0][4], 'שלישי 22.12');
  assert.equal(grid[2][4], 'V');
  assert.equal([...store.docs.keys()].filter(key => key.startsWith('driveSync/s1/log/')).length > 0, true);
});

test('a file that cannot be read leaves everything as it was and says why', async () => {
  const tools = await connected();
  await runNow({ ...tools, now: NOW, kind: 'attendance' });
  await saveSync({ ...tools, now: NOW, body: { kind: 'attendance', mode: 'on' } });
  tools.sheets.grid = async () => { throw new Error('sheet-no-access'); };
  const { ran } = await syncSchool({ ...tools, now: NOW });
  assert.deepEqual(ran, [{ kind: 'attendance', error: 'sheet-no-access' }]);
  assert.equal(tools.store.docs.get(paths.status('s1')).attendance.error, 'sheet-no-access');
  assert.equal(tools.store.docs.get(paths.status('s1')).lockUntil, 0);
});

test('two runs never overlap', async () => {
  const tools = await connected();
  await tools.store.commit([tools.store.write(paths.status('s1'), { lockUntil: NOW + 60000 }, { merge: true })]);
  assert.equal((await runNow({ ...tools, now: NOW, kind: 'attendance' })).busy, true);
});

test('gantt: a line from the file becomes an event once, and an app event is written to its cell', async () => {
  const store = school();
  const sheets = memorySheets({ 'גיליון1': [['תאריך', '27/12/2026', '28/12/2026'], ['כללי', 'טקס', ''], ['ט׳']] });
  const tools = { store, sheets, schoolId: 's1' };
  await store.commit([store.write('events_s1/e1', { title: 'טיול', date: '2026-12-28', category: 'כללי', visibleTo: 'all', audience: { grade: 'ט׳' } })]);
  await saveSync({ ...tools, now: NOW, body: { kind: 'gantt', sheet: FILE, mode: 'preview' } });
  await runNow({ ...tools, now: NOW, kind: 'gantt' });
  await saveSync({ ...tools, now: NOW, body: { kind: 'gantt', mode: 'on' } });
  await syncSchool({ ...tools, now: NOW });
  await syncSchool({ ...tools, now: NOW + 60000 });
  await syncSchool({ ...tools, now: NOW + 3 * 3600000 });
  const events = (await store.query('events_s1')).filter(item => item.id !== 'e1');
  assert.deepEqual(events.map(item => [item.title, item.date, item.month]), [['טקס', '2026-12-27', 11]]);
  assert.equal(sheets.tabs['גיליון1'][2][2], 'טיול');
  sheets.tabs['גיליון1'][1][1] = '';
  await syncSchool({ ...tools, now: NOW + 3 * 3600000 + 60000 });
  assert.equal(store.docs.get(`events_s1/${events[0].id}`).status, 'archived');
});

// ---- Questions to staff ----
const principal = { uid: 'm1', fullName: 'מנהלת', manager: true, role: 'principal' };
const teacher = { uid: 't1', fullName: 'דנה', manager: false, role: 'editor' };

test('a question goes to homeroom teachers, "yes" records the contact, and the principal sees who answered', async () => {
  const store = school();
  const ask = (actor, body, today = '2026-12-24') => handleRoutines({ store, schoolId: 's1', actor, held: {}, body, today, now: NOW });
  await assert.rejects(ask(teacher, { action: 'save', title: 'התקשרת?' }), /permission-denied/u);
  const { id, people } = await ask(principal, { action: 'save', title: 'התקשרת לתלמידים שחסרו אתמול?', contact: true });
  assert.equal(people, 1);
  assert.equal((await ask(principal, { action: 'save', title: 'התקשרת לתלמידים שחסרו אתמול?' })).repeated, true);
  assert.equal((await ask(teacher, { action: 'mine' })).open.length, 1);
  assert.equal((await ask({ ...teacher, uid: 't2' }, { action: 'mine' })).open.length, 0);
  await assert.rejects(ask({ ...teacher, uid: 't2' }, { action: 'answer', id, status: 'yes' }), /permission-denied/u);
  assert.equal((await ask(teacher, { action: 'answer', id, status: 'yes' })).recorded, 1);
  assert.match(record(store, 'p2__2026-12-23').note, /^קשר: התקשרתי \(דנה/u);
  assert.equal(record(store, 'p2__2026-12-23').primaryStatusId, 'absent');
  assert.equal((await ask(teacher, { action: 'mine' })).open.length, 0);
  const { board } = await ask(principal, { action: 'board' });
  assert.deepEqual([board[0].answered, board[0].people[0].status], [1, 'yes']);
  assert.equal((await ask(teacher, { action: 'mine' }, '2026-12-27')).open.length, 1);
  assert.equal((await ask(teacher, { action: 'mine' }, '2026-12-25')).open.length, 0);
});

test('a weekly question opens on its day and stays until Thursday', () => {
  const weekly = { every: 'week', weekday: 2 };
  assert.deepEqual(['2026-12-20', '2026-12-22', '2026-12-24', '2026-12-25'].map(day => periodOf(weekly, day)), ['', '2026-12-22', '2026-12-22', '']);
});

test('a message to the principal opens one conversation and continues it', async () => {
  const store = school();
  await messagePrincipal({ store, schoolId: 's1', actor: teacher, body: { text: 'צריך לדבר' }, now: NOW });
  await messagePrincipal({ store, schoolId: 's1', actor: teacher, body: { text: 'עדכון' }, now: NOW + 1000 });
  const conversations = await store.query('conversations');
  assert.equal(conversations.length, 1);
  assert.deepEqual([conversations[0].unreadBy, conversations[0].lastMessage], [['m1'], 'עדכון']);
  await assert.rejects(messagePrincipal({ store, schoolId: 's1', actor: principal, body: { text: 'שלום' } }), /self-message/u);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { checksFor, handleRoleMap, hasPhrase, mapText, normalizeMap, whoFor } from '../../worker/src/roleMap.js';
import { greetingQueue, hello, topicOf } from '../../src/utils/zokiGreeting.js';
import { suggestOwner } from '../../src/services/zokiOwnerSuggestion.js';

function memoryStore(seed) {
  const docs = new Map(Object.entries(seed));
  let tick = 0;
  const view = path => (docs.has(path) ? { id: path.split('/').pop(), ...docs.get(path) } : null);
  return {
    docs,
    get: async path => view(path),
    query: async (path, filters = []) => [...docs.keys()].filter(key => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')).map(view)
      .filter(row => filters.every(([field, op, value]) => (op === 'EQUAL' ? row[field] === value : (row[field] || []).includes(value)))),
    many: async paths => new Map(paths.map(path => [path, view(path)]).filter(([, value]) => value)),
    write: (path, fields, options = {}) => ({ path, fields, ...options }),
    commit: async writes => {
      for (const { path, expect } of writes) if (expect !== undefined && (docs.get(path)?._updateTime ?? null) !== expect) throw new Error('sync-write-conflict');
      for (const { path, fields } of writes) docs.set(path, { ...fields, _updateTime: String(tick += 1) });
    },
  };
}
const TODAY = '2026-12-28';
const seed = () => memoryStore({
  'users/boss': { fullName: 'מנהל', schoolId: 's1' },
  'users/ina': { fullName: 'אינה', schoolId: 's1', jobTitle: 'רכזת שילוב' },
  'users/yael': { fullName: 'יעל', schoolIds: ['s1'], jobTitlesBySchool: { s1: 'מורה' } },
  'users/gone': { fullName: 'עזב', schoolId: 's1', accountStatus: 'disabled' },
  'classes_s1/k1': { name: 'ט׳1', teacherId: 'yael' },
});
const boss = { uid: 'boss', manager: true };
const ask = (store, actor, body, today = TODAY) => handleRoleMap({ store, schoolId: 's1', actor, body, today });

test('the principal is asked role by role, with a suggestion from the job title, until every role has an answer', async () => {
  const store = seed();
  const open = await ask(store, boss, { action: 'open' });
  assert.deepEqual(open.missing.slice(0, 4).map(item => item.roleId), ['learning_function_specialist', 'inclusion_coordinator', 'counselor', 'secretary']);
  assert.equal(open.missing.find(item => item.roleId === 'inclusion_coordinator').suggested, 'ina');
  assert.equal(open.missing.find(item => item.roleId === 'counselor').suggested, '');
  assert.ok(!open.staff.some(item => item.id === 'gone'));
  await ask(store, boss, { action: 'role', roleId: 'inclusion_coordinator', userIds: ['ina'] });
  const after = await ask(store, boss, { action: 'role', roleId: 'counselor', none: true });
  assert.ok(!after.missing.some(item => ['inclusion_coordinator', 'counselor'].includes(item.roleId)));
  // A holder who left the school makes the role open again.
  store.docs.get('users/ina').accountStatus = 'disabled';
  assert.ok((await ask(store, boss, { action: 'open' })).missing.some(item => item.roleId === 'inclusion_coordinator'));
});

test('only the principal writes the map, and only with people of the school', async () => {
  const store = seed();
  for (const body of [{ action: 'role', roleId: 'counselor', userIds: ['yael'] }, { action: 'topic', phrase: 'סל שילוב', userId: 'yael' }, { action: 'assigned', taskId: 't', userId: 'ina' }]) {
    await assert.rejects(ask(store, { uid: 'yael', manager: false }, body), /permission-denied/);
  }
  await assert.rejects(ask(store, boss, { action: 'role', roleId: 'counselor', userIds: ['stranger'] }), /invalid-argument/);
  await assert.rejects(ask(store, boss, { action: 'role', roleId: 'king', userIds: ['yael'] }), /invalid-argument/);
  const seen = await ask(store, { uid: 'yael', manager: false }, { action: 'open' });
  assert.deepEqual(seen, { manager: false, checks: [] });
});

test('each holder is asked about their own role only, and a done answer closes it for the period', async () => {
  const store = seed();
  await ask(store, boss, { action: 'role', roleId: 'counselor', userIds: ['yael'] });
  const yael = { uid: 'yael', manager: false };
  const { checks } = await ask(store, yael, { action: 'open' });
  assert.deepEqual(checks.map(item => item.cadence), ['weekly', 'monthly']);
  assert.ok(checks.every(item => item.roleId === 'counselor'));
  await ask(store, yael, { action: 'check', id: checks[0].id, status: 'no' });
  assert.equal((await ask(store, yael, { action: 'open' })).checks.length, 2);
  await ask(store, yael, { action: 'check', id: checks[0].id, status: 'yes' });
  assert.equal((await ask(store, yael, { action: 'open' })).checks.length, 1);
  assert.equal((await ask(store, yael, { action: 'open' }, '2027-01-04')).checks.length, 1);
  await assert.rejects(ask(store, { uid: 'ina' }, { action: 'check', id: checks[0].id, status: 'yes' }), /invalid-argument/);
  assert.deepEqual(checksFor(['counselor'], '2027-01-04').map(item => item.period), ['2027-01-03']);
});

test('a task finds its person by role, by a taught topic and by class; an unknown one is not guessed', () => {
  const map = normalizeMap({ roles: { inclusion_coordinator: { people: [{ uid: 'ina', name: 'אינה' }] } }, topics: [{ phrase: 'הזמנת ציוד', uid: 'yael', name: 'יעל' }] });
  const classes = [{ name: 'ט׳1', teacherId: 'yael', teacherName: 'יעל' }];
  assert.equal(whoFor('להגיש דוח לסל שילוב', map).people[0].uid, 'ina');
  assert.equal(whoFor('הזמנת ציוד לסדנה', map).people[0].uid, 'yael');
  assert.equal(whoFor('שיחה עם הורי ט׳1', map, classes).people[0].uid, 'yael');
  assert.deepEqual(whoFor('פגישה עם היועצת', map), { people: [], reason: 'יועץ/ת חינוכי/ת', roleId: 'counselor' });
  assert.equal(whoFor('לקנות כיבוד', map, classes), null);
  assert.equal(hasPhrase('והשילוב', 'שילוב'), true);
  assert.equal(hasPhrase('ישיבה', 'שיבה'), false);
});

test('the model hears who holds each role; topics stay in the principal’s turn', () => {
  const map = normalizeMap({ roles: { counselor: { people: [{ uid: 'yael', name: 'יעל' }] } }, topics: [{ phrase: 'הסעות', uid: 'ina', name: 'אינה' }] });
  assert.match(mapText(map, { uid: 'boss', manager: true }), /יעל[\s\S]*הסעות: אינה[\s\S]*אל תנחש/u);
  const own = mapText(map, { uid: 'yael' });
  assert.match(own, /התפקיד של מי שמולך: יועץ/u);
  assert.doesNotMatch(own, /הסעות/u);
  assert.equal(mapText(normalizeMap(null), { uid: 'x' }), '');
});

test('the opening questions follow the person: own due tasks, own duties, and for the principal the gaps', () => {
  const task = (id, extra) => ({ id, title: 'דוח סל שילוב', status: 'todo', dueDate: '', assigneeIds: [], _source: 'organization', ...extra });
  const tasks = [task('late', { dueDate: '2026-12-20', assigneeIds: ['yael'] }), task('other', { dueDate: TODAY, assigneeIds: ['ina'] }), task('done', { dueDate: TODAY, assigneeIds: ['yael'], status: 'done' }), task('loose')];
  const base = { tasks, today: TODAY };
  const check = { id: 'counselor__0', roleId: 'counselor', label: 'יועצת', title: 'מעקב', cadence: 'weekly' };
  assert.deepEqual(greetingQueue({ ...base, uid: 'yael', data: { manager: false, checks: [check] } }).queue.map(item => item.key), ['task_late', 'check_counselor__0']);
  const data = { manager: true, checks: [], staff: [{ id: 'ina', name: 'אינה' }], classes: [], missing: [{ roleId: 'counselor' }, { roleId: 'secretary' }, { roleId: 'a' }, { roleId: 'b' }],
    map: normalizeMap({ roles: { inclusion_coordinator: { people: [{ uid: 'ina', name: 'אינה' }] } } }) };
  const first = greetingQueue({ ...base, uid: 'boss', data });
  assert.deepEqual(first.queue.map(item => item.key), ['role_counselor', 'role_secretary', 'role_a', 'role_b', 'who_loose']);
  assert.equal(first.queue.at(-1).people[0].uid, 'ina');
  assert.equal(first.total, 5);
  const missing = Array.from({ length: 9 }, (_, index) => ({ roleId: `r${index}` }));
  const fiveDone = ['r0', 'r1', 'r2', 'r3', 'r4'].map(id => `role_${id}`);
  const paused = greetingQueue({ ...base, uid: 'boss', data: { ...data, missing }, handled: new Set(fiveDone) }).queue;
  assert.deepEqual(paused.map(item => item.key), ['who_loose', 'more']);
  assert.equal(greetingQueue({ ...base, uid: 'boss', data: { ...data, missing }, handled: new Set([...fiveDone, 'more', 'who_loose']) }).queue[0].key, 'role_r5');
  const created = greetingQueue({ ...base, uid: 'boss', data, created: ['loose'], handled: new Set(['role_counselor']) }).queue;
  assert.deepEqual([created[0].key, created[0].isNew, created[1].key], ['who_loose', true, 'role_secretary']);
});

test('Zoki prepares a task with its owner filled in, and never replaces one the principal named', async () => {
  const data = { staff: [{ id: 'ina' }], map: normalizeMap({ roles: { inclusion_coordinator: { people: [{ uid: 'ina', name: 'אינה' }] } } }), classes: [] };
  const run = input => suggestOwner('s1', { proposal: { tool: 'create_school_task', input }, labels: {} }, async () => data);
  const filled = await run({ title: 'טפסים לסל שילוב' });
  assert.equal(filled.proposal.input.assigneeId, 'ina');
  assert.match(filled.labels.ina, /אינה/u);
  assert.equal((await run({ title: 'סל שילוב', assigneeId: 'yael' })).proposal.input.assigneeId, 'yael');
  assert.equal((await run({ title: 'כיבוד לישיבה' })).proposal.input.assigneeId, undefined);
  assert.equal(topicOf('להכין הזמנת ציוד לסדנה עד 3.1'), 'הזמנת ציוד לסדנה');
  assert.equal(hello('יוסי לוי', 500), 'בוקר טוב, יוסי');
});

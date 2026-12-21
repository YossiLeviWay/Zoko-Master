import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOpenItems, contactNote, isQuiet, levelFor, normalizeActivity } from '../../src/utils/openItems.js';

const clock = { today: '2026-12-21', minutes: 11 * 60, weekday: 'Mon' };
const sheet = records => ({ fileId: 'f1', classId: 'c1', className: 'י״א 1', legend: [{ id: 'present', attendanceEffect: 'present' }, { id: 'absent', attendanceEffect: 'absent' }],
  members: [{ studentId: 's1', displayName: 'נועה כהן' }, { studentId: 's2', displayName: 'איתי לוי' }], records, totals: { s1: 9 } });

test('an absence stays open until contact is recorded, with the running total', () => {
  const open = buildOpenItems({ clock, sheets: [sheet([{ studentId: 's1', dateKey: '2026-12-21', primaryStatusId: 'absent' }])] });
  assert.equal(open.items[0].kind, 'absent');
  assert.match(open.items[0].title, /נועה כהן לא הגיע\/ה היום/u);
  assert.match(open.items[0].detail, /9 היעדרויות השנה/u);
  const closed = buildOpenItems({ clock, sheets: [sheet([{ studentId: 's1', dateKey: '2026-12-21', primaryStatusId: 'absent', note: contactNote('called', 'יוסי', clock.today) }])] });
  assert.equal(closed.items.length, 0);
});

test('an unfilled sheet after 10:00 is an item; tasks due or late follow; at most five', () => {
  const tasks = Array.from({ length: 7 }, (_, index) => ({ id: `t${index}`, title: `משימה ${index}`, dueDate: '2026-12-1' + index, status: 'todo' }));
  const result = buildOpenItems({ clock, tasks, sheets: [sheet([])] });
  assert.equal(result.items[0].kind, 'attendance_missing');
  assert.equal(result.items.length, 5);
  assert.equal(result.more, 3);
  assert.equal(buildOpenItems({ clock: { ...clock, minutes: 8 * 60 }, sheets: [sheet([])] }).items.length, 0);
});

test('escalation shows only absences older than the set days', () => {
  const records = [{ studentId: 's1', dateKey: '2026-12-21', primaryStatusId: 'absent' }, { studentId: 's2', dateKey: '2026-12-17', primaryStatusId: 'absent' }];
  const result = buildOpenItems({ clock, sheets: [sheet(records)], escalation: true, escalateDays: 2 });
  assert.deepEqual(result.items.map(item => item.studentId), ['s2']);
});

test('levels: a person override wins; quiet on Friday and after hours', () => {
  const settings = normalizeActivity({ schoolLevel: 2, userLevels: { u1: 0, bad$: 3 }, quietFrom: '16:00', quietTo: '07:30' });
  assert.equal(levelFor(settings, 'u1'), 0);
  assert.equal(levelFor(settings, 'u2'), 2);
  assert.equal(settings.userLevels.bad$, undefined);
  assert.equal(isQuiet(settings, { minutes: 17 * 60, weekday: 'Mon' }), true);
  assert.equal(isQuiet(settings, { minutes: 10 * 60, weekday: 'Mon' }), false);
  assert.equal(isQuiet(settings, { minutes: 10 * 60, weekday: 'Fri' }), true);
});

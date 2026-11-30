import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeStudentAttendance } from '../../src/services/studentAttendanceSummary.js';

test('the student card counts attendance for the year and for the last 30 days', () => {
  const legend = [{ id: 'p', label: 'נוכח', attendanceEffect: 'present' }, { id: 'a', label: 'חיסור', attendanceEffect: 'absent' }, { id: 'l', label: 'איחור', attendanceEffect: 'present' }];
  const records = [
    { dateKey: '2026-09-10', primaryStatusId: 'a' }, { dateKey: '2026-09-11', primaryStatusId: 'p' },
    { dateKey: '2026-11-20', primaryStatusId: 'p' }, { dateKey: '2026-11-22', primaryStatusId: 'a', note: 'מחלה' },
    { dateKey: '2026-11-23', primaryStatusId: 'l' }, { dateKey: '2026-11-24', primaryStatusId: '' },
    { dateKey: '2026-12-25', primaryStatusId: 'p' }, { dateKey: '2026-11-25', primaryStatusId: 'gone' },
  ];
  const summary = summarizeStudentAttendance(records, legend, '2026-11-30');
  assert.equal(summary.year.total, 6);
  assert.equal(summary.year.present, 3);
  assert.equal(summary.year.percent, 50);
  assert.equal(summary.recent.total, 4);
  assert.equal(summary.recent.percent, 50);
  assert.deepEqual(summary.notes, [{ dateKey: '2026-11-22', note: 'מחלה' }]);
  assert.equal(summary.lastDate, '2026-11-25');
  assert.ok(summary.year.statuses.some(item => item.label === 'סטטוס שהוסר מהמקרא'));
  assert.equal(summarizeStudentAttendance().year.percent, null);
});

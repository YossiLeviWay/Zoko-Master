import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceDateKey, findClass, isGroupAttendanceRequest, missingQuestion, parseGroupAttendance } from '../../src/utils/zokiGroupAttendance.js';
import { prepareZokiAction } from '../../src/utils/zokiActions.js';

const members = [
  { studentId: 's1', displayName: 'נועה כהן' },
  { studentId: 's2', displayName: 'איתי לוי' },
  { studentId: 's3', displayName: 'דניאל מזרחי' },
  { studentId: 's4', displayName: 'דניאל פרץ' },
  { studentId: 's5', displayName: 'מאיה אברהם' },
];
const map = result => Object.fromEntries(result.statuses);

test('recognizes a request to record attendance', () => {
  assert.equal(isGroupAttendanceRequest('רשום נוכחות לי״א 1'), true);
  assert.equal(isGroupAttendanceRequest('מה הנוכחות של נועה?'), false);
});

test('everyone present except the named pupils', () => {
  const result = parseGroupAttendance('רשום נוכחות לי״א 1, כולם הגיעו חוץ מנועה ואיתי', { members });
  assert.deepEqual(map(result), { s1: 'absent', s2: 'absent', s3: 'present', s4: 'present', s5: 'present' });
  assert.equal(result.missing.length, 0);
});

test('an except list that runs on after a comma', () => {
  const result = parseGroupAttendance('כולם נוכחים חוץ מנועה, איתי ומאיה', { members });
  assert.deepEqual(map(result), { s1: 'absent', s2: 'absent', s3: 'present', s4: 'present', s5: 'absent' });
});

test('asks about pupils who were not mentioned, and a shared first name needs the full name', () => {
  const first = parseGroupAttendance('נועה הגיעה, איתי לא הגיע, דניאל חולה', { members });
  assert.deepEqual(map(first), { s1: 'present', s2: 'absent' });
  assert.deepEqual(first.missing.map(item => item.studentId), ['s3', 's4', 's5']);
  assert.match(missingQuestion(first.missing), /^ומה עם דניאל מזרחי, דניאל פרץ, מאיה אברהם\?/u);
  const second = parseGroupAttendance('דניאל מזרחי חולה, השאר נוכחים', { members, previous: first });
  assert.deepEqual(map(second), { s1: 'present', s2: 'absent', s3: 'excused_illness', s4: 'present', s5: 'present' });
  assert.equal(second.missing.length, 0);
});

test('uses the sheet legend ids when the school renamed them', () => {
  const legend = [{ id: 'here', attendanceEffect: 'present' }, { id: 'gone', attendanceEffect: 'absent' }];
  const result = parseGroupAttendance('כולם הגיעו חוץ מנועה', { members, legend });
  assert.equal(map(result).s1, 'gone');
  assert.equal(map(result).s2, 'here');
});

test('finds the class by name or by homeroom teacher', () => {
  const classes = [{ id: 'c1', name: 'י״א 1' }, { id: 'c2', name: 'י״א 2', teacherId: 'u9' }];
  assert.equal(findClass('רשום נוכחות לי״א 1', classes).item.id, 'c1');
  assert.equal(findClass('רשום נוכחות, כולם הגיעו', classes, 'u9').item.id, 'c2');
  assert.equal(findClass('רשום נוכחות', classes, 'u1').error, 'none');
});

test('dates: today by default, yesterday and day/month when said', () => {
  const now = new Date('2026-12-21T08:00:00Z');
  assert.equal(attendanceDateKey('רשום נוכחות', now), '2026-12-21');
  assert.equal(attendanceDateKey('רשום נוכחות לאתמול', now), '2026-12-20');
  assert.equal(attendanceDateKey('נוכחות ל-17/12', now), '2026-12-17');
});

test('the card needs attendance_edit and lists what will be saved', () => {
  const proposal = { tool: 'mark_attendance_group', input: { fileId: 'f1', classId: 'c1', className: 'י״א 1', dateKey: '2026-12-21', entries: [{ studentId: 's1', statusId: 'absent', name: 'נועה כהן' }], groups: [{ label: 'לא הגיע', names: ['נועה כהן'] }] } };
  assert.equal(prepareZokiAction(proposal, { permissions: {} }).allowed, false);
  const card = prepareZokiAction(proposal, { permissions: { attendance_edit: true } });
  assert.equal(card.allowed, true);
  assert.equal(card.write, true);
  assert.ok(card.lines.some(line => line.includes('נועה כהן')));
});

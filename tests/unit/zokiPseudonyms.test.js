import test from 'node:test';
import assert from 'node:assert/strict';
import { createVeil, forgetVeil } from '../../src/services/zokiPseudonyms.js';
import { overviewText } from '../../src/services/zokiActionRunner.js';
import { V1_TOOLS, guardProposals } from '../../worker/src/zokiActionTools.js';

const legend = [{ id: 'p', label: 'נוכח', attendanceEffect: 'present' }, { id: 'a', label: 'חיסור', attendanceEffect: 'absent' }];
const data = {
  classId: 'c1',
  classes: [{ id: 'c1', name: 'י״א 1', gradeLevel: 'י״א', teacherId: 't1' }],
  staff: [{ id: 't1', fullName: 'שרון כהן' }],
  students: [{ id: 's1', fullName: 'נועה בן דוד', classId: 'c1' }, { id: 's2', fullName: 'נועה בן', classId: 'c1' }, { id: 's3', fullName: 'איתי לוי', classId: 'c2' }],
  legend,
  records: [
    { studentId: 's1', dateKey: '2026-11-20', primaryStatusId: 'a', note: 'התקשרה אמא 0501234567' }, { studentId: 's1', dateKey: '2026-11-21', primaryStatusId: 'p' },
    { studentId: 's2', dateKey: '2026-11-20', primaryStatusId: 'p' },
  ],
  grades: [{ studentId: 's1', calculated: { m: 48, e: null }, subjects: [{ id: 'm', name: 'מתמטיקה' }, { id: 'e', name: 'אנגלית' }] }],
};

test('no pupil name, phone or id number is left in what goes to the model, and names return on screen', () => {
  forgetVeil('school');
  const veil = createVeil('school', data.students.map(item => item.fullName));
  const classView = overviewText('class', { classId: 'c1' }, data, '2026-11-30');
  assert.deepEqual(classView.names.sort(), ['נועה בן', 'נועה בן דוד']);
  assert.match(classView.text, /נועה בן דוד: נוכחות שנה 50%.*ממוצע ציונים 48, נכשלים: מתמטיקה/u);
  const studentView = overviewText('student', { studentId: 's1' }, data, '2026-11-30');
  const outgoing = veil.hide(`${classView.text}\n${studentView.text}\nמה המצב של נועה  בן דוד? ת"ז 123456789`);
  for (const secret of ['נועה', 'בן דוד', 'איתי', '0501234567', '123456789']) assert.ok(!outgoing.includes(secret), secret);
  assert.match(outgoing, /תלמיד#1: נוכחות שנה 50%/u);
  assert.match(outgoing, /שרון כהן/u);
  const reply = `ל-${veil.tokenOf('נועה בן דוד')} יש ירידה בנוכחות, ו-${veil.tokenOf('נועה בן')} יציבה.`;
  assert.equal(veil.show(reply), 'ל-נועה בן דוד יש ירידה בנוכחות, ו-נועה בן יציבה.');
  assert.deepEqual(veil.showInput({ studentName: 'תלמיד#1', memberNames: ['תלמיד#2'], n: 3 }), { studentName: 'נועה בן דוד', memberNames: ['נועה בן'], n: 3 });
  assert.equal(veil.show('תלמיד#99'), 'תלמיד#99');
});

test('a staff picture counts open and late tasks, and the overview tools are browser reads', () => {
  const staffView = overviewText('staff', { userId: 't1' }, { person: { id: 't1', fullName: 'שרון כהן', jobTitle: 'מחנכת' }, classes: data.classes, teams: [{ name: 'צוות חברתי', memberIds: ['t1'] }],
    tasks: [{ title: 'טיול שנתי', dueDate: '2026-11-01', status: 'todo' }, { title: 'ישיבה', dueDate: '2026-12-10', status: 'todo' }, { title: 'נסגר', status: 'done' }] }, '2026-11-30');
  assert.match(staffView.text, /מחנכת[\s\S]*י״א 1[\s\S]*צוות חברתי[\s\S]*משימות פתוחות: 2, מהן באיחור: 1[\s\S]*טיול שנתי \(עד 2026-11-01, באיחור\)/u);
  for (const tool of ['student_overview', 'class_overview', 'staff_overview']) {
    assert.ok(V1_TOOLS[tool].client && V1_TOOLS[tool].write === false);
    assert.equal(guardProposals('מה המצב של תלמיד#1 בנוכחות?', [{ tool, input: {} }]).length, 1);
  }
});

test('a stand-in the model shortened to a bare number is still put back', async () => {
  const { createVeil } = await import('../../src/services/zokiPseudonyms.js');
  const veil = createVeil('short-form-school', ['דנה כהן', 'יואב לוי']);
  assert.equal(veil.show('חריגים: #2, תלמיד #1 וגם #9'), 'חריגים: יואב לוי, דנה כהן וגם #9');
});

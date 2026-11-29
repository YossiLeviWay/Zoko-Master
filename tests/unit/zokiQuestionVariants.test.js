// Many ways people phrase the same request about school data. Each must reach the right record.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveZokiProposal } from '../../src/services/zokiNameResolver.js';
import { guardProposals } from '../../worker/src/zokiActionTools.js';

const staff = [
  { id: 'dganit', label: 'דגנית בן חיים', data: {} },
  { id: 'sharon', label: 'שרון כהן', data: {} },
  { id: 'yaakov', label: 'יעקב לוי', data: {} },
  { id: 'yael', label: 'יעל לוי-כהן', data: {} },
];
const classes = [
  { id: 'c9', label: 'ט׳ מבואות', data: { gradeLevel: 'ט׳', teacherId: 'dganit' } },
  { id: 'c10', label: 'י׳ 1', data: { gradeLevel: 'י׳', teacherId: 'dganit' } },
  { id: 'c11', label: 'י״א 1', data: { gradeLevel: 'י״א', teacherId: 'sharon' } },
  { id: 'c12', label: 'י״ב 1', data: { gradeLevel: 'י״ב', teacherId: 'yaakov' } },
];
const tasks = [
  { id: 't1', label: 'טיול פתיחת שנה', data: {} },
  { id: 't2', label: 'גיוס תלמידים מט׳ וי׳', data: {} },
];
const teams = [{ id: 'tm1', label: 'צוות תכנון טיולים', data: {} }, { id: 'tm2', label: 'צוות חברתי', data: {} }];
const students = [{ id: 's1', label: 'נועה אברהם', data: { classId: 'c11' } }, { id: 's2', label: 'נועם אברהמי', data: { classId: 'c12' } }];
const loaders = { staff: async () => staff, classes: async () => classes, tasks: async () => tasks, teams: async () => teams, students: async () => students };
const resolve = (tool, input) => resolveZokiProposal({ tool, input }, { schoolId: 's' }, loaders);

test('a class is reached by every common way of naming it', async () => {
  const cases = {
    c9: ['ט׳ מבואות', 'ט מבואות', "ט' מבואות", 'מבואות', 'כיתה ט׳', 'כיתה ט', 'ט׳', 'הכיתה של דגנית בשכבה ט׳', 'ט׳ של דגנית', 'כיתת ט מבואות'],
    c10: ['י׳ 1', 'י 1', "י'1", 'כיתה י׳', 'י׳ של דגנית', 'כיתה י של דגנית בן חיים'],
    c11: ['י״א 1', 'יא 1', 'י"א 1', 'יא1', 'כיתה י״א', 'יא', 'הכיתה של שרון', 'כיתה של שרון כהן', 'הכיתה של המחנכת שרון', 'שרון'],
    c12: ['י״ב 1', 'יב 1', 'י"ב', 'יב', 'שכבת י״ב', 'הכיתה של יעקב', 'כיתת יעקב', 'כיתה של יעקב לוי'],
  };
  const failed = [];
  for (const [id, names] of Object.entries(cases)) {
    for (const name of names) {
      const result = await resolve('update_class', { className: name, gradeLevel: 'י׳' });
      if (result.proposal?.input.classId !== id) failed.push(`${name} → ${result.proposal?.input.classId || result.error}`);
    }
  }
  assert.deepEqual(failed, []);
});

test('a teacher with two classes is asked which one, never guessed', async () => {
  for (const name of ['הכיתה של דגנית', 'דגנית', 'כיתה של דגנית בן חיים']) {
    const result = await resolve('update_class', { className: name, gradeLevel: 'י׳' });
    assert.match(result.error || '', /כמה התאמות/u, name);
    assert.match(result.error, /ט׳ מבואות/u);
  }
});

test('a roster request works by class, by teacher and by whole grade', async () => {
  // A grade with one class may come back as that class or as the grade: both list the same pupils.
  const cases = [
    ['י״א 1', { classId: 'c11' }], ['הכיתה של שרון', { classId: 'c11' }], ['יב', { classId: 'c12' }],
    ['כיתה י״ב', { classId: 'c12' }], ['ט׳', { classId: 'c9' }], ['הכיתה של יעקב', { classId: 'c12' }],
  ];
  const failed = [];
  for (const [name, want] of cases) {
    const result = await resolve('list_class_students', { className: name });
    if (result.proposal?.input.classId !== want.classId && !(want.classId === 'c12' && result.proposal?.input.gradeLevel)) failed.push(`${name} → ${JSON.stringify(result.proposal?.input || result.error)}`);
  }
  const twoClasses = [...classes, { id: 'c12b', label: 'י״ב 2', data: { gradeLevel: 'י״ב', teacherId: 'yael' } }];
  for (const name of ['י״ב', 'יב', 'שכבת י״ב', 'כיתה י"ב']) {
    const result = await resolveZokiProposal({ tool: 'list_class_students', input: { className: name } }, { schoolId: 's' }, { ...loaders, classes: async () => twoClasses });
    if (!result.proposal?.input.gradeLevel || result.proposal.input.classId) failed.push(`grade ${name} → ${JSON.stringify(result.proposal?.input || result.error)}`);
  }
  const all = await resolve('list_class_students', {});
  assert.ok(all.proposal && !all.proposal.input.classId);
  assert.deepEqual(failed, []);
});

test('staff, teams, tasks and students are reached by partial and differently punctuated names', async () => {
  const cases = [
    ['set_task_assignee', { taskTitle: 'טיול פתיחת שנה', assigneeName: 'דגנית' }, 'assigneeId', 'dganit'],
    ['set_task_assignee', { taskTitle: 'הטיול של פתיחת השנה', assigneeName: 'בן חיים דגנית' }, 'assigneeId', 'dganit'],
    ['set_task_assignee', { taskTitle: 'טיול', assigneeName: 'יעל לוי כהן' }, 'assigneeId', 'yael'],
    ['set_task_assignee', { taskTitle: 'גיוס תלמידים', assigneeName: 'שרון' }, 'taskId', 't2'],
    ['set_task_assignee', { taskTitle: 'גיוס תלמידים מט וי', assigneeName: 'יעקב' }, 'taskId', 't2'],
    ['create_school_task', { title: 'בדיקה', teamName: 'תכנון טיולים' }, 'teamId', 'tm1'],
    ['create_school_task', { title: 'בדיקה', teamName: 'הצוות החברתי' }, 'teamId', 'tm2'],
    ['update_class', { className: 'יא', teacherName: 'יעקב לוי' }, 'teacherId', 'yaakov'],
    ['set_staff_role', { staffName: 'המורה שרון', role: 'editor' }, 'userId', 'sharon'],
  ];
  const failed = [];
  for (const [tool, input, key, want] of cases) {
    const result = await resolve(tool, input);
    if (result.proposal?.input[key] !== want) failed.push(`${JSON.stringify(input)} → ${result.proposal?.input[key] || result.error}`);
  }
  assert.deepEqual(failed, []);
  assert.match((await resolve('set_task_assignee', { taskTitle: 'טיול', assigneeName: 'לוי' })).error, /כמה התאמות/u);
  assert.match((await resolve('set_task_assignee', { taskTitle: 'טיול', assigneeName: 'משה' })).error, /לא מצאתי/u);
});

test('requests about data are let through in every phrasing, and chatter is not', () => {
  const read = [{ tool: 'list_class_students', input: {} }];
  const write = [{ tool: 'update_class', input: {} }];
  const reads = ['רשימה שמית לכיתה י״ב', 'מי לומד אצל שרון?', 'תראה לי את התלמידים של יא', 'כמה תלמידים יש בט׳', 'אילו כיתות יש בבית הספר', 'תן לי את רשימת התלמידים', 'מי המחנך של יב', 'הצג את שכבת י׳', 'איזה תלמידים יש לדגנית', 'תביא לי את הכיתה של יעקב', 'שמות התלמידים בבקשה', 'תלמידי י״א', 'מה הנוכחות של נועה השבוע', 'תפרט לי מי בכיתה', 'אפשר לקבל רשימה?', 'פרט את תלמידי השכבה'];
  const writes = ['תשנה את השכבה של הכיתה של יעקב לי״ב', 'שנה את המחנך של יא לשרון', 'תעדכן את שם הכיתה', 'דגנית היא המחנכת של ט׳, תסדר את זה', 'תגדיר את יעקב כמחנך יב', 'תחליף את המחנך של י׳', 'להעביר את הכיתה לשכבה ט׳', 'תקבע שרון מחנכת יא', 'צור כיתה חדשה בשם ט׳ 2', 'תוסיף משימה לדגנית', 'תפתח משימה חדשה', 'תמחק את המשימה', 'תשייך את הטיול ליעקב', 'בבקשה לעדכן שכבה', 'תתקן את השכבה של יא', 'תסמן את המשימה כבוצעה', 'שבץ את שרון לכיתה', 'תעביר את המשימה לשרון', 'תכניס את דגנית כמחנכת'];
  const none = ['תודה רבה', 'בוקר טוב', 'אוקיי', 'הבנתי', 'נשמע טוב'];
  assert.deepEqual(reads.filter(text => guardProposals(text, read).length !== 1), []);
  assert.deepEqual(writes.filter(text => guardProposals(text, write).length !== 1), []);
  assert.deepEqual(none.filter(text => guardProposals(text, write).length || guardProposals(text, read).length), []);
  // An answer to a clarifying question continues the request before it.
  assert.equal(guardProposals('ט׳ מבואות', write, 'תשנה את המחנך של הכיתה של דגנית').length, 1);
});

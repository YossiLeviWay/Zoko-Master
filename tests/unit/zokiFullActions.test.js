// Zuki can do through the chat what the app's screens do, only as far as the person's own permissions reach.
// Three people are checked here: the principal, a teacher with some permissions, and a teacher without them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { V1_TOOLS, guardProposals } from '../../worker/src/zokiActionTools.js';
import { prepareZokiAction } from '../../src/utils/zokiActions.js';
import { runZokiAction } from '../../src/services/zokiActionRunner.js';
import { matchPermission, resolveZokiProposal } from '../../src/services/zokiNameResolver.js';
import { fieldPath, parseStaffChange, permissionKeysFor, staffChangePlan, staffChangeProblem, toolCapabilityKeys } from '../../worker/src/zokiStaffChange.js';

const principal = { manager: true, actorId: 'boss' };
const limitedTeacher = { actorId: 'teacher1', permissions: { 'students.create': true, students_edit: true, 'students.update': true, 'students.archive': true, 'tasks.create': true, calendar_edit: true } };
const deniedTeacher = { actorId: 'teacher2', permissions: { 'tasks.create': true, calendar_view: true } };
let uidCounter = 0;
const context = (manager = false) => ({ schoolId: 'school1', manager, actor: { uid: `actor${uidCounter += 1}`, fullName: 'בודק' } });

const card = (tool, input, who) => prepareZokiAction({ tool, input }, who);

test('every new action has a tool the model can propose and a card the browser can build', () => {
  const samples = {
    remove_staff: { userId: 'u9' },
    create_student: { firstName: 'נועה', lastName: 'כהן', classId: 'c1' },
    update_student: { studentId: 's1', phone: '0501234567' },
    transfer_student: { studentId: 's1', classId: 'c2' },
    set_student_status: { studentId: 's1', status: 'archived' },
    delete_student: { studentId: 's1' },
    add_student_note: { studentId: 's1', content: 'שוחחתי עם ההורים' },
    delete_task: { taskId: 't1' },
    update_calendar_event: { eventId: 'e1', title: 'טיול שנתי' },
    delete_calendar_event: { eventId: 'e1' },
    archive_class: { classId: 'c1', archived: true },
    remove_team_members: { teamId: 'tm1', memberIds: ['u2'] },
    delete_team: { teamId: 'tm1' },
  };
  for (const [tool, input] of Object.entries(samples)) {
    assert.ok(V1_TOOLS[tool], `${tool} is offered to the model`);
    const built = card(tool, input, principal);
    assert.ok(built, `${tool} builds a card`);
    assert.equal(built.allowed, true, `${tool} is allowed for the principal`);
    assert.equal(built.write, true);
  }
});

test('a delete or removal request in Hebrew passes the write guard, a question does not', () => {
  const proposal = tool => [{ tool, input: {} }];
  assert.equal(guardProposals('תמחק את המשימה של הטיול', proposal('delete_task')).length, 1);
  assert.equal(guardProposals('תוריד את דנה מהצוות', proposal('remove_team_members')).length, 1);
  assert.equal(guardProposals('תעביר את נועה לכיתה י2', proposal('transfer_student')).length, 1);
  assert.equal(guardProposals('תן לשירן הרשאה לערוך נוכחות', proposal('set_staff_permission')).length, 1);
  assert.equal(guardProposals('תדחה את הטיול בשבוע', proposal('update_calendar_event')).length, 1);
  assert.equal(guardProposals('מה יש בגאנט השבוע?', proposal('delete_calendar_event')).length, 0);
});

test('principal: can manage staff, permanently delete a student and remove a team', () => {
  assert.equal(card('set_staff_permission', { userId: 'u2', permission: 'attendance_edit', granted: true }, principal).allowed, true);
  assert.equal(card('set_staff_role', { userId: 'u2', role: 'editor' }, principal).allowed, true);
  assert.equal(card('remove_staff', { userId: 'u2' }, principal).allowed, true);
  assert.equal(card('delete_student', { studentId: 's1' }, principal).allowed, true);
  assert.equal(card('delete_team', { teamId: 'tm1' }, principal).allowed, true);
});

test('principal: cannot change their own details or permissions through Zuki', () => {
  for (const [tool, input] of [['set_staff_permission', { userId: 'boss', permission: 'attendance_edit', granted: false }], ['update_staff', { userId: 'boss', fullName: 'אחר' }], ['remove_staff', { userId: 'boss' }]]) {
    const built = card(tool, input, principal);
    assert.equal(built.allowed, false, tool);
    assert.match(built.reason, /שלך/);
  }
});

test('limited teacher: may do what their permissions allow and nothing more', () => {
  assert.equal(card('create_student', { firstName: 'נועה', lastName: 'כהן', classId: 'c1' }, limitedTeacher).allowed, true);
  assert.equal(card('update_student', { studentId: 's1', phone: '0501234567' }, limitedTeacher).allowed, true);
  assert.equal(card('set_student_status', { studentId: 's1', status: 'archived' }, limitedTeacher).allowed, true);
  assert.equal(card('update_calendar_event', { eventId: 'e1', title: 'טיול' }, limitedTeacher).allowed, true);
  // Graduating a student is a separate permission from archiving one.
  assert.equal(card('set_student_status', { studentId: 's1', status: 'graduated' }, limitedTeacher).allowed, false);
  // Permanent deletion and staff management stay with the principal, whatever keys a teacher holds.
  assert.equal(card('delete_student', { studentId: 's1' }, { ...limitedTeacher, permissions: { ...limitedTeacher.permissions, 'students.delete': true, students_delete: true } }).allowed, false);
  assert.equal(card('set_staff_permission', { userId: 'u2', permission: 'attendance_edit', granted: true }, { ...limitedTeacher, permissions: { ...limitedTeacher.permissions, 'staff.edit': true, staff_edit: true } }).allowed, false);
  assert.equal(card('delete_team', { teamId: 'tm1' }, limitedTeacher).allowed, false);
});

test('denied teacher: every write outside their permissions shows a card without a confirm button', () => {
  for (const [tool, input] of [
    ['create_student', { firstName: 'נועה', lastName: 'כהן', classId: 'c1' }],
    ['transfer_student', { studentId: 's1', classId: 'c2' }],
    ['set_student_status', { studentId: 's1', status: 'archived' }],
    ['add_student_note', { studentId: 's1', content: 'הערה' }],
    ['update_calendar_event', { eventId: 'e1', title: 'טיול' }],
    ['delete_calendar_event', { eventId: 'e1' }],
    ['archive_class', { classId: 'c1', archived: true }],
    ['remove_team_members', { teamId: 'tm1', memberIds: ['u2'] }],
    ['remove_staff', { userId: 'u2' }],
  ]) {
    const built = card(tool, input, deniedTeacher);
    assert.equal(built.allowed, false, tool);
    assert.match(built.reason, /אין הרשאה/);
  }
});

test('a card the browser refuses is never run, even if someone calls the runner with it', async () => {
  const built = card('delete_student', { studentId: 's1' }, deniedTeacher);
  const outcome = await runZokiAction(built, context(false), { deleteStudent: async () => { throw new Error('must not run'); } });
  assert.equal(outcome.saved, false);
  // A forged allowed card for a non-manager is stopped again inside the runner.
  const forged = { ...card('delete_student', { studentId: 's1' }, principal) };
  const second = await runZokiAction(forged, context(false), { deleteStudent: async () => { throw new Error('must not run'); } });
  assert.equal(second.saved, false);
  assert.match(second.text, /שמורה למנהל/);
});

test('a write that Firestore rules reject is reported as not saved', async () => {
  const built = card('update_calendar_event', { eventId: 'e1', title: 'טיול' }, limitedTeacher);
  const rejected = await runZokiAction(built, context(false), {
    getEvent: async () => ({ id: 'e1', title: 'ישן', date: '2026-12-20' }),
    updateEvent: async () => { const error = new Error('Missing or insufficient permissions.'); error.code = 'permission-denied'; throw error; },
  });
  assert.equal(rejected.saved, false);
  assert.match(rejected.text, /לא נשמר/);
});

test('principal grants and removes a permission through the server, with undo', async () => {
  const calls = [];
  const built = card('set_staff_permission', { userId: 'u2', permission: 'attendance_edit', granted: true }, principal);
  const outcome = await runZokiAction(built, context(true), { staffChange: async args => { calls.push(args); return { ok: true, previous: { granted: false } }; } });
  assert.equal(outcome.saved, true);
  assert.equal(calls[0].operation, 'permission');
  assert.equal(calls[0].granted, true);
  assert.equal(outcome.undo.fields.granted, false);
});

test('removing a staff member uses the Spark-safe path and never deletes the account', async () => {
  const calls = [];
  const built = card('remove_staff', { userId: 'u2' }, principal);
  const outcome = await runZokiAction(built, context(true), { changeStaffMember: async args => { calls.push(args); } });
  assert.equal(outcome.saved, true);
  assert.equal(calls[0].operation, 'remove');
  assert.match(outcome.text, /לא נמחק/);
});

test('a protected staff member answer from the server is explained, not reported as saved', async () => {
  const built = card('set_staff_role', { userId: 'u3', role: 'editor' }, principal);
  const outcome = await runZokiAction(built, context(true), { staffChange: async () => { const error = new Error('x'); error.code = 'staff-protected'; throw error; } });
  assert.equal(outcome.saved, false);
  assert.match(outcome.text, /צופה או עורך/);
});

test('students: add, update, transfer, archive and note go through the same repositories as the screen', async () => {
  const log = [];
  const classItem = { name: 'י1', academicYearId: '2026-2027' };
  const deps = {
    getClass: async (schoolId, id) => (id === 'c1' ? classItem : id === 'c2' ? { name: 'י2', academicYearId: '2026-2027' } : null),
    createStudent: async args => { log.push(['create', args.input.firstName, args.classItem.id]); return 'new1'; },
    studentContext: async () => ({ student: { id: 's1', firstName: 'נועה', lastName: 'כהן', phone: '', status: 'active' }, enrollment: { id: 'en1', academicYearId: '2026-2027' }, currentClass: { id: 'c1', name: 'י1' } }),
    updateStudent: async args => { log.push(['update', args.input.phone, args.input.firstName]); },
    transferStudent: async args => { log.push(['transfer', args.nextClass.id]); },
    changeStudentStatus: async args => { log.push(['status', args.status]); },
    addStudentNote: async args => { log.push(['note', args.visibility]); },
  };
  const ctx = context(false);
  const created = await runZokiAction(card('create_student', { firstName: 'נועה', lastName: 'כהן', classId: 'c1' }, limitedTeacher), ctx, deps);
  assert.equal(created.saved, true);
  assert.equal(created.undo.tool, 'set_student_status');
  const updated = await runZokiAction(card('update_student', { studentId: 's1', phone: '0501234567' }, limitedTeacher), ctx, deps);
  assert.equal(updated.saved, true);
  assert.equal(updated.undo.fields.phone, '');
  const transferred = await runZokiAction(card('transfer_student', { studentId: 's1', classId: 'c2' }, { ...limitedTeacher, permissions: { ...limitedTeacher.permissions, 'students.transferClass': true } }), ctx, deps);
  assert.equal(transferred.saved, true, transferred.text);
  assert.equal(transferred.undo.fields.classId, 'c1');
  const archived = await runZokiAction(card('set_student_status', { studentId: 's1', status: 'archived' }, limitedTeacher), ctx, deps);
  assert.equal(archived.saved, true);
  assert.equal(archived.undo.fields.status, 'active');
  const noted = await runZokiAction(card('add_student_note', { studentId: 's1', content: 'שיחה עם ההורים' }, { ...limitedTeacher, permissions: { ...limitedTeacher.permissions, 'students.addNotes': true } }), ctx, deps);
  assert.equal(noted.saved, true, noted.text);
  assert.deepEqual(log.map(item => item[0]), ['create', 'update', 'transfer', 'status', 'note']);
  // The update keeps the student's other details (the repository rewrites the whole record).
  assert.equal(log[1][2], 'נועה');
});

test('tasks and calendar: delete with undo for the event, and missing items are not reported as deleted', async () => {
  const ctx = context(true);
  const removedEvents = [];
  const deps = {
    getEvent: async (schoolId, id) => (id === 'e1' ? { id: 'e1', title: 'טיול', date: '2026-12-20' } : null),
    deleteEvent: async (schoolId, id) => { removedEvents.push(id); },
    restoreEvent: async () => {},
    getTask: async (schoolId, id) => (id === 't1' ? { id: 't1', title: 'הכנה' } : null),
    deleteTask: async () => {},
  };
  const deleted = await runZokiAction(card('delete_calendar_event', { eventId: 'e1' }, principal), ctx, deps);
  assert.equal(deleted.saved, true);
  assert.equal(deleted.undo.tool, 'restore_event');
  assert.equal(deleted.undo.fields.data.title, 'טיול');
  const restored = await runZokiAction(deleted.undo, ctx, deps);
  assert.equal(restored.saved, true);
  const missing = await runZokiAction(card('delete_task', { taskId: 'nope' }, principal), ctx, deps);
  assert.equal(missing.saved, false);
  const task = await runZokiAction(card('delete_task', { taskId: 't1' }, principal), ctx, deps);
  assert.equal(task.saved, true);
});

test('names: a permission is found by its Hebrew name, and an event by its title and date', async () => {
  assert.equal(matchPermission('עריכת נוכחות').item.id, 'attendance_edit');
  assert.ok(matchPermission('עריכת תלמידים').item);
  // Permissions that only the principal's role carries cannot be handed out from the chat.
  assert.equal(matchPermission('schools_manage').error, 'none');
  const loaders = {
    events: async () => [
      { id: 'e1', label: 'טיול שנתי', data: { title: 'טיול שנתי', date: '2026-12-20' } },
      { id: 'e2', label: 'טיול שנתי', data: { title: 'טיול שנתי', date: '2027-03-10' } },
    ],
    staff: async () => [{ id: 'u2', label: 'שירן אלקלעי', data: {} }],
  };
  const event = await resolveZokiProposal({ tool: 'delete_calendar_event', input: { eventTitle: 'טיול שנתי', eventDate: '2027-03-10' } }, { schoolId: 's1' }, loaders);
  assert.equal(event.proposal.input.eventId, 'e2');
  assert.equal(event.proposal.input.eventDate, undefined);
  const both = await resolveZokiProposal({ tool: 'delete_calendar_event', input: { eventTitle: 'טיול שנתי' } }, { schoolId: 's1' }, loaders);
  assert.ok(both.error);
  const grant = await resolveZokiProposal({ tool: 'set_staff_permission', input: { staffName: 'שירן', permission: 'עריכת נוכחות', granted: true } }, { schoolId: 's1' }, loaders);
  assert.equal(grant.proposal.input.userId, 'u2');
  assert.equal(grant.proposal.input.permission, 'attendance_edit');
});

test('server: a staff change is accepted only from a manager, for ordinary staff in the same school', () => {
  const change = parseStaffChange({ operation: 'permission', userId: 'u2', requestId: 'r1', permission: 'attendance_edit', granted: true });
  const target = { schoolId: 'school1', role: 'viewer', permissions: {} };
  assert.equal(staffChangeProblem({ actor: { uid: 'boss', manager: true }, target, schoolId: 'school1', change }), '');
  assert.equal(staffChangeProblem({ actor: { uid: 't1', manager: false }, target, schoolId: 'school1', change }), 'permission-denied');
  assert.equal(staffChangeProblem({ actor: { uid: 'u2', manager: true }, target, schoolId: 'school1', change }), 'staff-protected');
  assert.equal(staffChangeProblem({ actor: { uid: 'boss', manager: true }, target: { ...target, schoolId: 'other' }, schoolId: 'school1', change }), 'staff-protected');
  assert.equal(staffChangeProblem({ actor: { uid: 'boss', manager: true }, target: { ...target, role: 'principal' }, schoolId: 'school1', change }), 'staff-protected');
  assert.equal(staffChangeProblem({ actor: { uid: 'boss', manager: true }, target: null, schoolId: 'school1', change }), 'staff-not-found');
  const blocked = parseStaffChange({ operation: 'permission', userId: 'u2', requestId: 'r2', permission: 'schools_manage', granted: true });
  assert.equal(staffChangeProblem({ actor: { uid: 'boss', manager: true }, target, schoolId: 'school1', change: blocked }), 'permission-not-allowed');
  const off = parseStaffChange({ operation: 'active', userId: 'u2', requestId: 'r3', active: false });
  assert.equal(staffChangeProblem({ actor: { uid: 'boss', manager: true }, target: { ...target, schoolIds: ['school1', 'school2'] }, schoolId: 'school1', change: off }), 'multi-school');
});

test('server: bad requests are refused before any read', () => {
  assert.equal(parseStaffChange({ operation: 'delete', userId: 'u2', requestId: 'r1' }), null);
  assert.equal(parseStaffChange({ operation: 'role', userId: 'u2', requestId: 'r1', role: 'principal' }), null);
  assert.equal(parseStaffChange({ operation: 'permission', userId: '../x', requestId: 'r1', permission: 'a', granted: true }), null);
  assert.equal(parseStaffChange({ operation: 'profile', userId: 'u2', requestId: 'r1', phone: 'abc' }), null);
  assert.deepEqual(parseStaffChange({ operation: 'profile', userId: 'u2', requestId: 'r1', fullName: '  שירן   אלקלעי ' }), { operation: 'profile', userId: 'u2', requestId: 'r1', fullName: 'שירן אלקלעי' });
});

test('server: the write touches only the fields of the change', () => {
  const target = { schoolId: 'school1', role: 'viewer', permissions: { 'students.edit': true } };
  const grant = staffChangePlan({ target, schoolId: 'school1', change: { operation: 'permission', permission: 'students.edit', granted: false } });
  // Both permissions shown on the screen as "עריכת תלמידים" change together.
  assert.deepEqual(Object.keys(grant.updates.permissions).sort(), ['students.edit', 'students.update', 'students_edit', 'students_update']);
  assert.ok(grant.mask.includes('permissions.`students.edit`'));
  const role = staffChangePlan({ target: { schoolIds: ['school-1', 'school2'], role: 'viewer' }, schoolId: 'school-1', change: { operation: 'role', role: 'editor' } });
  // A person in two schools keeps their role in the other school.
  assert.deepEqual(role.mask, ['rolesBySchool.`school-1`']);
  const single = staffChangePlan({ target, schoolId: 'school1', change: { operation: 'role', role: 'editor' } });
  assert.deepEqual(single.mask, ['rolesBySchool.school1', 'role']);
  assert.equal(fieldPath('rolesBySchool', 'abc'), 'rolesBySchool.abc');
  assert.equal(permissionKeysFor('roles.assign'), null);
});

test('server: Zuki offers a teacher only the tools their roles, profile and own map allow', () => {
  const keys = toolCapabilityKeys({
    permissions: { 'tasks.create': false, attendance_edit: true },
    roles: [{ status: 'active', permissions: { calendar_edit: true } }, { status: 'archived', permissions: { teams_edit: true } }],
    accessProfile: { classes: { c1: { 'students.create': true } } },
  });
  assert.ok(keys.includes('attendance_edit'));
  assert.ok(keys.includes('calendar_edit'));
  assert.ok(keys.includes('students.create'));
  assert.ok(!keys.includes('teams_edit'));
  assert.ok(!keys.includes('tasks.create'));
});

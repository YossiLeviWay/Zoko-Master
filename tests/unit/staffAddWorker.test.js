// Adding staff on the free Firebase plan: the Worker checks who asks, creates the sign-in account,
// and Firebase emails the new person a link to set a password. Checked for the principal, a teacher
// who may send invitations, and a teacher who may not.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseStaffAdd, staffAddPlan, staffAddProblem, staffResetProblem } from '../../worker/src/staffAdd.js';
import { prepareZokiAction } from '../../src/utils/zokiActions.js';
import { runZokiAction } from '../../src/services/zokiActionRunner.js';

const principal = { manager: true, permissions: {} };
const inviter = { manager: false, permissions: { 'staff.invite': true } };
const plainTeacher = { manager: false, permissions: { 'tasks.create': true } };
const teacherProfile = { version: 1, presetId: 'teacher', school: {}, assigned: {}, homeroom: {}, classes: {} };
// What the staff screen in production sends.
const screenRequest = { email: ' Dana@School.Test ', fullName: 'דנה  לוי', role: 'viewer', accessProfile: teacherProfile, schoolId: 'school1', customRoleIds: [], teamIds: [], classIds: [], permissions: {}, message: 'מורה למתמטיקה' };

test('the staff screen request is accepted as it is sent, and bad input is refused', () => {
  const parsed = parseStaffAdd(screenRequest);
  assert.equal(parsed.email, 'dana@school.test');
  assert.equal(parsed.fullName, 'דנה לוי');
  assert.equal(parsed.jobTitle, 'מורה למתמטיקה');
  assert.equal(parsed.accessProfile.presetId, 'teacher');
  assert.equal(parseStaffAdd({ ...screenRequest, email: 'not-an-email' }), null);
  assert.equal(parseStaffAdd({ ...screenRequest, role: 'principal' }), null);
  assert.equal(parseStaffAdd({ ...screenRequest, permissions: { 'staff.invite': 'yes' } }), null);
  assert.equal(parseStaffAdd({ ...screenRequest, customRoleIds: ['../roles'] }), null);
  assert.equal(parseStaffAdd({ ...screenRequest, schoolId: 'a/b' }), null);
});

test('principal adds anyone; a teacher with the invite permission adds a plain viewer; others are refused', () => {
  const plain = parseStaffAdd(screenRequest);
  assert.equal(staffAddProblem({ actor: principal, request: { ...plain, role: 'editor', customRoleIds: ['r1'] } }), '');
  assert.equal(staffAddProblem({ actor: inviter, request: plain }), '');
  assert.equal(staffAddProblem({ actor: inviter, request: { ...plain, role: 'editor' } }), 'permission-denied');
  assert.equal(staffAddProblem({ actor: inviter, request: { ...plain, customRoleIds: ['r1'] } }), 'permission-denied');
  assert.equal(staffAddProblem({ actor: inviter, request: { ...plain, permissions: { 'tasks.create': true } } }), 'permission-denied');
  assert.equal(staffAddProblem({ actor: plainTeacher, request: plain }), 'permission-denied');
  assert.equal(staffAddProblem({ actor: principal, request: null }), 'invalid-argument');
});

test('a new person gets a full profile in this school, and only the principal sets an access profile', () => {
  const request = parseStaffAdd(screenRequest);
  const byPrincipal = staffAddPlan({ request, uid: 'new1', actorId: 'boss', manager: true });
  assert.equal(byPrincipal.user.schoolId, 'school1');
  assert.deepEqual(byPrincipal.user.schoolIds, ['school1']);
  assert.equal(byPrincipal.user.rolesBySchool.school1, 'viewer');
  assert.equal(byPrincipal.user.accessProfilesBySchool.school1.presetId, 'teacher');
  assert.equal(byPrincipal.user.jobTitle, 'מורה למתמטיקה');
  assert.equal(byPrincipal.user.accountStatus, 'active');
  assert.equal(byPrincipal.membership.status, 'active');
  assert.equal(byPrincipal.membership.invitedBy, 'boss');
  assert.ok(!('password' in byPrincipal.user));
  const byInviter = staffAddPlan({ request, uid: 'new2', actorId: 't1', manager: false });
  assert.equal(byInviter.user.accessProfilesBySchool, undefined);
});

test('an address that already has an account is added to the school without losing its other schools', () => {
  const request = parseStaffAdd(screenRequest);
  const existing = { email: 'dana@school.test', fullName: 'דנה לוי-כהן', role: 'editor', schoolId: 'other', schoolIds: ['other'], rolesBySchool: { other: 'editor' }, permissions: { 'tasks.create': true } };
  const plan = staffAddPlan({ request, uid: 'u5', existing, actorId: 'boss', manager: true });
  assert.deepEqual(plan.user.schoolIds, ['other', 'school1']);
  assert.equal(plan.user.schoolId, 'other');
  assert.equal(plan.user.role, 'editor');
  assert.equal(plan.user.rolesBySchool.other, 'editor');
  assert.equal(plan.user.fullName, 'דנה לוי-כהן');
  assert.equal(plan.user.permissions['tasks.create'], true);
  assert.equal(staffAddPlan({ request, uid: 'u5', existing: { ...existing, schoolIds: ['school1'] }, actorId: 'boss' }).problem, 'email-already-member');
});

test('password-reset emails: principal for anyone, the reset permission for non-managers, nobody outside the school', () => {
  const teacher = { email: 't@school.test', schoolIds: ['school1'], rolesBySchool: { school1: 'viewer' } };
  const head = { email: 'h@school.test', schoolIds: ['school1'], rolesBySchool: { school1: 'principal' } };
  assert.equal(staffResetProblem({ actor: principal, target: teacher, schoolId: 'school1' }), '');
  assert.equal(staffResetProblem({ actor: { permissions: { 'staff.resetPassword': true } }, target: teacher, schoolId: 'school1' }), '');
  assert.equal(staffResetProblem({ actor: { permissions: { 'staff.resetPassword': true } }, target: head, schoolId: 'school1' }), 'permission-denied');
  assert.equal(staffResetProblem({ actor: plainTeacher, target: teacher, schoolId: 'school1' }), 'permission-denied');
  assert.equal(staffResetProblem({ actor: principal, target: teacher, schoolId: 'school2' }), 'staff-not-found');
  assert.equal(staffResetProblem({ actor: principal, target: null, schoolId: 'school1' }), 'staff-not-found');
});

test('Zuki adds a staff member through the Worker and offers to undo it', async () => {
  const card = prepareZokiAction({ tool: 'add_staff', input: { fullName: 'דנה לוי', email: 'dana@school.test' } }, { manager: true, actorId: 'boss' });
  assert.equal(card.allowed, true);
  const calls = [];
  const saved = await runZokiAction(card, { schoolId: 'school1', actor: { uid: 'boss' }, manager: true }, {
    createStaff: async input => { calls.push(input); return { ok: true, userId: 'new9', delivery: 'password-email' }; },
  });
  assert.equal(saved.saved, true);
  assert.equal(calls[0].source, 'zoki');
  assert.match(saved.text, /מייל לקביעת סיסמה/u);
  assert.equal(saved.undo.tool, 'remove_staff');
  assert.equal(saved.undo.fields.userId, 'new9');
  const denied = await runZokiAction(prepareZokiAction({ tool: 'add_staff', input: { fullName: 'דנה לוי', email: 'dana@school.test' } }, { permissions: { 'tasks.create': true } }), { schoolId: 'school1', actor: { uid: 't2' }, manager: false }, {
    createStaff: async () => { throw new Error('should not run'); },
  });
  assert.equal(denied.saved, false);
});

test('the staff screen and Zuki reach the Worker, not the Cloud Functions the free plan lacks', () => {
  const service = readFileSync(new URL('../../src/services/adminUserService.js', import.meta.url), 'utf8');
  assert.doesNotMatch(service, /callable\('createStaffInvitation'\)/u);
  assert.doesNotMatch(service, /callable\('requestStaffPasswordReset'\)/u);
  const worker = readFileSync(new URL('../../worker/src/index.js', import.meta.url), 'utf8');
  assert.match(worker, /'\/v1\/staff\/add'/u);
  assert.match(worker, /'\/v1\/staff\/password-reset'/u);
  assert.match(worker, /requestType: 'PASSWORD_RESET'/u);
});

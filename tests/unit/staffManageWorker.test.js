// The staff screen's other actions on the free Firebase plan: edit, role, remove, approve, delete and join
// requests run on the Worker. Checked for the principal, a teacher with some staff permissions, and one without.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { joinReviewProblem, parseJoinRequest, parseJoinReview, parseStaffManage, staffManagePlan, staffManageProblem } from '../../worker/src/staffManage.js';

const principal = { uid: 'boss', manager: true, permissions: {} };
const editor = { uid: 't1', manager: false, permissions: { 'staff.edit': true, 'staff.remove': true, 'staff.reviewJoinRequests': true } };
const plainTeacher = { uid: 't2', manager: false, permissions: { 'tasks.create': true } };
const teacher = { email: 'dana@school.test', role: 'viewer', schoolId: 'school1', schoolIds: ['school1'], rolesBySchool: { school1: 'viewer' }, permissions: { 'tasks.create': true }, customRoleIds: ['r1'], customRoleAssignments: { school1: ['r1'] }, accountStatus: 'active' };
const head = { ...teacher, role: 'principal', rolesBySchool: { school1: 'principal' } };
const ask = body => parseStaffManage({ schoolId: 'school1', userId: 'u1', ...body });

test('requests are checked before anything is read', () => {
  assert.equal(ask({ operation: 'explode' }), null);
  assert.equal(ask({ operation: 'setRole', role: 'principal' }), null);
  assert.equal(ask({ operation: 'delete' }), null, 'delete needs confirmDelete');
  assert.equal(ask({ operation: 'update', permissions: { schools_manage: true } }), null);
  assert.equal(ask({ operation: 'update', email: 'bad' }), null);
  assert.equal(ask({ operation: 'update' }), null, 'an edit must change something');
  assert.equal(parseStaffManage({ operation: 'update', schoolId: 'a/b', userId: 'u1', fullName: 'x' }), null);
  assert.deepEqual(ask({ operation: 'update', fullName: ' דנה  לוי ' }).fields, { fullName: 'דנה לוי' });
});

test('principal can do every action; nobody acts on themselves or on a principal', () => {
  for (const body of [{ operation: 'update', fullName: 'דנה' }, { operation: 'setRole', role: 'editor' }, { operation: 'removeMembership' }, { operation: 'delete', confirmDelete: true }]) {
    assert.equal(staffManageProblem({ actor: principal, target: teacher, request: ask(body) }), '', body.operation);
    assert.equal(staffManageProblem({ actor: principal, target: head, request: ask(body) }), 'permission-denied', `${body.operation} on a principal`);
  }
  assert.equal(staffManageProblem({ actor: { ...principal, uid: 'u1' }, target: teacher, request: ask({ operation: 'update', fullName: 'x' }) }), 'permission-denied');
  assert.equal(staffManageProblem({ actor: principal, target: null, request: ask({ operation: 'update', fullName: 'x' }) }), 'staff-not-found');
  assert.equal(staffManageProblem({ actor: principal, target: { ...teacher, schoolIds: ['other'], schoolId: 'other' }, request: ask({ operation: 'removeMembership' }) }), 'staff-not-found');
});

test('a teacher with staff permissions edits details and removes, but never changes access', () => {
  // The edit form sends every field; unchanged access fields do not count.
  const sameForm = ask({ operation: 'update', fullName: 'דנה כהן', email: teacher.email, customRoleIds: ['r1'], phone: '050' });
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: sameForm }), '');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'update', permissions: { 'staff.edit': true } }) }), 'permission-denied');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'update', customRoleIds: ['r2'] }) }), 'permission-denied');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'update', accountStatus: 'disabled' }) }), 'permission-denied');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'update', email: 'new@school.test' }) }), 'permission-denied');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'removeMembership' }) }), '');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'setRole', role: 'editor' }) }), 'permission-denied');
  assert.equal(staffManageProblem({ actor: editor, target: teacher, request: ask({ operation: 'delete', confirmDelete: true }) }), 'permission-denied');
});

test('a teacher without staff permissions can do none of it', () => {
  for (const body of [{ operation: 'update', fullName: 'דנה' }, { operation: 'setRole', role: 'editor' }, { operation: 'removeMembership' }, { operation: 'delete', confirmDelete: true }]) {
    assert.equal(staffManageProblem({ actor: plainTeacher, target: teacher, request: ask(body) }), 'permission-denied', body.operation);
  }
  assert.equal(joinReviewProblem({ actor: plainTeacher }), 'permission-denied');
  assert.equal(joinReviewProblem({ actor: editor }), '');
  assert.equal(joinReviewProblem({ actor: principal }), '');
});

test('the written fields match what the old server functions wrote', () => {
  const update = staffManagePlan({ target: teacher, request: ask({ operation: 'update', permissions: { 'students.view': true }, customRoleIds: ['r2'], jobTitle: 'רכזת' }) });
  assert.equal(update.updates.permissions['tasks.create'], true, 'permissions are merged');
  assert.equal(update.updates.permissions['students.view'], true);
  assert.deepEqual(update.updates.customRoleAssignments.school1, ['r2']);
  assert.equal(update.updates.jobTitlesBySchool.school1, 'רכזת');
  assert.deepEqual(update.membership, { customRoleIds: ['r2'] });
  assert.equal(staffManagePlan({ target: teacher, request: ask({ operation: 'update', email: 'n@school.test' }) }).authEmail, 'n@school.test');
  const role = staffManagePlan({ target: teacher, request: ask({ operation: 'setRole', role: 'editor' }) });
  assert.equal(role.updates.role, 'editor');
  assert.equal(role.updates.rolesBySchool.school1, 'editor');
  assert.deepEqual(role.membership, { role: 'editor' });
  const removed = staffManagePlan({ target: { ...teacher, schoolIds: ['school1', 'school2'] }, request: ask({ operation: 'removeMembership' }) });
  assert.deepEqual(removed.updates.schoolIds, ['school2']);
  assert.equal(removed.updates.schoolId, 'school2');
  assert.equal(removed.updates.accountStatus, 'active');
  assert.deepEqual(removed.membership, { status: 'revoked' });
  assert.equal(staffManagePlan({ target: teacher, request: ask({ operation: 'removeMembership' }) }).updates.accountStatus, 'pending');
  const pending = { ...teacher, schoolIds: [], schoolId: '', pendingSchools: ['school1'] };
  assert.equal(staffManageProblem({ actor: editor, target: pending, request: ask({ operation: 'approveMembership' }) }), '');
  const approved = staffManagePlan({ target: pending, request: ask({ operation: 'approveMembership' }) });
  assert.deepEqual(approved.updates.schoolIds, ['school1']);
  assert.deepEqual(approved.updates.pendingSchools, []);
  assert.equal(staffManagePlan({ target: teacher, request: ask({ operation: 'delete', confirmDelete: true }) }).deleteAccount, true);
});

test('join requests from the sign-up page and their review are validated', () => {
  assert.deepEqual(parseJoinRequest({ schoolId: 'school1', fullName: 'דנה לוי', email: 'Dana@School.test' }), { schoolId: 'school1', fullName: 'דנה לוי', email: 'dana@school.test', message: '' });
  assert.equal(parseJoinRequest({ schoolId: 'school1', fullName: 'ד', email: 'dana@school.test' }), null);
  assert.equal(parseJoinRequest({ schoolId: 'school1', fullName: 'דנה', email: 'nope' }), null);
  assert.equal(parseJoinReview({ schoolId: 'school1', requestId: 'r1', action: 'invite' }).action, 'invite');
  assert.equal(parseJoinReview({ schoolId: 'school1', requestId: 'r1', action: 'resolved' }).action, 'reject');
  assert.equal(parseJoinReview({ schoolId: 'school1', requestId: 'r1', action: 'approve-everyone' }), null);
});

test('no staff action on the screens still depends on a Cloud Function', () => {
  const service = readFileSync(new URL('../../src/services/adminUserService.js', import.meta.url), 'utf8');
  for (const name of ['updateStaffUser', 'deleteStaffUser', 'setUserRole', 'approveSchoolMembership', 'removeSchoolMembership', 'submitJoinRequest', 'reviewJoinRequest', 'requestPublicPasswordReset']) {
    assert.doesNotMatch(service, new RegExp(`callable\\('${name}'\\)`, 'u'), name);
  }
  const worker = readFileSync(new URL('../../worker/src/index.js', import.meta.url), 'utf8');
  for (const route of ['/v1/staff/manage', '/v1/staff/join-review', '/v1/public/join-request', '/v1/public/password-reset']) assert.match(worker, new RegExp(`'${route}'`, 'u'));
});

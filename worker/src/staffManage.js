// The staff screen's other actions, on the free Firebase plan (no Cloud Functions): edit, role, remove from the
// school, approve a pending member, delete an account, and join requests. Same rules as the old server functions:
// nobody acts on themselves or on a principal, and each action needs the principal or the matching permission.
import { ALL_PERMISSION_KEYS } from '../../functions/src/permissionCatalog.js';
import { MANAGER_ONLY } from '../../functions/src/schoolRoleCatalog.js';

const SAFE_ID = /^[\w-]{1,128}$/u;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/u;
const BLOCKED = new Set([...MANAGER_ONLY, 'schools_manage', 'settings_edit']);
const GRANTABLE = new Set(ALL_PERMISSION_KEYS.filter(key => !BLOCKED.has(key) && !key.startsWith('forum.')));
const PROTECTED_ROLES = ['principal', 'institution_manager', 'global_admin', 'platform_admin'];
export const STAFF_OPERATIONS = ['update', 'setRole', 'removeMembership', 'approveMembership', 'delete'];

const clean = (value, max) => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);
const idList = (value, max) => (Array.isArray(value) && value.length <= max && value.every(item => typeof item === 'string' && SAFE_ID.test(item)) ? [...new Set(value)] : null);
const schoolsOf = user => new Set([...(user?.schoolIds || []), user?.schoolId].filter(Boolean));
const holds = (actor, keys) => keys.some(key => actor?.permissions?.[key] === true);
const roleIn = (user, schoolId) => user?.rolesBySchool?.[schoolId] || user?.role || 'viewer';

// Returns the cleaned request, or null when it is not what the screens send.
export function parseStaffManage(body = {}) {
  const operation = String(body.operation || '');
  const schoolId = String(body.schoolId || '');
  const userId = String(body.userId || '');
  if (!STAFF_OPERATIONS.includes(operation) || !SAFE_ID.test(schoolId) || !SAFE_ID.test(userId)) return null;
  const request = { operation, schoolId, userId };
  if (operation === 'setRole') {
    if (!['viewer', 'editor'].includes(body.role)) return null;
    request.role = body.role;
  }
  if (operation === 'removeMembership') request.pendingOnly = body.pendingOnly === true;
  if (operation === 'delete' && body.confirmDelete !== true) return null;
  if (operation === 'update') {
    const fields = {};
    if (body.fullName !== undefined) { fields.fullName = clean(body.fullName, 120); if (fields.fullName.length < 1) return null; }
    if (body.email !== undefined) { fields.email = String(body.email).trim().toLowerCase(); if (!EMAIL.test(fields.email)) return null; }
    if (body.phone !== undefined) fields.phone = clean(body.phone, 32);
    if (body.jobTitle !== undefined) fields.jobTitle = clean(body.jobTitle, 80);
    if (body.customRoleIds !== undefined) { fields.customRoleIds = idList(body.customRoleIds, 50); if (!fields.customRoleIds) return null; }
    if (body.teamIds !== undefined) { fields.teamIds = idList(body.teamIds, 50); if (!fields.teamIds) return null; }
    if (body.permissions !== undefined) {
      const map = body.permissions;
      if (!map || typeof map !== 'object' || Array.isArray(map) || Object.entries(map).some(([key, value]) => !GRANTABLE.has(key) || typeof value !== 'boolean')) return null;
      fields.permissions = map;
    }
    if (body.accountStatus !== undefined) { if (!['active', 'disabled'].includes(body.accountStatus)) return null; fields.accountStatus = body.accountStatus; }
    if (!Object.keys(fields).length) return null;
    request.fields = fields;
  }
  return request;
}

// '' when the caller may do this to the target, otherwise an error code.
export function staffManageProblem({ actor, target, request }) {
  if (!request) return 'invalid-argument';
  if (actor?.uid === request.userId) return 'permission-denied';
  if (!target) return 'staff-not-found';
  const { operation, schoolId } = request;
  const pendingHere = (target.pendingSchools || []).includes(schoolId);
  const inSchool = schoolsOf(target).has(schoolId);
  if (operation === 'approveMembership') {
    // A principal may also bring an existing account into the school, as the old server function allowed.
    if (!pendingHere && !(actor?.manager && !inSchool)) return 'staff-not-found';
  } else if (operation === 'removeMembership' && request.pendingOnly) {
    if (!pendingHere) return 'staff-not-found';
  } else if (!inSchool) return 'staff-not-found';
  if (PROTECTED_ROLES.includes(target.role) || PROTECTED_ROLES.includes(roleIn(target, schoolId))) return 'permission-denied';
  if (actor?.manager) return '';
  if (operation === 'update') {
    // Names, phone and job title for whoever may edit staff; access itself stays with the principal.
    // The edit form sends every field, so only fields that really change count.
    const { permissions, customRoleIds, accountStatus, email } = request.fields;
    const sameList = (a = [], b = []) => a.length === b.length && a.every(item => b.includes(item));
    const changesAccess = (permissions && Object.entries(permissions).some(([key, value]) => (target.permissions?.[key] === true) !== value))
      || (customRoleIds && !sameList(customRoleIds, target.customRoleAssignments?.[schoolId] || target.customRoleIds || []))
      || (accountStatus && accountStatus !== (target.accountStatus || 'active'))
      || (email && email !== target.email);
    if (changesAccess) return 'permission-denied';
    return holds(actor, ['staff.edit', 'staff_edit']) ? '' : 'permission-denied';
  }
  if (operation === 'removeMembership') return holds(actor, request.pendingOnly ? ['staff.reviewJoinRequests'] : ['staff.remove', 'staff_delete']) ? '' : 'permission-denied';
  if (operation === 'approveMembership') return holds(actor, ['staff.reviewJoinRequests']) ? '' : 'permission-denied';
  return 'permission-denied';
}

// The fields to write. `mask` lists the user fields changed; membership is the membership change, if any.
export function staffManagePlan({ target, request }) {
  const { operation, schoolId } = request;
  const schools = [...schoolsOf(target)];
  if (operation === 'update') {
    const updates = { ...request.fields };
    if (updates.permissions) updates.permissions = { ...(target.permissions || {}), ...updates.permissions };
    if (updates.customRoleIds) updates.customRoleAssignments = { ...(target.customRoleAssignments || {}), [schoolId]: updates.customRoleIds };
    if (updates.jobTitle !== undefined) updates.jobTitlesBySchool = { ...(target.jobTitlesBySchool || {}), [schoolId]: updates.jobTitle };
    const membership = {};
    if (updates.customRoleIds) membership.customRoleIds = updates.customRoleIds;
    if (updates.teamIds) membership.teamIds = updates.teamIds;
    return { updates, mask: Object.keys(updates), membership: Object.keys(membership).length ? membership : null, authEmail: updates.email && updates.email !== target.email ? updates.email : '' };
  }
  if (operation === 'setRole') {
    const updates = { rolesBySchool: { ...(target.rolesBySchool || {}), [schoolId]: request.role } };
    if (schools.length <= 1 || target.schoolId === schoolId) updates.role = request.role;
    return { updates, mask: Object.keys(updates), membership: { role: request.role } };
  }
  if (operation === 'approveMembership') {
    const updates = {
      schoolIds: [...new Set([...schools, schoolId])],
      pendingSchools: (target.pendingSchools || []).filter(id => id !== schoolId),
      schoolId: target.schoolId || schoolId,
      accountStatus: 'active',
    };
    return { updates, mask: Object.keys(updates), membership: null };
  }
  if (operation === 'removeMembership') {
    if (request.pendingOnly) {
      const updates = { pendingSchools: (target.pendingSchools || []).filter(id => id !== schoolId) };
      return { updates, mask: Object.keys(updates), membership: null };
    }
    const remaining = schools.filter(id => id !== schoolId);
    const updates = {
      schoolIds: remaining,
      pendingSchools: (target.pendingSchools || []).filter(id => id !== schoolId),
      schoolId: target.schoolId === schoolId ? remaining[0] || '' : target.schoolId || '',
      accountStatus: remaining.length ? 'active' : 'pending',
    };
    return { updates, mask: Object.keys(updates), membership: { status: 'revoked' } };
  }
  return { deleteAccount: true };
}

// A request to join a school, from the public sign-up page.
export function parseJoinRequest(body = {}) {
  const schoolId = String(body.schoolId || '');
  const fullName = clean(body.fullName, 120);
  const email = String(body.email || '').trim().toLowerCase();
  const message = String(body.message || '').trim().slice(0, 1000);
  if (!SAFE_ID.test(schoolId) || fullName.length < 2 || !EMAIL.test(email)) return null;
  return { schoolId, fullName, email, message };
}

// The principal's (or a reviewer's) answer to a join request.
export function parseJoinReview(body = {}) {
  const schoolId = String(body.schoolId || '');
  const requestId = String(body.requestId || '');
  const action = body.action === 'resolved' ? 'reject' : body.action;
  if (!SAFE_ID.test(schoolId) || !SAFE_ID.test(requestId) || !['invite', 'reject'].includes(action)) return null;
  return { schoolId, requestId, action, rejectionReason: String(body.rejectionReason || '').trim().slice(0, 500) };
}

export function joinReviewProblem({ actor }) {
  if (actor?.manager) return '';
  return holds(actor, ['staff.reviewJoinRequests']) ? '' : 'permission-denied';
}

// A principal's change to one staff member, approved on a Zoki card in the browser.
// Nothing here trusts the request: the caller's role comes from their own user record (actorContext),
// and the target, the permission and the new value are checked again before the Worker writes.
import { DIRECT_PERMISSION_DEFINITIONS } from '../../functions/src/permissionCatalog.js';
import { MANAGER_ONLY } from '../../functions/src/schoolRoleCatalog.js';

const SAFE_ID = /^[\w-]{1,128}$/u;
const PROTECTED_ROLES = new Set(['principal', 'institution_manager', 'global_admin', 'platform_admin']);
// Permissions that only the principal's own role carries, or that reach beyond one school.
const BLOCKED_KEYS = new Set([...MANAGER_ONLY, 'schools_manage', 'settings_edit']);
const OPERATIONS = new Set(['permission', 'role', 'active', 'profile']);

// The permission and its old-style twin (students.update and students_update) change together, as on the screen.
// Two permissions that the screen shows under one name (עריכת תלמידים) are granted and removed together.
export function permissionKeysFor(permission) {
  const definition = DIRECT_PERMISSION_DEFINITIONS.find(item => item.keys.includes(permission));
  if (!definition) return null;
  const keys = [...new Set(DIRECT_PERMISSION_DEFINITIONS.filter(item => item.label === definition.label && item.group === definition.group).flatMap(item => item.keys))];
  return keys.some(key => BLOCKED_KEYS.has(key)) ? null : keys;
}

export function parseStaffChange(body = {}) {
  const operation = String(body.operation || '');
  if (!OPERATIONS.has(operation) || !SAFE_ID.test(body.userId || '') || !SAFE_ID.test(body.requestId || '')) return null;
  const change = { operation, userId: body.userId, requestId: body.requestId };
  if (operation === 'permission') {
    if (typeof body.permission !== 'string' || typeof body.granted !== 'boolean') return null;
    return { ...change, permission: body.permission, granted: body.granted };
  }
  if (operation === 'role') return ['viewer', 'editor'].includes(body.role) ? { ...change, role: body.role } : null;
  if (operation === 'active') return typeof body.active === 'boolean' ? { ...change, active: body.active } : null;
  const fullName = typeof body.fullName === 'string' ? body.fullName.replace(/\s+/gu, ' ').trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if ((!fullName && !phone) || (fullName && (fullName.length < 2 || fullName.length > 120)) || phone.length > 32 || (phone && !/^[\d\s+()-]+$/u.test(phone))) return null;
  return { ...change, ...(fullName ? { fullName } : {}), ...(phone ? { phone } : {}) };
}

const schoolsOf = user => new Set([...(user?.schoolIds || []), user?.schoolId].filter(Boolean));

// Returns an error code, or '' when the change may be written.
export function staffChangeProblem({ actor, target, schoolId, change }) {
  if (!actor?.manager) return 'permission-denied';
  if (!SAFE_ID.test(schoolId || '') || !change) return 'invalid-input';
  if (change.userId === actor.uid) return 'staff-protected';
  if (!target) return 'staff-not-found';
  if (!schoolsOf(target).has(schoolId)) return 'staff-protected';
  if (PROTECTED_ROLES.has(target.role) || PROTECTED_ROLES.has(target.rolesBySchool?.[schoolId])) return 'staff-protected';
  if (!['viewer', 'editor'].includes(target.role || 'viewer') || !['viewer', 'editor'].includes(target.rolesBySchool?.[schoolId] || 'viewer')) return 'staff-protected';
  if (target.globalAdmin === true || target.isGlobalAdmin === true || target.accountStatus === 'deleting') return 'staff-protected';
  if (change.operation === 'permission' && !permissionKeysFor(change.permission)) return 'permission-not-allowed';
  if (change.operation === 'active') {
    if (!['active', 'disabled'].includes(target.accountStatus || 'active')) return 'invalid-state';
    // accountStatus is one switch for every school the person belongs to.
    if (!change.active && schoolsOf(target).size > 1) return 'multi-school';
  }
  return '';
}

// What changes on the user record: `updates` holds the new values, `mask` the only fields written.
export function staffChangePlan({ target, schoolId, change }) {
  if (change.operation === 'permission') {
    const keys = permissionKeysFor(change.permission);
    return {
      updates: { permissions: Object.fromEntries(keys.map(key => [key, change.granted])) },
      mask: keys.map(key => fieldPath('permissions', key)),
      previous: { granted: keys.every(key => target.permissions?.[key] === true) },
      membershipRole: '',
    };
  }
  if (change.operation === 'role') {
    const single = schoolsOf(target).size === 1;
    return {
      updates: { rolesBySchool: { [schoolId]: change.role }, ...(single ? { role: change.role } : {}) },
      mask: [fieldPath('rolesBySchool', schoolId), ...(single ? ['role'] : [])],
      previous: { role: target.rolesBySchool?.[schoolId] || target.role || 'viewer' },
      membershipRole: change.role,
    };
  }
  if (change.operation === 'active') {
    return { updates: { accountStatus: change.active ? 'active' : 'disabled' }, mask: ['accountStatus'], previous: { active: (target.accountStatus || 'active') === 'active' }, membershipRole: '' };
  }
  const updates = Object.fromEntries(['fullName', 'phone'].filter(key => change[key]).map(key => [key, change[key]]));
  return { updates, mask: Object.keys(updates), previous: Object.fromEntries(Object.keys(updates).map(key => [key, target[key] || ''])), membershipRole: '' };
}

// Firestore field paths quote any segment that is not a plain identifier (tasks.create, a school id with a dash).
export function fieldPath(...segments) {
  return segments.map(segment => (/^[A-Za-z_][A-Za-z_0-9]*$/u.test(segment) ? segment : `\`${String(segment).replace(/[`\\]/gu, match => `\\${match}`)}\``)).join('.');
}

// The tool keys a person holds, from every place the app reads them: the defaults every teacher has,
// the person's own permission map, their custom roles and their access profile (any scope).
// Used only to choose which tools Zoki may PROPOSE; the browser card and Firestore rules still decide.
export const DEFAULT_TOOL_KEYS = Object.freeze(['calendar.view', 'calendar_view', 'tasks.viewOwn', 'tasks_view', 'tasks.viewTeam', 'tasks.create']);
export function toolCapabilityKeys({ accessProfile = null, permissions = {}, roles = [] } = {}) {
  const held = new Set(DEFAULT_TOOL_KEYS);
  const grant = map => Object.entries(map || {}).forEach(([key, value]) => { if (value === true) held.add(key); });
  roles.filter(role => role && role.status !== 'archived').forEach(role => grant(role.permissions));
  grant(accessProfile?.school);
  grant(accessProfile?.assigned);
  grant(accessProfile?.homeroom);
  Object.values(accessProfile?.classes || {}).forEach(grant);
  // The person's own map is applied last, as in the app: an explicit false removes a default.
  Object.entries(permissions || {}).forEach(([key, value]) => { if (value === true) held.add(key); else if (value === false) held.delete(key); });
  // Old and new names of the same permission count as one.
  for (const definition of DIRECT_PERMISSION_DEFINITIONS) if (definition.keys.some(key => held.has(key))) definition.keys.forEach(key => held.add(key));
  return [...held];
}

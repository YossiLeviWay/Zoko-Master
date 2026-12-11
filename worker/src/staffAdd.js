// Adding a staff member without Cloud Functions (the free Firebase plan has none).
// The Worker checks the caller's role from their own user record, creates the sign-in account,
// and Firebase itself emails the new person a link to set their own password. Nobody types
// a password for someone else, and the browser never writes another person's profile.
import { ALL_PERMISSION_KEYS } from '../../functions/src/permissionCatalog.js';
import { MANAGER_ONLY, SCHOOL_ROLES } from '../../functions/src/schoolRoleCatalog.js';

const SAFE_ID = /^[\w-]{1,128}$/u;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/u;
const BLOCKED = new Set([...MANAGER_ONLY, 'schools_manage', 'settings_edit']);
const GRANTABLE = new Set(ALL_PERMISSION_KEYS.filter(key => !BLOCKED.has(key) && !key.startsWith('forum.')));
const PRESETS = new Set(['teacher', 'homeroom', 'leadership', 'custom', ...SCHOOL_ROLES.map(role => role.id)]);

export const normalizeEmail = value => String(value || '').trim().toLowerCase();

const positive = map => {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
  const entries = Object.entries(map);
  if (entries.some(([key, value]) => !GRANTABLE.has(key) || typeof value !== 'boolean')) return null;
  return Object.fromEntries(entries.filter(([, value]) => value === true));
};

function cleanProfile(profile) {
  if (profile === undefined || profile === null) return { value: null };
  if (typeof profile !== 'object' || profile.version !== 1 || !PRESETS.has(profile.presetId)) return { error: true };
  const extra = Object.keys(profile).filter(key => !['version', 'presetId', 'school', 'assigned', 'homeroom', 'classes'].includes(key));
  if (extra.length) return { error: true };
  const school = positive(profile.school || {});
  const assigned = positive(profile.assigned || {});
  const homeroom = positive(profile.homeroom || {});
  const classEntries = Object.entries(profile.classes || {});
  if (!school || !assigned || !homeroom || classEntries.length > 100 || classEntries.some(([id]) => !SAFE_ID.test(id))) return { error: true };
  const classes = {};
  for (const [id, map] of classEntries) {
    const clean = positive(map);
    if (!clean) return { error: true };
    classes[id] = clean;
  }
  return { value: { version: 1, presetId: profile.presetId, school, assigned, homeroom, classes } };
}

const ids = (value, max) => (value === undefined ? [] : Array.isArray(value) && value.length <= max && value.every(item => typeof item === 'string' && SAFE_ID.test(item)) ? [...new Set(value)] : null);

// Returns the cleaned request, or null when any part of it is not what the screen sends.
export function parseStaffAdd(body = {}) {
  const schoolId = String(body.schoolId || '');
  const email = normalizeEmail(body.email);
  const fullName = String(body.fullName || '').replace(/\s+/gu, ' ').trim();
  const role = body.role === undefined ? 'viewer' : body.role;
  const message = String(body.message || '').trim();
  const jobTitle = String(body.jobTitle || '').trim() || (message.length <= 60 ? message : '');
  const customRoleIds = ids(body.customRoleIds, 20);
  const teamIds = ids(body.teamIds, 50);
  const permissions = positive(body.permissions || {});
  const profile = cleanProfile(body.accessProfile);
  if (!SAFE_ID.test(schoolId) || !EMAIL.test(email) || fullName.length < 2 || fullName.length > 120) return null;
  if (!['viewer', 'editor'].includes(role) || jobTitle.length > 80 || !customRoleIds || !teamIds || !permissions || profile.error) return null;
  return { schoolId, email, fullName, role, jobTitle, customRoleIds, teamIds, permissions, accessProfile: profile.value };
}

const holds = (actor, keys) => keys.some(key => actor?.permissions?.[key] === true);

// '' when the caller may add this person, otherwise an error code.
// A principal may add anyone with any ordinary access; a teacher who was given "שליחת הזמנות"
// may add a plain viewer only, without extra permissions, roles or an access profile.
export function staffAddProblem({ actor, request }) {
  if (!request) return 'invalid-argument';
  if (actor?.manager) return '';
  if (!holds(actor, ['staff.invite', 'staff_invite'])) return 'permission-denied';
  const grantsMore = request.role !== 'viewer' || request.customRoleIds.length || Object.keys(request.permissions).length;
  return grantsMore ? 'permission-denied' : '';
}

const schoolsOf = user => new Set([...(user?.schoolIds || []), user?.schoolId].filter(Boolean));

// The fields written for the person. `existing` is the user record when the email already has an account.
export function staffAddPlan({ request: asked, uid, existing = null, actorId, manager = false }) {
  // Only a principal sets an access profile; for anyone else the person starts as a plain viewer.
  const request = manager ? asked : { ...asked, accessProfile: null };
  const current = existing || {};
  if (schoolsOf(current).has(request.schoolId)) return { problem: 'email-already-member' };
  if (['deleting'].includes(current.accountStatus)) return { problem: 'email-already-member' };
  const single = !existing || schoolsOf(current).size === 0;
  const user = {
    uid,
    email: request.email,
    fullName: existing?.fullName || request.fullName,
    role: single ? request.role : (current.role || request.role),
    schoolId: current.schoolId || request.schoolId,
    schoolIds: [...new Set([...(current.schoolIds || []), request.schoolId])],
    rolesBySchool: { ...(current.rolesBySchool || {}), [request.schoolId]: request.role },
    customRoleIds: [...new Set([...(current.customRoleIds || []), ...request.customRoleIds])],
    customRoleAssignments: { ...(current.customRoleAssignments || {}), [request.schoolId]: request.customRoleIds },
    teamIds: [...new Set([...(current.teamIds || []), ...request.teamIds])],
    permissions: { ...(current.permissions || {}), ...request.permissions },
    ...(request.accessProfile ? { accessProfilesBySchool: { ...(current.accessProfilesBySchool || {}), [request.schoolId]: request.accessProfile } } : {}),
    ...(request.jobTitle ? { jobTitlesBySchool: { ...(current.jobTitlesBySchool || {}), [request.schoolId]: request.jobTitle }, ...(single ? { jobTitle: request.jobTitle } : {}) } : {}),
    accountStatus: existing ? (current.accountStatus || 'active') : 'active',
  };
  const membership = { schoolId: request.schoolId, userId: uid, role: request.role, customRoleIds: request.customRoleIds, teamIds: request.teamIds, classIds: [], status: 'active', invitedBy: actorId, source: 'staff-add' };
  return { user, membership, mask: Object.keys(user) };
}

// '' when the caller may have Firebase email this person a link to set a new password.
export function staffResetProblem({ actor, target, schoolId }) {
  if (!target || !schoolsOf(target).has(schoolId) || !target.email) return 'staff-not-found';
  if (actor?.manager) return '';
  if (!holds(actor, ['staff.resetPassword'])) return 'permission-denied';
  const targetRole = target.rolesBySchool?.[schoolId] || target.role;
  return ['principal', 'institution_manager'].includes(targetRole) ? 'permission-denied' : '';
}

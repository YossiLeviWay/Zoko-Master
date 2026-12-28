// The browser side of the school's role map: who fills each role, and which topics belong to whom.
// The Worker decides and writes; the last answer is kept in memory so a task can be matched without another request.
import { staffWorkerPost } from './zokiClaudeService.js';
import { subscribePrivateSession } from '../utils/browserPrivacy.js';

const known = new Map();
subscribePrivateSession(() => known.clear());
const roles = (schoolId, action, payload = {}) => staffWorkerPost('/v1/zoki/roles', { ...payload, schoolId, action });
const keep = async (schoolId, request) => {
  const result = await request;
  known.set(schoolId, { ...known.get(schoolId), ...result });
  return known.get(schoolId);
};

export const loadRoles = schoolId => keep(schoolId, roles(schoolId, 'open'));
export const knownRoles = async schoolId => known.get(schoolId) || loadRoles(schoolId);
export const answerRoleCheck = (schoolId, id, status) => roles(schoolId, 'check', { id, status });
export const saveRole = (schoolId, roleId, { userIds = [], none = false } = {}) => keep(schoolId, roles(schoolId, 'role', { roleId, userIds, none }));
export const saveTopic = (schoolId, phrase, userId = '') => keep(schoolId, roles(schoolId, 'topic', { phrase, userId }));
export const tellAssigned = (schoolId, { taskId, title, userId }) => roles(schoolId, 'assigned', { taskId, title, userId });

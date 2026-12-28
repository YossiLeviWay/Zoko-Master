// A task Zoki prepares without an owner gets the person who is responsible for its topic. The principal still sees and approves the card.
import { whoFor } from '../../worker/src/roleMap.js';

const knownRoles = async schoolId => (await import('./zokiRolesService.js')).knownRoles(schoolId);

export async function suggestOwner(schoolId, resolved, load = knownRoles) {
  const { proposal, labels } = resolved;
  if (proposal?.tool !== 'create_school_task' || proposal.input.assigneeId || proposal.input.teamId) return resolved;
  const data = await load(schoolId).catch(() => null);
  const match = data?.map ? whoFor(`${proposal.input.title || ''} ${proposal.input.description || ''}`, data.map, data.classes) : null;
  // Two holders of one role: Zoki asks which one after the task is saved.
  if (match?.people.length !== 1 || !data.staff?.some(person => person.id === match.people[0].uid)) return resolved;
  proposal.input.assigneeId = match.people[0].uid;
  labels[match.people[0].uid] = `${match.people[0].name} (${match.reason})`;
  return resolved;
}

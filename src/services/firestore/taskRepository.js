import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  orderBy,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { schoolCollection, schoolDoc } from './paths.js';
import { announceTask } from '../../utils/zokiGreeting.js';

export const TASK_SCOPES = Object.freeze({
  PERSONAL: 'personal',
  ASSIGNED: 'assigned',
  TEAM: 'team',
  INSTITUTION: 'institution',
});

function safeString(value, fallback = '') {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function safeIdList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter(item => typeof item === 'string' || typeof item === 'number')
    .map(String)
    .filter(Boolean))];
}

function safeDateValue(value) {
  if (typeof value === 'string') return value;
  let date = value instanceof Date ? value : null;
  if (!date && typeof value?.toDate === 'function') {
    try { date = value.toDate(); } catch { date = null; }
  }
  return date instanceof Date && !Number.isNaN(date.getTime())
    ? date.toISOString().slice(0, 10)
    : '';
}

function safeWorkPlanSteps(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 30).map((step, index) => ({
    id: safeString(step?.id, `step_${index + 1}`).slice(0, 60),
    phase: safeString(step?.phase, 'ביצוע').slice(0, 80),
    title: safeString(step?.title).trim().slice(0, 180),
    party: safeString(step?.party).slice(0, 80),
    dueDate: safeDateValue(step?.dueDate || step?.date),
    status: ['todo', 'in_progress', 'done'].includes(step?.status) ? step.status : 'todo',
    responsibleIds: safeIdList(step?.responsibleIds).slice(0, 10),
    teamId: safeString(step?.teamId).slice(0, 128),
    dependencyStepId: safeString(step?.dependencyStepId || step?.dependencyId).slice(0, 60),
    order: Number.isFinite(Number(step?.order)) ? Math.max(0, Math.round(Number(step.order))) : index,
    relativeDays: Number.isFinite(Number(step?.relativeDays)) ? Math.max(-365, Math.min(365, Math.round(Number(step.relativeDays)))) : 0,
    suggestedParties: Array.isArray(step?.suggestedParties) ? step.suggestedParties.slice(0, 10).map(party => ({
      id: safeString(party?.id).slice(0, 128),
      name: safeString(party?.name).slice(0, 120),
      jobTitle: safeString(party?.jobTitle).slice(0, 120),
      source: party?.source === 'team' ? 'team' : 'staff',
    })).filter(party => party.id && party.name) : [],
  })).filter(step => step.title);
}

export function isTaskComplete(task) {
  return task?.status === 'done' || task?.status === 'completed';
}

export function taskDueDate(task) {
  return safeDateValue(task?.dueDate || task?.dueAt);
}

export function normalizeOrganizationTask(item, storageMode = 'nested') {
  return {
    ...item,
    id: safeString(item.id),
    title: safeString(item.title, safeString(item.name, 'משימה ללא כותרת')),
    description: safeString(item.description),
    priority: safeString(item.priority, 'medium'),
    status: safeString(item.status, 'todo'),
    dueDate: safeDateValue(item.dueDate || item.dueAt),
    startDate: safeDateValue(item.startDate),
    endDate: safeDateValue(item.endDate),
    completionCriteria: safeString(item.completionCriteria),
    reminderAt: safeString(item.reminderAt),
    assigneeIds: safeIdList(item.assigneeIds),
    participantIds: safeIdList(item.participantIds),
    responsibleIds: safeIdList(item.responsibleIds),
    partnerIds: safeIdList(item.partnerIds),
    informedIds: safeIdList(item.informedIds),
    classIds: safeIdList(item.classIds),
    workPlanSteps: safeWorkPlanSteps(item.workPlanSteps),
    pinnedBy: safeIdList(item.pinnedBy),
    tags: safeIdList(item.tags),
    scope: safeString(item.scope, TASK_SCOPES.TEAM),
    assigneeType: safeString(item.assigneeType),
    teamId: safeString(item.teamId),
    assigneeTeamId: safeString(item.assigneeTeamId),
    createdBy: safeString(item.createdBy),
    createdByName: safeString(item.createdByName),
    assignedByName: safeString(item.assignedByName),
    sourceTaskId: safeString(item.sourceTaskId),
    initiativeId: safeString(item.initiativeId),
    milestoneId: safeString(item.milestoneId),
    workflowType: safeString(item.workflowType),
    communicationStatus: safeString(item.communicationStatus),
    communicationDraftId: safeString(item.communicationDraftId),
    communicationTrackingId: safeString(item.communicationTrackingId),
    communicationSubject: safeString(item.communicationSubject),
    externalRecipientLabel: safeString(item.externalRecipientLabel),
    linkedContextType: safeString(item.linkedContextType),
    linkedContextId: safeString(item.linkedContextId),
    linkedContextLabel: safeString(item.linkedContextLabel),
    nextFollowUpAt: safeString(item.nextFollowUpAt),
    attachedFileId: safeString(item.attachedFileId),
    attachedFileName: safeString(item.attachedFileName),
    _storageMode: storageMode,
    _source: 'organization',
    _key: `organization:${storageMode}:${safeString(item.id)}`,
  };
}

export function normalizePersonalTask(item) {
  return {
    ...item,
    id: safeString(item.id),
    title: safeString(item.title, safeString(item.name, 'משימה ללא כותרת')),
    description: safeString(item.description),
    priority: safeString(item.priority, 'medium'),
    status: safeString(item.status, 'todo'),
    dueDate: safeDateValue(item.dueDate || item.dueAt),
    startDate: safeDateValue(item.startDate),
    endDate: safeDateValue(item.endDate),
    completionCriteria: safeString(item.completionCriteria),
    reminderAt: safeString(item.reminderAt),
    assigneeIds: [],
    participantIds: safeIdList(item.participantIds),
    responsibleIds: safeIdList(item.responsibleIds),
    partnerIds: safeIdList(item.partnerIds),
    informedIds: safeIdList(item.informedIds),
    classIds: safeIdList(item.classIds),
    workPlanSteps: safeWorkPlanSteps(item.workPlanSteps),
    pinnedBy: safeIdList(item.pinnedBy),
    tags: safeIdList(item.tags),
    attachedFileId: safeString(item.attachedFileId),
    attachedFileName: safeString(item.attachedFileName),
    sourceTaskId: safeString(item.sourceTaskId),
    initiativeId: safeString(item.initiativeId),
    milestoneId: safeString(item.milestoneId),
    workflowType: safeString(item.workflowType),
    communicationStatus: safeString(item.communicationStatus),
    communicationDraftId: safeString(item.communicationDraftId),
    communicationTrackingId: safeString(item.communicationTrackingId),
    communicationSubject: safeString(item.communicationSubject),
    externalRecipientLabel: safeString(item.externalRecipientLabel),
    linkedContextType: safeString(item.linkedContextType),
    linkedContextId: safeString(item.linkedContextId),
    linkedContextLabel: safeString(item.linkedContextLabel),
    nextFollowUpAt: safeString(item.nextFollowUpAt),
    scope: TASK_SCOPES.PERSONAL,
    assigneeType: 'personal',
    _storageMode: 'personal',
    _source: 'personal',
    _key: `personal:${safeString(item.id)}`,
  };
}

function personalTasksCollection(db, uid) {
  return collection(db, 'users', uid, 'personalTasks');
}

// The rules let a person list their own tasks only when the query itself says they are their own.
function personalTasksQuery(db, uid, schoolId) {
  return query(personalTasksCollection(db, uid), where('schoolId', '==', schoolId), where('scope', '==', TASK_SCOPES.PERSONAL), where('ownerId', '==', uid), where('createdBy', '==', uid));
}

function personalTaskDoc(db, uid, taskId) {
  return doc(db, 'users', uid, 'personalTasks', taskId);
}

function organizationTaskDoc(db, schoolId, task) {
  return task._storageMode === 'legacy'
    ? doc(db, `tasks_${schoolId}`, task.id)
    : schoolDoc(db, schoolId, 'tasks', task.id, 'nested');
}

function taskChatCollection(db, schoolId, task) {
  return collection(organizationTaskDoc(db, schoolId, task), 'chat');
}

export function taskChatReceiptId(schoolId, task) {
  return `${schoolId}__${task._storageMode || 'nested'}__${task.id}`;
}

function taskChatReceiptDoc(db, uid, schoolId, task) {
  return doc(db, 'users', uid, 'taskChatReceipts', taskChatReceiptId(schoolId, task));
}

function subscribeToQuerySet(queryEntries, normalize, onData, onError) {
  const resultSets = new Map();
  const emit = () => {
    const merged = new Map();
    [...resultSets.entries()].sort(([left], [right]) => left - right)
      .forEach(([, items]) => items.forEach(item => merged.set(item.id, item)));
    onData([...merged.values()].filter(task => task.status !== 'archived'));
  };

  const unsubscribers = queryEntries.map((entry, index) => onSnapshot(
    entry.query,
    snapshot => {
      resultSets.set(index, snapshot.docs.map(item => normalize(
        { ...item.data(), id: item.id },
        entry.storageMode,
      )));
      emit();
    },
    onError,
  ));
  return () => unsubscribers.forEach(unsubscribe => unsubscribe());
}

export function subscribePersonalTasks({ db, uid, schoolId, onData, onError }) {
  if (!uid || !schoolId) return () => undefined;
  return subscribeToQuerySet(
    [{ query: personalTasksQuery(db, uid, schoolId), storageMode: 'personal' }],
    normalizePersonalTask,
    onData,
    onError,
  );
}

export function subscribeOrganizationTasks({
  db,
  schoolId,
  uid,
  teamIds = [],
  canViewAll = false,
  historyLimit = 0,
  onData,
  onError,
}) {
  if (!uid || !schoolId) return () => undefined;
  const taskCollections = [
    { ref: collection(db, `tasks_${schoolId}`), storageMode: 'legacy' },
    { ref: schoolCollection(db, schoolId, 'tasks', 'nested'), storageMode: 'nested' },
  ];
  const paged = entries => historyLimit > 0 ? entries.flatMap(entry => [
    { ...entry, query: query(entry.query, where('status', 'in', ['todo', 'in_progress'])) },
    { ...entry, query: query(entry.query, where('status', 'in', ['done', 'completed']), orderBy('updatedAt', 'desc'), limit(historyLimit)) },
  ]) : entries;
  if (canViewAll) {
    return subscribeToQuerySet(
      paged(taskCollections.map(item => ({ query: item.ref, storageMode: item.storageMode }))),
      normalizeOrganizationTask,
      onData,
      onError,
    );
  }

  const queryEntries = taskCollections.flatMap(item => [
    { query: query(item.ref, where('assigneeType', '==', 'all_school')), storageMode: item.storageMode },
    { query: query(item.ref, where('assigneeIds', 'array-contains', uid)), storageMode: item.storageMode },
    { query: query(item.ref, where('participantIds', 'array-contains', uid)), storageMode: item.storageMode },
    { query: query(item.ref, where('createdBy', '==', uid)), storageMode: item.storageMode },
    ...teamIds.map(teamId => ({
      query: query(item.ref, where('assigneeTeamId', '==', teamId)),
      storageMode: item.storageMode,
    })),
  ]);
  return subscribeToQuerySet(paged(queryEntries), normalizeOrganizationTask, onData, onError);
}

// One read of every task the person may see, from both places tasks are stored. Someone without
// school-wide access may not read a whole collection, so their own tasks are asked for instead.
export async function listVisibleTasks({ db, schoolId, uid, teamIds = [] }) {
  const read = async (ref, storageMode) => {
    const normalize = snap => snap.docs.map(item => normalizeOrganizationTask({ ...item.data(), id: item.id }, storageMode));
    try { return normalize(await getDocs(ref)); } catch { /* not allowed to read them all */ }
    const parts = await Promise.all([
      where('assigneeType', '==', 'all_school'),
      where('assigneeIds', 'array-contains', uid),
      where('participantIds', 'array-contains', uid),
      where('createdBy', '==', uid),
      ...teamIds.map(teamId => where('assigneeTeamId', '==', teamId)),
    ].map(rule => getDocs(query(ref, rule)).then(normalize).catch(() => [])));
    return parts.flat();
  };
  const [legacy, nested, personal] = await Promise.all([
    read(collection(db, `tasks_${schoolId}`), 'legacy'),
    read(schoolCollection(db, schoolId, 'tasks', 'nested'), 'nested'),
    uid ? getDocs(personalTasksQuery(db, uid, schoolId))
      .then(snap => snap.docs.map(item => normalizePersonalTask({ ...item.data(), id: item.id }))).catch(() => []) : [],
  ]);
  // The same id in both places is one task; the newer place wins, as on the tasks screen.
  const byId = new Map([...legacy, ...nested].map(task => [task.id, task]));
  return [...byId.values(), ...personal].filter(task => task.status !== 'archived');
}

export function subscribeTaskChatReceipts({ db, uid, onData, onError }) {
  if (!uid) return () => undefined;
  return onSnapshot(collection(db, 'users', uid, 'taskChatReceipts'), snapshot => {
    onData(Object.fromEntries(snapshot.docs.map(item => [item.id, item.data()])));
  }, onError);
}

export function subscribeTaskChat({ db, schoolId, task, onData, onError }) {
  return onSnapshot(query(taskChatCollection(db, schoolId, task)), snapshot => {
    const messages = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
    messages.sort((left, right) => {
      const leftMillis = left.createdAt?.toMillis?.() || 0;
      const rightMillis = right.createdAt?.toMillis?.() || 0;
      return leftMillis - rightMillis;
    });
    onData(messages);
  }, onError);
}

export async function markTaskChatRead({ db, schoolId, uid, task }) {
  if (!uid || !schoolId || !task?.id) return;
  await setDoc(taskChatReceiptDoc(db, uid, schoolId, task), {
    userId: uid,
    schoolId,
    taskId: task.id,
    storageMode: task._storageMode || 'nested',
    readAt: serverTimestamp(),
  }, { merge: true });
}

export async function sendTaskChatMessage({ db, schoolId, task, user, text }) {
  const cleanText = String(text || '').trim();
  if (!user?.uid || !schoolId || !task?.id || !cleanText) throw new Error('Invalid task message');
  const taskRef = organizationTaskDoc(db, schoolId, task);
  const messageRef = doc(taskChatCollection(db, schoolId, task));
  const receiptRef = taskChatReceiptDoc(db, user.uid, schoolId, task);
  const batch = writeBatch(db);
  batch.set(messageRef, {
    text: cleanText.slice(0, 4000),
    author: user.fullName || 'משתמש',
    authorId: user.uid,
    createdAt: serverTimestamp(),
  });
  batch.update(taskRef, {
    lastChatMessageAt: serverTimestamp(),
    lastChatMessageBy: user.uid,
    lastChatPreview: cleanText.slice(0, 120),
    updatedAt: serverTimestamp(),
  });
  batch.set(receiptRef, {
    userId: user.uid,
    schoolId,
    taskId: task.id,
    storageMode: task._storageMode || 'nested',
    readAt: serverTimestamp(),
  }, { merge: true });
  await batch.commit();
  return messageRef.id;
}

function editableFields(input) {
  return {
    title: input.title.trim(),
    description: input.description?.trim() || '',
    priority: input.priority || 'medium',
    status: input.status || 'todo',
    dueDate: input.dueDate || '',
    startDate: input.startDate || '',
    endDate: input.endDate || '',
    completionCriteria: input.completionCriteria?.trim().slice(0, 1000) || '',
    reminderAt: input.reminderAt || '',
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 20) : [],
    attachedFileId: input.attachedFileId || '',
    attachedFileName: input.attachedFileName || '',
    initiativeId: input.initiativeId || '',
    milestoneId: input.initiativeId ? input.milestoneId || '' : '',
    responsibleIds: safeIdList(input.responsibleIds).slice(0, 50),
    partnerIds: safeIdList(input.partnerIds).slice(0, 50),
    informedIds: safeIdList(input.informedIds).slice(0, 50),
    workPlanSteps: safeWorkPlanSteps(input.workPlanSteps),
    classIds: safeIdList(input.classIds).slice(0, 50),
    creationSource: input.creationSource === 'agent' ? 'agent' : 'manual',
    agentSessionId: safeString(input.agentSessionId).slice(0, 128),
  };
}

export async function createPersonalTask({ db, schoolId, user, input, requestId, askWho = true }) {
  if (!user?.uid || !schoolId || !input.title?.trim()) throw new Error('Invalid personal task');
  const data = {
    ...editableFields(input),
    scope: TASK_SCOPES.PERSONAL,
    schoolId,
    ownerId: user.uid,
    createdBy: user.uid,
    createdByName: user.fullName || '',
    assigneeIds: [],
    teamId: '',
    assigneeTeamId: '',
    completedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(input.sourceTaskId ? { sourceTaskId: input.sourceTaskId } : {}),
  };
  // `askWho: false`: the person already said the task is their own.
  const announce = ref => { if (askWho) announceTask(schoolId, ref.id); return ref; };
  if (!requestId) return announce(await addDoc(personalTasksCollection(db, user.uid), data));
  if (!/^[\w-]{1,128}$/.test(requestId)) throw new Error('Invalid request');
  const ref = doc(personalTasksCollection(db, user.uid), `quick_${requestId}`);
  // A retry targets the same document. Rules reject resetting creation fields;
  // recover only when the server confirms the exact original task exists.
  try { await setDoc(ref, data); }
  catch (error) {
    const existing = await getDocFromServer(ref).catch(() => null);
    const saved = existing?.data();
    if (!saved || saved.ownerId !== user.uid || saved.schoolId !== schoolId || saved.title !== data.title) throw error;
  }
  return announce(ref);
}

export async function createOrganizationTask({ db, schoolId, user, input }) {
  if (!user?.uid || !schoolId || !input.title?.trim()) throw new Error('Invalid task');
  const scope = [TASK_SCOPES.ASSIGNED, TASK_SCOPES.INSTITUTION].includes(input.scope)
    ? input.scope
    : TASK_SCOPES.TEAM;
  const assigneeIds = scope === TASK_SCOPES.ASSIGNED ? input.assigneeIds?.slice(0, 1) || [] : [];
  const teamId = scope === TASK_SCOPES.TEAM ? input.teamId || input.assigneeTeamId || '' : '';
  const participantIds = [...new Set([
    ...(input.memberIds || input.participantIds || []),
    ...safeIdList(input.responsibleIds),
    ...safeIdList(input.partnerIds),
    ...safeIdList(input.informedIds),
  ])].slice(0, 50);
  const created = await addDoc(schoolCollection(db, schoolId, 'tasks'), {
    ...editableFields(input),
    scope,
    schoolId,
    ownerId: '',
    createdBy: user.uid,
    createdByName: user.fullName || '',
    assigneeType: scope === TASK_SCOPES.ASSIGNED ? 'individual'
      : scope === TASK_SCOPES.INSTITUTION ? 'all_school' : 'team',
    assigneeIds,
    participantIds,
    teamId,
    assigneeTeamId: teamId,
    completedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(input.sourceTaskId ? { sourceTaskId: input.sourceTaskId } : {}),
  });
  if (!assigneeIds.length && !teamId) announceTask(schoolId, created.id);
  return created;
}

export async function updateTask({ db, schoolId, uid, task, input }) {
  if (task.assignmentVersion === 2 && task._source === 'organization') {
    const { workspaceAction, newRequestId } = await import('./taskWorkspaceRepository.js');
    return workspaceAction({ schoolId, requestId: newRequestId(), operation: 'edit', taskId: task.id, storage: task._storageMode || 'nested', title: input.title, description: input.description || '', dueDate: input.dueDate || '', details: { priority: input.priority || 'medium', startDate: input.startDate || '', endDate: input.endDate || '', reminderAt: input.reminderAt || '', completionCriteria: input.completionCriteria || '' } });
  }
  const taskRef = task._source === 'personal'
    ? personalTaskDoc(db, uid, task.id)
    : organizationTaskDoc(db, schoolId, task);
  const requestedAssigneeIds = safeIdList(input.assigneeIds).slice(0, 50);
  const organizationAssignment = task._source === 'organization' ? {
    scope: [TASK_SCOPES.ASSIGNED, TASK_SCOPES.INSTITUTION].includes(input.scope) ? input.scope : TASK_SCOPES.TEAM,
    assigneeType: input.scope === TASK_SCOPES.ASSIGNED ? 'individual'
      : input.scope === TASK_SCOPES.INSTITUTION ? 'all_school' : 'team',
    assigneeIds: input.scope === TASK_SCOPES.ASSIGNED
      ? (safeIdList(task.assigneeIds).length > 1 && requestedAssigneeIds.length <= 1 ? safeIdList(task.assigneeIds).slice(0, 50) : requestedAssigneeIds)
      : [],
    lastAssignedStaffId: requestedAssigneeIds[0] || safeIdList(task.assigneeIds)[0] || '',
    participantIds: [...new Set([
      ...(input.memberIds || input.participantIds || []),
      ...safeIdList(input.responsibleIds),
      ...safeIdList(input.partnerIds),
      ...safeIdList(input.informedIds),
    ])].slice(0, 50),
    teamId: input.scope === TASK_SCOPES.TEAM ? input.teamId || input.assigneeTeamId || '' : '',
    assigneeTeamId: input.scope === TASK_SCOPES.TEAM ? input.teamId || input.assigneeTeamId || '' : '',
  } : {};
  return updateDoc(taskRef, {
    ...editableFields(input),
    ...organizationAssignment,
    completedAt: isTaskComplete(input) ? task.completedAt || serverTimestamp() : null,
    updatedAt: serverTimestamp(),
  });
}

// Changes only the given fields. updateTask saves a whole form, so a partial input there would reset the assignment.
export async function patchTaskFields({ db, schoolId, uid, task, fields }) {
  const patch = Object.fromEntries(['title', 'description', 'dueDate', 'priority']
    .filter(key => fields[key] !== undefined).map(key => [key, fields[key]]));
  if (task.assignmentVersion === 2 && task._source === 'organization') {
    return updateTask({ db, schoolId, uid, task, input: { ...task, ...patch } });
  }
  const taskRef = task._source === 'personal'
    ? personalTaskDoc(db, uid, task.id)
    : organizationTaskDoc(db, schoolId, task);
  return updateDoc(taskRef, { ...patch, updatedAt: serverTimestamp() });
}

export async function updateTaskStatus({ db, schoolId, uid, task, status }) {
  if (task._source === 'organization' && task.assignmentVersion === 2) {
    const { workspaceAction, newRequestId } = await import('./taskWorkspaceRepository.js');
    return workspaceAction({ schoolId, requestId: newRequestId(), operation: 'progress', taskId: task.id, storage: task._storageMode || 'nested', status: status === 'completed' ? 'done' : status });
  }
  const taskRef = task._source === 'personal'
    ? personalTaskDoc(db, uid, task.id)
    : organizationTaskDoc(db, schoolId, task);
  return updateDoc(taskRef, {
    status,
    completedAt: status === 'done' || status === 'completed' ? serverTimestamp() : null,
    updatedAt: serverTimestamp(),
  });
}

export async function updateTaskAssignee({ db, schoolId, task, staffId, assigned, actorId }) {
  if (task.assignmentVersion === 2) {
    const { workspaceAction, newRequestId } = await import('./taskWorkspaceRepository.js');
    return workspaceAction({ schoolId, requestId: newRequestId(), operation: assigned ? 'move' : 'unassign', taskId: task.id, storage: task._storageMode || 'nested', recipientIds: assigned ? [staffId] : [], userId: staffId, confirmed: true });
  }
  if (task?._source !== 'organization' || !staffId) throw new Error('Invalid task assignment');
  const taskRef = organizationTaskDoc(db, schoolId, task);
  const currentAssignees = safeIdList(task.assigneeIds);
  const nextAssignees = assigned
    ? safeIdList([...currentAssignees, staffId]).slice(0, 50)
    : currentAssignees.filter(id => id !== staffId);
  const currentParticipants = safeIdList(task.participantIds);
  const nextParticipants = assigned
    ? safeIdList([...currentParticipants, staffId]).slice(0, 100)
    : currentParticipants.filter(id => id !== staffId);
  return updateDoc(taskRef, {
    scope: TASK_SCOPES.ASSIGNED,
    assigneeType: 'individual',
    assigneeIds: nextAssignees,
    participantIds: nextParticipants,
    teamId: '',
    assigneeTeamId: '',
    lastAssignedStaffId: staffId,
    assignmentUpdatedBy: actorId || '',
    assignmentUpdatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function toggleTaskPin({ db, schoolId, uid, task, isPinned }) {
  const taskRef = task._source === 'personal'
    ? personalTaskDoc(db, uid, task.id)
    : organizationTaskDoc(db, schoolId, task);
  return updateDoc(taskRef, {
    pinnedBy: isPinned ? arrayRemove(uid) : arrayUnion(uid),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteTask({ db, schoolId, uid, task }) {
  const taskRef = task._source === 'personal'
    ? personalTaskDoc(db, uid, task.id)
    : organizationTaskDoc(db, schoolId, task);
  return deleteDoc(taskRef);
}

export async function convertPersonalTask({ db, schoolId, user, task, assignment }) {
  if (task._source !== 'personal') throw new Error('Only personal tasks can be converted');
  const scope = assignment.scope === TASK_SCOPES.ASSIGNED ? TASK_SCOPES.ASSIGNED : TASK_SCOPES.TEAM;
  const assigneeIds = scope === TASK_SCOPES.ASSIGNED ? assignment.assigneeIds?.slice(0, 1) || [] : [];
  const teamId = scope === TASK_SCOPES.TEAM ? assignment.teamId || '' : '';
  const organizationRef = schoolDoc(db, schoolId, 'tasks', task.id);
  const personalRef = personalTaskDoc(db, user.uid, task.id);
  const batch = writeBatch(db);
  batch.set(organizationRef, {
    ...editableFields(task),
    scope,
    schoolId,
    ownerId: '',
    createdBy: user.uid,
    createdByName: user.fullName || '',
    assigneeType: scope === TASK_SCOPES.ASSIGNED ? 'individual' : 'team',
    assigneeIds,
    teamId,
    assigneeTeamId: teamId,
    completedAt: task.completedAt || null,
    sourcePersonalTaskId: task.id,
    convertedAt: serverTimestamp(),
    convertedBy: user.uid,
    createdAt: task.createdAt || serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.delete(personalRef);
  return batch.commit();
}

export async function createPersonalFollowUp({ db, schoolId, user, task }) {
  return createPersonalTask({
    db,
    schoolId,
    user,
    input: {
      title: `המשך: ${task.title}`,
      description: task.description || '',
      priority: task.priority || 'medium',
      status: 'todo',
      dueDate: '',
      sourceTaskId: task.id,
      initiativeId: task.initiativeId || '',
      milestoneId: task.milestoneId || '',
    },
  });
}

export async function linkTaskToInitiative({ db, schoolId, uid, task, initiativeId, milestoneId = '' }) {
  const taskRef = task._source === 'personal'
    ? personalTaskDoc(db, uid, task.id)
    : organizationTaskDoc(db, schoolId, task);
  return updateDoc(taskRef, {
    initiativeId: initiativeId || '',
    milestoneId: initiativeId ? milestoneId || '' : '',
    updatedAt: serverTimestamp(),
  });
}

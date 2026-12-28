// Recurring questions from the principal to staff ("did you call yesterday's absent pupils?"), their one-tap answers,
// and a message to the principal. Written only with the Worker's credentials; the permission check is here.
import { addDays, weekdayOf } from './driveSync/text.js';

const base = schoolId => `staffRoutines/${schoolId}`;
const BY_ANSWER = Object.freeze({ yes: 'כן', partial: 'חלקית', no: 'לא' });
export const ROUTINE_LIMIT = 20;
const text = (value, max) => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);
const idOk = value => /^[\w-]{1,128}$/u.test(String(value || ''));

export const canSendRoutines = (actor, held = {}) => Boolean(actor.manager || held['tasks.assignMandatory']);

export function parseRoutine(body = {}) {
  const title = text(body.title, 180);
  const userIds = [...new Set((Array.isArray(body.userIds) ? body.userIds : []).filter(idOk))].slice(0, 60);
  const every = body.every === 'week' ? 'week' : 'day';
  const weekday = Number.isInteger(Number(body.weekday)) && Number(body.weekday) >= 0 && Number(body.weekday) <= 4 ? Number(body.weekday) : 0;
  if (title.length < 2) return null;
  return { title, every, weekday, audience: userIds.length ? 'users' : 'homeroom', userIds, contact: body.contact === true };
}

// The date this question belongs to today, or '' when it is not asked. Weekly: from its day until Thursday.
export function periodOf(routine, today) {
  const day = weekdayOf(today);
  if (day > 4) return '';
  if (routine.every !== 'week') return today;
  return day >= Number(routine.weekday || 0) ? addDays(today, Number(routine.weekday || 0) - day) : '';
}

export const homeroomIds = classes => [...new Set(classes.filter(item => item.status !== 'archived').flatMap(item => [item.teacherId, ...(item.homeroomTeacherIds || [])]).filter(Boolean))];
export const audienceOf = (routine, classes) => (routine.audience === 'users' ? routine.userIds || [] : homeroomIds(classes));

export function boardOf({ routines, answers, classes, users, today }) {
  const name = id => users.find(item => item.id === id)?.fullName || 'איש צוות';
  return routines.filter(item => item.active !== false).map(routine => {
    const period = periodOf(routine, today);
    const people = audienceOf(routine, classes).map(uid => {
      const answer = answers.find(item => item.routineId === routine.id && item.uid === uid && item.period === period);
      return { uid, name: name(uid), status: answer?.status || '', note: answer?.note || '' };
    });
    return { id: routine.id, title: routine.title, every: routine.every, weekday: routine.weekday, contact: routine.contact === true, open: Boolean(period), people, answered: people.filter(item => item.status).length };
  });
}

export const schoolClasses = async (store, schoolId) => { const legacy = await store.query(`classes_${schoolId}`); return legacy.length ? legacy : store.query(`schools/${schoolId}/classes`); };
export async function schoolUsers(store, schoolId) {
  const lists = await Promise.all([store.query('users', [['schoolId', 'EQUAL', schoolId]]), store.query('users', [['schoolIds', 'ARRAY_CONTAINS', schoolId]])]);
  return [...new Map(lists.flat().map(item => [item.id, item])).values()].filter(item => !['disabled', 'pending', 'deleting'].includes(item.accountStatus));
}
export const notify = (store, { id, uid, schoolId, title, body, link = '/', type = 'task' }) => store.write(`notifications/${id}`, { userId: uid, schoolId, title, body, link, type, read: false }, { stamps: ['createdAt'] });

// "Yes, I called": the contact is written on the last school day's absences that have none yet, in the teacher's own classes.
// Only the fact of contact is kept, in the same words the dashboard button uses.
async function recordContacts({ store, schoolId, actor, classes, today }) {
  const mine = classes.filter(item => item.teacherId === actor.uid || (item.homeroomTeacherIds || []).includes(actor.uid)).map(item => item.id);
  if (!mine.length) return 0;
  const files = (await store.query(`schools/${schoolId}/files`, [['fileType', 'EQUAL', 'attendance']])).filter(file => mine.includes(file.classId) && file.status !== 'archived' && !file.trashedAt);
  const writes = [];
  for (const file of files) {
    const path = `schools/${schoolId}/files/${file.id}`;
    const [legend, records] = await Promise.all([store.query(`${path}/attendanceLegend`), store.query(`${path}/attendanceRecords`, [['dateKey', 'GREATER_THAN_OR_EQUAL', addDays(today, -4)], ['dateKey', 'LESS_THAN', today]])]);
    const absent = new Set(['absent', ...legend.filter(item => item.attendanceEffect === 'absent').map(item => item.id)]);
    const last = records.filter(item => item.primaryStatusId).map(item => item.dateKey).sort().at(-1);
    for (const record of records.filter(item => item.dateKey === last && absent.has(item.primaryStatusId) && !String(item.note || '').trim())) {
      const { id, _updateTime, updatedAt: _at, ...previous } = record;
      const note = `קשר: התקשרתי (${[actor.fullName, today].filter(Boolean).join(', ')})`;
      writes.push(store.write(`${path}/attendanceRecords/${id}`, { note, updatedBy: actor.uid }, { merge: true, stamps: ['updatedAt'], expect: _updateTime }),
        store.write(`${path}/attendanceHistory/contact_${id}_${today}`, { schoolId, fileId: file.id, classId: file.classId, recordId: id, studentId: record.studentId, dateKey: record.dateKey, type: 'cell_updated', previous: { primaryStatusId: previous.primaryStatusId || '', actionIds: previous.actionIds || [], note: '' }, next: { primaryStatusId: previous.primaryStatusId || '', actionIds: previous.actionIds || [], note }, createdBy: actor.uid }, { stamps: ['createdAt'] }));
    }
  }
  await store.commit(writes);
  return writes.length / 2;
}

export async function handleRoutines({ store, schoolId, actor, held, body, today, now = Date.now() }) {
  const sender = canSendRoutines(actor, held);
  const routines = async () => (await store.query(`${base(schoolId)}/items`)).filter(item => item.active !== false);
  const path = id => `${base(schoolId)}/items/${id}`;
  if (body.action === 'mine') {
    const all = await routines();
    const asked = all.map(item => ({ ...item, period: periodOf(item, today) })).filter(item => item.period);
    if (!all.length) return { open: [], canSend: sender };
    const classes = asked.some(item => item.audience !== 'users') ? await schoolClasses(store, schoolId) : [];
    const own = asked.filter(item => audienceOf(item, classes).includes(actor.uid));
    const answered = await store.many(own.map(item => `${base(schoolId)}/answers/${item.id}__${item.period}__${actor.uid}`));
    return { canSend: sender, open: own.filter(item => !answered.has(`${base(schoolId)}/answers/${item.id}__${item.period}__${actor.uid}`)).map(item => ({ id: item.id, title: item.title, contact: item.contact === true })) };
  }
  if (body.action === 'answer') {
    const routine = idOk(body.id) ? await store.get(path(body.id)) : null;
    if (!routine || routine.active === false || !BY_ANSWER[body.status]) throw new Error('invalid-argument');
    const period = periodOf(routine, today);
    const classes = await schoolClasses(store, schoolId);
    if (!period || !audienceOf(routine, classes).includes(actor.uid)) throw new Error('permission-denied');
    const recorded = routine.contact && body.status === 'yes' ? await recordContacts({ store, schoolId, actor, classes, today }) : 0;
    await store.commit([store.write(`${base(schoolId)}/answers/${routine.id}__${period}__${actor.uid}`, { routineId: routine.id, period, uid: actor.uid, name: actor.fullName || '', status: body.status, note: text(body.note, 300) }, { stamps: ['at'] })]);
    return { ok: true, recorded };
  }
  if (!sender) throw new Error('permission-denied');
  if (body.action === 'save') {
    const routine = parseRoutine(body);
    if (!routine) throw new Error('invalid-argument');
    const existing = await routines();
    const same = existing.find(item => item.title === routine.title && item.every === routine.every && item.audience === routine.audience);
    if (same) return { ok: true, id: same.id, repeated: true };
    if (existing.length >= ROUTINE_LIMIT) throw new Error('routine-limit');
    const id = `r${now.toString(36)}`;
    const people = routine.audience === 'users' ? routine.userIds : homeroomIds(await schoolClasses(store, schoolId));
    if (routine.audience === 'users') { const known = new Set((await schoolUsers(store, schoolId)).map(item => item.id)); if (!people.every(uid => known.has(uid))) throw new Error('invalid-argument'); }
    await store.commit([store.write(path(id), { ...routine, active: true, createdBy: actor.uid, createdByName: actor.fullName || '' }, { stamps: ['createdAt'], expect: null }),
      ...people.filter(uid => uid !== actor.uid).map(uid => notify(store, { id: `routine_${id}_${uid}`, uid, schoolId, title: routine.title, body: 'מחכה לתשובה קצרה בדשבורד' }))]);
    return { ok: true, id, people: people.length };
  }
  if (body.action === 'stop') {
    if (!idOk(body.id) || !await store.get(path(body.id))) throw new Error('invalid-argument');
    await store.commit([store.write(path(body.id), { active: false, stoppedBy: actor.uid }, { merge: true, stamps: ['stoppedAt'] })]);
    return { ok: true };
  }
  if (body.action === 'board' || body.action === 'remind') {
    const all = await routines();
    if (!all.length) return { board: [] };
    const [answers, classes, users] = await Promise.all([store.query(`${base(schoolId)}/answers`, [['period', 'GREATER_THAN_OR_EQUAL', addDays(today, -6)]]), schoolClasses(store, schoolId), schoolUsers(store, schoolId)]);
    const board = boardOf({ routines: all, answers, classes, users, today });
    if (body.action === 'board') return { board };
    const item = board.find(row => row.id === body.id);
    const waiting = item?.open ? item.people.filter(person => !person.status && person.uid !== actor.uid) : [];
    // One reminder a day per person: the same id is written again, not added.
    await store.commit(waiting.map(person => notify(store, { id: `remind_${item.id}_${today}_${person.uid}`, uid: person.uid, schoolId, title: item.title, body: 'תזכורת: מחכה לתשובה קצרה בדשבורד' })));
    return { ok: true, sent: waiting.length };
  }
  throw new Error('invalid-argument');
}

// A message from any staff member to the principal, in the app's ordinary conversations.
export async function messagePrincipal({ store, schoolId, actor, body, now = Date.now() }) {
  const message = String(body.text ?? '').trim().slice(0, 2000);
  if (message.length < 2) throw new Error('invalid-argument');
  const roleOf = item => item.rolesBySchool?.[schoolId] || item.role;
  const users = await schoolUsers(store, schoolId);
  const principal = users.find(item => roleOf(item) === 'principal') || users.find(item => roleOf(item) === 'institution_manager');
  if (!principal) throw new Error('principal-not-found');
  if (principal.id === actor.uid) throw new Error('self-message');
  const mine = await store.query('conversations', [['participants', 'ARRAY_CONTAINS', actor.uid]]);
  const existing = mine.find(item => item.participants?.length === 2 && item.participants.includes(principal.id) && (!item.schoolId || item.schoolId === schoolId));
  const at = new Date(now).toISOString();
  const id = existing?.id || `principal_${schoolId}_${actor.uid}`;
  const last = { lastMessage: message, lastMessageAt: at, unreadBy: [principal.id] };
  await store.commit([
    existing ? store.write(`conversations/${id}`, last, { merge: true }) : store.write(`conversations/${id}`, { participants: [actor.uid, principal.id], participantNames: { [actor.uid]: actor.fullName || '', [principal.id]: principal.fullName || '' }, schoolId, ...last }),
    store.write(`conversations/${id}/messages/m${now.toString(36)}`, { text: message, senderId: actor.uid, senderName: actor.fullName || '', senderRole: actor.role || '', createdAt: at }, { expect: null }),
    notify(store, { id: `message_${id}_${now.toString(36)}`, uid: principal.id, schoolId, title: `הודעה חדשה מ${actor.fullName || 'איש צוות'}`, body: message.slice(0, 80), link: '/messages', type: 'message' }),
  ]);
  return { ok: true };
}

// Who does what in the school: role -> holder, and topic -> person. The principal fills it in by answering Zoki's
// questions; Zoki uses it to know what belongs to whom, to ask each person about their own role, and to suggest who a
// task belongs to. It is descriptive only: a role written here never grants a permission.
// The matching half is pure and also runs in the browser; the document is written only by the Worker.
import { SCHOOL_ROLES } from '../../functions/src/schoolRoleCatalog.js';
import { sanitizeInstitutionalText } from './brain.js';
import { addDays, weekdayOf } from './driveSync/text.js';
import { notify, schoolClasses, schoolUsers } from './routines.js';

// Asked first, in this order; the rest follow in catalog order.
const FIRST = ['learning_function_specialist', 'inclusion_coordinator', 'counselor', 'secretary', 'social_coordinator', 'pedagogical_coordinator', 'deputy_principal'];
export const ROLE_ORDER = Object.freeze([...FIRST, ...SCHOOL_ROLES.map(role => role.id).filter(id => !FIRST.includes(id))]);
export const roleById = id => SCHOOL_ROLES.find(role => role.id === id) || null;

// The words that lead to a role, in a task title or in a job title.
const ROLE_WORDS = Object.freeze({
  learning_function_specialist: ['מתל', 'מתלית', 'תפקודי למידה', 'תיק התאמות', 'תיקי התאמות', 'התאמות'],
  inclusion_coordinator: ['סל שילוב', 'שילוב', 'הכלה', 'חינוך מיוחד', 'ועדת זכאות', 'ועדת אפיון'],
  counselor: ['יועץ', 'יועצת', 'ייעוץ', 'רגשי', 'רגשית'],
  secretary: ['מזכיר', 'מזכירה', 'מזכירות', 'אישור לימודים', 'אישורי לימודים'],
  social_coordinator: ['חינוך חברתי', 'רכז חברתי', 'רכזת חברתית', 'מועצת תלמידים', 'טקס', 'מעורבות חברתית'],
  pedagogical_coordinator: ['פדגוגי', 'פדגוגית', 'פדגוגיה', 'ועדה מלווה'],
  deputy_principal: ['סגן', 'סגנית'],
  apprenticeship_coordinator: ['חניכות', 'חניכים', 'מעסיק', 'מעסיקים'],
  young_team_coordinator: ['צוות צעיר', 'בנות שירות', 'שירות לאומי'],
  asa_coordinator: ['אסא', 'סמים', 'אלכוהול', 'מניעת אלימות'],
  track_coordinator: ['רכז מגמה', 'רכזת מגמה', 'ציוד למגמה', 'פרויקטי גמר'],
  subject_coordinator: ['רכז מקצוע', 'רכזת מקצוע', 'רכז מתמטיקה', 'רכזת מתמטיקה', 'רכז אנגלית', 'רכזת אנגלית'],
  tech_coordinator: ['תקשוב', 'מחשבים'],
  grade_coordinator: ['רכז שכבה', 'רכזת שכבה'],
  security_coordinator: ['ביטחון', 'בטחון', 'בטיחות', 'תרגיל חירום'],
  trips_coordinator: ['טיול', 'טיולים', 'סיור', 'סיורים'],
  mentor_teacher: ['מורה חונך', 'מורה חונכת', 'מתמחה', 'מתמחים'],
  bagrut_coordinator: ['בגרות', 'בגרויות'],
  discipline_climate_coordinator: ['משמעת', 'אקלים'],
  schedule_coordinator: ['מערכת שעות', 'רכז מערכת', 'רכזת מערכת'],
  assessment_coordinator: ['הערכה ומדידה', 'מיצב'],
});

const tokens = value => String(value || '').toLocaleLowerCase('he').replace(/["'`׳״’‘“”]/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// A Hebrew word may carry one-letter prefixes: "לסל", "והשילוב".
const sameWord = (word, wanted) => {
  if (word === wanted) return true;
  const prefix = word.slice(0, -wanted.length);
  return word.endsWith(wanted) && wanted.length > 2 && prefix.length <= 2 && [...prefix].every(letter => 'הלבומשכ'.includes(letter));
};
export function hasPhrase(text, phrase) {
  const words = tokens(text);
  const wanted = tokens(phrase);
  return wanted.length > 0 && words.some((_, at) => wanted.every((word, step) => words[at + step] !== undefined && sameWord(words[at + step], word)));
}

export const emptyMap = () => ({ roles: {}, topics: [] });
const idOk = value => /^[\w-]{1,128}$/u.test(String(value || ''));
const clean = (value, max) => sanitizeInstitutionalText(String(value ?? ''), max).replace(/\s+/gu, ' ').trim();

export function normalizeMap(raw) {
  const roles = {};
  for (const [id, entry] of Object.entries(raw?.roles || {})) {
    if (!roleById(id)) continue;
    const people = (Array.isArray(entry?.people) ? entry.people : []).filter(person => idOk(person?.uid)).map(person => ({ uid: person.uid, name: clean(person.name, 80) })).slice(0, 12);
    if (people.length || entry?.none === true) roles[id] = people.length ? { people } : { people: [], none: true };
  }
  const topics = (Array.isArray(raw?.topics) ? raw.topics : []).filter(item => idOk(item?.uid) && tokens(item?.phrase).length).map(item => ({ phrase: clean(item.phrase, 60), uid: item.uid, name: clean(item.name, 80) })).slice(-80);
  return { roles, topics };
}

// Who a piece of text belongs to: what the principal taught first, then the roles, then a class named in it.
// Returns { people: [{ uid, name }], reason } or null when nobody is known.
export function whoFor(text, map, classes = []) {
  const taught = [...(map?.topics || [])].sort((a, b) => b.phrase.length - a.phrase.length).find(item => hasPhrase(text, item.phrase));
  if (taught) return { people: [{ uid: taught.uid, name: taught.name }], reason: taught.phrase };
  const roles = ROLE_ORDER.map(id => ({ id, words: Math.max(0, ...(ROLE_WORDS[id] || []).filter(phrase => hasPhrase(text, phrase)).map(phrase => tokens(phrase).length)) }))
    .filter(item => item.words).sort((a, b) => b.words - a.words);
  const holder = roles.find(item => map?.roles?.[item.id]?.people?.length);
  if (holder) return { people: map.roles[holder.id].people, reason: roleById(holder.id).label, roleId: holder.id };
  const named = classes.find(item => item.teacherId && item.name && hasPhrase(text, item.name));
  if (named) return { people: [{ uid: named.teacherId, name: named.teacherName || '' }], reason: `כיתה ${named.name}` };
  // The topic is known but nobody holds the role yet: worth asking about the role itself.
  return roles.length ? { people: [], reason: roleById(roles[0].id).label, roleId: roles[0].id } : null;
}

const jobOf = (user, schoolId) => user.jobTitlesBySchool?.[schoolId] || user.jobTitle || user.roleName || '';
// A person whose own title already says the role: a suggestion for the principal to confirm, never a decision.
export const suggestedFor = (roleId, users, schoolId) => users.find(user => user.accessProfilesBySchool?.[schoolId]?.presetId === roleId || (ROLE_WORDS[roleId] || []).some(phrase => hasPhrase(jobOf(user, schoolId), phrase)))?.id || '';

export function missingRoles(map, users, schoolId) {
  const active = new Set(users.map(user => user.id));
  return ROLE_ORDER.filter(id => !map.roles[id]?.none && !map.roles[id]?.people?.some(person => active.has(person.uid)))
    .map(id => ({ roleId: id, label: roleById(id).label, description: roleById(id).description, suggested: suggestedFor(id, users, schoolId) }));
}

// The recurring duties of a person's own roles. Weekly: once a week. Monthly: once a month, from the 10th.
export function checksFor(roleIds, today) {
  const week = addDays(today, -weekdayOf(today));
  return roleIds.flatMap(roleId => (roleById(roleId)?.reminders || []).map((item, index) => ({ ...item, index }))
    .filter(item => item.cadence === 'weekly' || (item.cadence === 'monthly' && Number(today.slice(8)) >= 10))
    .map(item => ({ id: `${roleId}__${item.index}`, roleId, label: roleById(roleId).label, title: item.title, cadence: item.cadence, period: item.cadence === 'weekly' ? week : today.slice(0, 7) })));
}

export const rolesOf = (map, uid) => Object.keys(map.roles).filter(id => map.roles[id].people.some(person => person.uid === uid));

// What the model is told. Topics are the principal's own wording, so only the principal's turn carries them.
export function mapText(map, { uid = '', manager = false } = {}) {
  const held = ROLE_ORDER.filter(id => map.roles[id]?.people?.length);
  if (!held.length && !manager) return '';
  const lines = [];
  if (held.length) lines.push(`בעלי תפקידים בבית הספר: ${held.map(id => `${roleById(id).label}: ${map.roles[id].people.map(person => person.name).filter(Boolean).join(', ')}`).join('; ')}.`);
  const mine = rolesOf(map, uid).map(id => roleById(id));
  if (mine.length) lines.push(`התפקיד של מי שמולך: ${mine.map(role => `${role.label} (${role.duties.join(', ')})`).join('; ')}. שאל ועזור לפי התפקיד הזה.`);
  if (manager) {
    if (map.topics.length) lines.push(`נושאים שהמנהל שייך לאנשים: ${map.topics.slice(-25).map(item => `${item.phrase}: ${item.name}`).join('; ')}.`);
    const open = ROLE_ORDER.filter(id => !map.roles[id]).slice(0, 6).map(id => roleById(id).label);
    if (open.length) lines.push(`תפקידים שעוד לא ידוע מי ממלא: ${open.join(', ')}.`);
    lines.push('כשהמנהל מבקש משימה, קבע את האחראי לפי הרשימות האלה. אם לא ידוע למי הנושא שייך, שאל אותו למי, ואל תנחש.');
  }
  return lines.join('\n').slice(0, 2200);
}

const mapPath = schoolId => `schoolBrain/${schoolId}/meta/roleMap`;
const checkPath = (schoolId, uid, check) => `schoolBrain/${schoolId}/roleChecks/${uid}__${check.id}__${check.period}`;
export async function readRoleMap(store, schoolId) {
  const row = await store.get(mapPath(schoolId));
  let parsed = null;
  try { parsed = JSON.parse(row?.map || 'null'); } catch { /* unreadable: start empty */ }
  return { map: normalizeMap(parsed), stamp: row?._updateTime || null };
}

export async function handleRoleMap({ store, schoolId, actor, body, today }) {
  const { map, stamp } = await readRoleMap(store, schoolId);
  if (body.action === 'open') {
    const mine = checksFor(rolesOf(map, actor.uid), today);
    const answered = mine.length ? await store.many(mine.map(check => checkPath(schoolId, actor.uid, check))) : new Map();
    const checks = mine.filter(check => answered.get(checkPath(schoolId, actor.uid, check))?.status !== 'yes');
    if (!actor.manager) return { manager: false, checks };
    const [users, classes] = await Promise.all([schoolUsers(store, schoolId), schoolClasses(store, schoolId)]);
    const name = id => users.find(user => user.id === id)?.fullName || '';
    return {
      manager: true, checks, map, missing: missingRoles(map, users, schoolId),
      staff: users.map(user => ({ id: user.id, name: user.fullName || '', jobTitle: jobOf(user, schoolId) })).filter(user => user.name).sort((a, b) => a.name.localeCompare(b.name, 'he')),
      classes: classes.filter(item => item.status !== 'archived').map(item => ({ name: item.name || '', teacherId: name(item.teacherId) ? item.teacherId : '', teacherName: name(item.teacherId) })),
    };
  }
  if (body.action === 'check') {
    const check = checksFor(rolesOf(map, actor.uid), today).find(item => item.id === body.id);
    if (!check || !['yes', 'no'].includes(body.status)) throw new Error('invalid-argument');
    await store.commit([store.write(checkPath(schoolId, actor.uid, check), { uid: actor.uid, roleId: check.roleId, title: check.title, period: check.period, status: body.status }, { stamps: ['at'] })]);
    return { ok: true };
  }
  if (!actor.manager) throw new Error('permission-denied');
  const users = await schoolUsers(store, schoolId);
  const person = uid => { const found = users.find(user => user.id === uid); if (!found) throw new Error('invalid-argument'); return { uid, name: found.fullName || '' }; };
  const save = async () => {
    const next = normalizeMap(map);
    await store.commit([store.write(mapPath(schoolId), { map: JSON.stringify(next), updatedBy: actor.uid }, { stamps: ['updatedAt'], expect: stamp })]);
    return { ok: true, map: next, missing: missingRoles(next, users, schoolId) };
  };
  if (body.action === 'role') {
    if (!roleById(body.roleId)) throw new Error('invalid-argument');
    const people = [...new Set(Array.isArray(body.userIds) ? body.userIds : [])].slice(0, 12).map(person);
    if (people.length) map.roles[body.roleId] = { people };
    else if (body.none === true) map.roles[body.roleId] = { people: [], none: true };
    else delete map.roles[body.roleId];
    return save();
  }
  if (body.action === 'topic') {
    const phrase = clean(body.phrase, 60);
    if (!tokens(phrase).length) throw new Error('invalid-argument');
    map.topics = map.topics.filter(item => tokens(item.phrase).join(' ') !== tokens(phrase).join(' '));
    if (body.userId) { const { uid, name } = person(body.userId); map.topics.push({ phrase, uid, name }); }
    return save();
  }
  // The person who was just given a task hears about it.
  if (body.action === 'assigned') {
    const { uid } = person(body.userId);
    if (!idOk(body.taskId)) throw new Error('invalid-argument');
    if (uid !== actor.uid) await store.commit([notify(store, { id: `assigned_${body.taskId}_${uid}`, uid, schoolId, title: `משימה חדשה: ${clean(body.title, 160)}`, body: '', link: `/tasks?task=${body.taskId}` })]);
    return { ok: true };
  }
  throw new Error('invalid-argument');
}

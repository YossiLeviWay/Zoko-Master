// Turns the names in a Zoki proposal into record ids, in the browser, with the user's own read permissions.
// Zoki never sees ids and the user never has to type one: "הכיתה של יעקב" is enough.
import { NAME_FIELDS } from '../../worker/src/zokiActionTools.js';
import { DIRECT_PERMISSION_DEFINITIONS } from '../../functions/src/permissionCatalog.js';
import { MANAGER_ONLY } from '../../functions/src/schoolRoleCatalog.js';

const KIND = {
  classId: 'classes', taskId: 'tasks', assigneeId: 'staff', ownerId: 'staff', userId: 'staff', teacherId: 'staff',
  teamId: 'teams', studentId: 'students', memberIds: 'staff', informIds: 'staff', eventId: 'events',
};
const KIND_LABEL = { classes: 'כיתה', tasks: 'משימה', staff: 'איש צוות', teams: 'צוות', students: 'תלמיד/ה', events: 'אירוע' };

// "עריכת תלמידים" or students.update: the permission the principal named, as the key the app stores.
const GRANTABLE = DIRECT_PERMISSION_DEFINITIONS.filter(item => !item.keys.some(key => MANAGER_ONLY.includes(key) || ['schools_manage', 'settings_edit'].includes(key)));
export function matchPermission(value) {
  const wanted = String(value || '').trim();
  if (!wanted) return { error: 'missing' };
  const byKey = GRANTABLE.find(item => item.keys.includes(wanted));
  if (byKey) return { item: { id: byKey.key, label: byKey.label } };
  // One row per name the screen shows; the server grants every key behind that name.
  const list = [...new Map(GRANTABLE.map(item => [`${item.group}|${item.label}`, { id: item.key, label: item.label, group: item.group }])).values()];
  const result = matchByName(list, wanted);
  if (!result.error || result.error === 'many') return result;
  return matchByWords(list, wanted, item => item.group);
}

// Hebrew quote marks, punctuation and spacing differ between what people type and what is stored.
export function normalizeName(value) {
  return String(value || '').toLocaleLowerCase('he')
    .replace(/["'`׳״’‘“”.,:;()[\]-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

// One record for a name: an exact match wins; otherwise a single partial match. Several matches are never guessed.
export function matchByName(list, name) {
  const wanted = normalizeName(name);
  if (!wanted) return { error: 'missing' };
  const rows = list.map(item => ({ item, key: normalizeName(item.label) })).filter(row => row.key);
  const exact = rows.filter(row => row.key === wanted);
  if (exact.length === 1) return { item: exact[0].item };
  const pool = exact.length > 1 ? exact : rows.filter(row => row.key.includes(wanted) || wanted.includes(row.key));
  if (pool.length === 1) return { item: pool[0].item };
  if (!pool.length) return { error: 'none' };
  return { error: 'many', options: pool.slice(0, 6).map(row => row.item.label) };
}

// "הכיתה של דגנית", "ט׳ של דגנית", "הצוות החברתי", "המורה שרון": people add filler words and prefixes,
// and a class is also known by its grade and by its homeroom teacher.
const NOISE = new Set(['של', 'את', 'עם', 'כיתה', 'כיתת', 'שכבה', 'שכבת', 'מחנך', 'מחנכת', 'מורה', 'צוות', 'משימה', 'משימת', 'תלמיד', 'תלמידה', 'רכז', 'רכזת']);
const words = value => String(value || '').toLocaleLowerCase('he').replace(/["'`׳״’‘“”]/gu, '')
  .replace(/(\p{L})(\p{N})/gu, '$1 $2').replace(/(\p{N})(\p{L})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// A Hebrew word may carry a one-letter prefix (ה, ל, ב, ו, מ, ש): "השנה" is "שנה".
const bare = word => (word.length > 2 && 'הלבומש'.includes(word[0]) ? word.slice(1) : word);
const isNoise = word => NOISE.has(word) || NOISE.has(bare(word));
const hasWord = (bag, word) => bag.has(word) || bag.has(bare(word)) || [...bag].some(item => bare(item) === word || bare(item) === bare(word));
export function matchByWords(list, name, extra = () => '') {
  const wanted = words(name).filter(word => !isNoise(word));
  if (!wanted.length) return { error: 'missing' };
  const pool = list.filter(item => {
    const bag = new Set([...words(item.label), ...words(extra(item))]);
    return wanted.every(word => hasWord(bag, word));
  });
  if (pool.length === 1) return { item: pool[0] };
  if (!pool.length) return { error: 'none' };
  return { error: 'many', options: pool.slice(0, 6).map(item => item.label) };
}
export function matchClassByWords(classes, staff, name) {
  const teacher = id => staff.find(person => person.id === id)?.label || '';
  const result = matchByWords(classes, name, item => `${item.data?.gradeLevel || ''} ${teacher(item.data?.teacherId)}`);
  if (result.error !== 'many') return result;
  const wanted = new Set(words(name).filter(word => !isNoise(word)));
  const options = classes.filter(item => result.options.includes(item.label));
  return { ...result, options: options.slice(0, 6).map(item => [item.label, teacher(item.data?.teacherId)].filter(Boolean).join(' – ')), wanted };
}

// Tasks often repeat a title from year to year. The open one is meant; if several are open, their dates tell them apart.
const dueDay = item => String(item.data?.dueDate || '').slice(0, 10).split('-').reverse().map(Number).filter(Boolean).join('.');
function narrowTasks(records, name, result) {
  const isOpen = item => !['done', 'completed', 'cancelled'].includes(item.data?.status);
  const wanted = normalizeName(name);
  const near = records.filter(item => { const key = normalizeName(item.label); return key && (key.includes(wanted) || wanted.includes(key)); });
  const same = near.filter(item => normalizeName(item.label) === wanted);
  const pool = same.length ? same : near;
  const open = pool.filter(isOpen);
  if (open.length === 1) return { item: open[0] };
  const shown = open.length ? open : pool;
  return shown.length ? { error: 'many', options: shown.slice(0, 6).map(item => [item.label, dueDay(item)].filter(Boolean).join(' – ')) } : result;
}

function explain(kind, name, result) {
  const what = KIND_LABEL[kind] || 'רשומה';
  if (result.error === 'many') return `יש כמה התאמות ל„${name}” (${what}): ${result.options.join(', ')}. כתבו ${['אירוע', 'משימה'].includes(what) ? 'את השם עם התאריך' : 'את השם המלא'} ואנסה שוב.`;
  return `לא מצאתי ${what} בשם „${name}”. בדקו את השם ונסו שוב.`;
}

async function defaultLoaders(schoolId, uid = '', known = {}) {
  const [{ collection, doc, getDoc, getDocs, query, where }, { db }, paths] = await Promise.all([
    import('firebase/firestore'), import('../firebase.js'), import('./firestore/paths.js'),
  ]);
  const { schoolCollection } = paths;
  const rows = (snap, label) => snap.docs.map(item => ({ id: item.id, label: label(item.data()), data: item.data() }));
  const safe = promise => promise.catch(() => ({ docs: [] }));
  return {
    classes: async () => rows(await getDocs(schoolCollection(db, schoolId, 'classes')), data => data.name).filter(item => item.data.status !== 'archived'),
    // Someone who may not read the whole school still has the pupils already on their screen.
    students: async () => {
      const name = data => data.fullName || [data.firstName, data.lastName].filter(Boolean).join(' ');
      try { return rows(await getDocs(schoolCollection(db, schoolId, 'students')), name); }
      catch (error) {
        if (!known.students?.length) throw error;
        return known.students.map(data => ({ id: data.id, label: name(data), data }));
      }
    },
    tasks: async () => {
      const { listVisibleTasks } = await import('./firestore/taskRepository.js');
      const profile = uid ? await getDoc(doc(db, 'users', uid)).catch(() => null) : null;
      const tasks = await listVisibleTasks({ db, schoolId, uid, teamIds: profile?.data()?.teamIdsBySchool?.[schoolId] || profile?.data()?.teamIds || [] });
      return tasks.map(task => ({ id: task.id, label: task.title, data: task }));
    },
    events: async () => rows(await getDocs(collection(db, `events_${schoolId}`)), data => data.title),
    teams: async () => {
      const [nested, legacy] = await Promise.all([safe(getDocs(schoolCollection(db, schoolId, 'teams', 'nested'))), safe(getDocs(collection(db, `teams_${schoolId}`)))]);
      return [...new Map([...rows(nested, data => data.name), ...rows(legacy, data => data.name)].map(item => [item.id, item])).values()].filter(item => item.data.status !== 'archived');
    },
    staff: async () => {
      const [one, many] = await Promise.all([
        safe(getDocs(query(collection(db, 'users'), where('schoolId', '==', schoolId)))),
        safe(getDocs(query(collection(db, 'users'), where('schoolIds', 'array-contains', schoolId)))),
      ]);
      return [...new Map([...rows(one, data => data.fullName), ...rows(many, data => data.fullName)].map(item => [item.id, item])).values()];
    },
    attendanceFiles: async () => rows(await getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance'))), data => data.className || data.name).filter(item => item.data.status !== 'archived' && !item.data.trashedAt),
    legend: async fileId => rows(await getDocs(collection(db, 'schools', schoolId, 'files', fileId, 'attendanceLegend')), data => data.label),
  };
}

// Returns { proposal, labels } with ids filled in, or { error } with a sentence the user can act on.
export async function resolveZokiProposal(proposal, { schoolId, uid = '', students = [] }, loaders) {
  const input = { ...(proposal?.input || {}) };
  const load = loaders || await defaultLoaders(schoolId, uid, { students });
  const cache = new Map();
  const list = kind => { if (!cache.has(kind)) cache.set(kind, load[kind]()); return cache.get(kind); };
  const labels = {};

  // "י״ב" may be a class name or a whole grade: when no class carries that name, list the grade.
  if (proposal?.tool === 'list_class_students' && !input.classId && input.className) {
    const gradeKey = value => words(value).filter(word => !isNoise(word)).join('');
    const records = await list('classes');
    const exact = records.some(item => normalizeName(item.label) === normalizeName(input.className));
    const inGrade = records.filter(item => gradeKey(item.data.gradeLevel) === gradeKey(input.className)).length;
    if (!exact && (inGrade > 1 || (inGrade === 1 && matchByName(records, input.className).error))) {
      input.gradeLevel = input.className;
      delete input.className;
    }
  }

  for (const [idKey, kind] of Object.entries(KIND)) {
    const nameKey = NAME_FIELDS[idKey];
    if (idKey === 'memberIds' || idKey === 'informIds') {
      const names = [...(Array.isArray(input[nameKey]) ? input[nameKey] : []), ...(Array.isArray(input[idKey]) ? input[idKey] : [])].filter(Boolean);
      if (!names.length) continue;
      const people = await list(kind);
      const found = [];
      for (const name of names) {
        const byId = people.find(item => item.id === name);
        const result = byId ? { item: byId } : matchByName(people, name);
        // People to keep in the loop are a suggestion: a name that is not found is dropped, not an error.
        if (result.error && idKey === 'informIds') continue;
        if (result.error) return { error: explain(kind, name, result) };
        found.push(result.item.id); labels[result.item.id] = result.item.label;
      }
      input[idKey] = [...new Set(found)];
      continue;
    }
    const given = String(input[idKey] || '').trim();
    const name = String(input[nameKey] || '').trim();
    if (!given && !name) continue;
    // A student name on a read is matched later by the reader itself.
    if (idKey === 'studentId' && proposal.tool === 'read_attendance' && !given) continue;
    let records = await list(kind);
    // Two events may share a title: the date the person gave picks the one they mean.
    if (kind === 'events' && /^\d{4}-\d{2}-\d{2}$/u.test(input.eventDate || '')) {
      const onDay = records.filter(item => String(item.data?.date || '').slice(0, 10) === input.eventDate);
      if (onDay.length) records = onDay;
    }
    const byId = given && records.find(item => item.id === given);
    // The model sometimes puts the name in the id field: treat an unknown id as a name.
    let result = byId ? { item: byId } : matchByName(records, name || given);
    if (result.error) {
      const byWords = kind === 'classes'
        ? matchClassByWords(records, await list('staff').catch(() => []), name || given)
        : matchByWords(records, name || given, item => (kind === 'tasks' ? dueDay(item) : ''));
      if (!byWords.error || (byWords.error === 'many' && result.error !== 'many')) result = byWords;
    }
    if (kind === 'events' && result.error === 'many') {
      const wanted = normalizeName(name || given);
      const same = records.filter(item => normalizeName(item.label).includes(wanted));
      if (same.length > 1) result = { error: 'many', options: same.sort((a, b) => String(a.data?.date).localeCompare(String(b.data?.date))).slice(0, 6).map(item => [item.label, String(item.data?.date || '').slice(0, 10).split('-').reverse().map(Number).filter(Boolean).join('.')].filter(Boolean).join(' – ')) };
    }
    if (kind === 'tasks' && result.error === 'many') result = narrowTasks(records, name || given, result);
    if (result.error) return { error: explain(kind, name || given, result) };
    input[idKey] = result.item.id;
    labels[result.item.id] = result.item.label;
  }

  if (proposal?.tool === 'set_staff_permission' && input.permission) {
    const result = matchPermission(input.permission);
    if (result.error === 'many') return { error: `יש כמה הרשאות שמתאימות ל„${input.permission}”: ${result.options.join(', ')}. כתבו את שם ההרשאה המלא.` };
    if (result.error) return { error: `לא מצאתי הרשאה בשם „${input.permission}”. את רשימת ההרשאות המלאה אפשר לראות בניהול צוות.` };
    input.permission = result.item.id;
    labels[result.item.id] = `„${result.item.label}”`;
  }
  delete input.eventDate;

  // An attendance edit names a class, not a sheet file: find that class's sheet and the status by its label.
  if (['edit_attendance_cell', 'edit_attendance_note'].includes(proposal?.tool)) {
    const files = await list('attendanceFiles');
    let file = files.find(item => item.id === input.fileId);
    if (!file) {
      const student = input.studentId ? (await list('students')).find(item => item.id === input.studentId) : null;
      const classId = input.classId || student?.data.classId || '';
      const candidates = files.filter(item => item.data.classId === classId && (!input.dateKey || !item.data.dateRange?.start || (item.data.dateRange.start <= input.dateKey && input.dateKey <= item.data.dateRange.end)));
      if (candidates.length !== 1) return { error: candidates.length ? 'יש כמה גיליונות נוכחות לכיתה הזאת בתאריך הזה. פתחו את הגיליון הרצוי ועדכנו שם.' : 'לא מצאתי גיליון נוכחות לכיתה ולתאריך האלה.' };
      file = candidates[0];
    }
    input.fileId = file.id;
    input.classId = file.data.classId || input.classId || '';
    labels[file.id] = file.label;
    if (proposal.tool === 'edit_attendance_cell') {
      const legend = await load.legend(file.id);
      const wanted = String(input.statusLabel || input.statusId || '').trim();
      if (wanted) {
        const result = legend.find(item => item.id === wanted) ? { item: legend.find(item => item.id === wanted) } : matchByName(legend, wanted);
        if (result.error) return { error: `לא מצאתי במקרא של הגיליון סטטוס בשם „${wanted}”. הסטטוסים הקיימים: ${legend.map(item => item.label).join(', ') || 'אין'}.` };
        input.statusId = result.item.id; labels[result.item.id] = result.item.label;
      }
    }
  }
  return { proposal: { ...proposal, input }, labels };
}

// The confirm card shows names, never ids.
export function labelCard(card, labels = {}) {
  if (!card) return card;
  const ids = Object.keys(labels).sort((a, b) => b.length - a.length);
  const lines = (card.lines || []).map(line => ids.reduce((text, id) => String(text).split(id).join(labels[id]), line));
  return { ...card, lines };
}

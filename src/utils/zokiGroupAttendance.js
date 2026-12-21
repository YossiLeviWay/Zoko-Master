// Attendance for a whole class, said in words to Zoki: "רשום נוכחות לי״א 1, כולם הגיעו חוץ מנועה ואיתי".
// Everything here runs in the browser. Pupils' names never go to the model: the request is understood
// locally, matched against the class sheet the user may read, and shown back on a card before anything is saved.
import { normalizeName } from '../services/zokiNameResolver.js';

const WRITE = /(?:רשו?ם|רשמי|תרשום|לרשום|סמן|סמני|תסמן|לסמן|מלא|מלאי|תמלא|למלא|עדכן|תעדכן)/u;
const ATTENDANCE = /(?:נוכחות|נוכח|הגיע|נעדר|חיסור|חסרים|חסר)/u;

// The legend's meaning, not its ids: each school may rename or add statuses.
const STATUS_WORDS = [
  { effect: 'excused_absence', pattern: /(?:חול[הת]|חולים|במחלה|מחלה)/u },
  { effect: 'approved_activity', pattern: /(?:בעבודה|עבודה|עובד|עובדת)/u },
  { effect: 'absent', pattern: /(?:לא\s+הגי[עו]ה?|לא\s+הגיעו|לא\s+הי[הת]ה?|לא\s+היו|נעדר[הת]?|נעדרו|חסר[הת]?|חסרים|לא\s+בא[הת]?|לא\s+באו|לא\s+נוכח)/u },
  { effect: 'present', pattern: /(?:נוכח[הת]?|נוכחים|הגיע[הו]?|הי[הת]ה|היו|בא[הו]?|פה)/u },
];
const EXCEPT = /(?:חוץ\s+מ|מלבד|פרט\s+ל|למעט)/u;
const ALL = /(?:כולם|כל\s+הכיתה|כל\s+התלמידים|כולן)/u;

export function isGroupAttendanceRequest(text) {
  const value = String(text || '');
  return /נוכחות/u.test(value) && WRITE.test(value);
}

export function attendanceDateKey(text, now = new Date()) {
  const israel = date => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(date);
  if (/אתמול/u.test(String(text || ''))) return israel(new Date(now.getTime() - 86400000));
  const explicit = String(text || '').match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/u);
  if (explicit) {
    const year = explicit[3] ? (explicit[3].length === 2 ? `20${explicit[3]}` : explicit[3]) : israel(now).slice(0, 4);
    return `${year}-${explicit[2].padStart(2, '0')}-${explicit[1].padStart(2, '0')}`;
  }
  return israel(now);
}

// A class named in the request; otherwise the one class the user teaches as homeroom teacher.
export function findClass(text, classes = [], uid = '') {
  const said = ` ${normalizeName(text)} `;
  const named = classes.filter(item => {
    const name = normalizeName(item.name);
    return name && (said.includes(` ${name} `) || said.includes(`ל${name} `) || said.includes(`ב${name} `) || said.includes(`ה${name} `));
  }).sort((a, b) => normalizeName(b.name).length - normalizeName(a.name).length);
  if (named.length) {
    const longest = normalizeName(named[0].name).length;
    const best = named.filter(item => normalizeName(item.name).length === longest);
    return best.length === 1 ? { item: best[0] } : { error: 'many', options: best.map(item => item.name) };
  }
  const mine = classes.filter(item => item.teacherId === uid || (item.homeroomTeacherIds || []).includes(uid));
  if (mine.length === 1) return { item: mine[0] };
  return { error: mine.length > 1 ? 'many' : 'none', options: mine.map(item => item.name) };
}

const statusFor = (effect, legend) => {
  const active = legend.filter(item => item.active !== false && item.type !== 'action');
  return active.find(item => item.attendanceEffect === effect)?.id || { present: 'present', absent: 'absent', excused_absence: 'excused_illness', approved_activity: 'work' }[effect];
};

// Where a pupil's name appears in the text. A full name wins; a first name counts only when no one
// else in the class shares it. A one-letter prefix (ו, מ, ל, ב, ש, ה) is allowed: "ונועה", "מנועה".
function mentions(text, members) {
  const said = ` ${normalizeName(text)} `;
  const firstCount = new Map();
  members.forEach(member => {
    const first = normalizeName(member.displayName).split(' ')[0];
    if (first) firstCount.set(first, (firstCount.get(first) || 0) + 1);
  });
  const found = [];
  for (const member of members) {
    const full = normalizeName(member.displayName);
    if (!full) continue;
    const first = full.split(' ')[0];
    const forms = [full, firstCount.get(first) === 1 ? first : ''].filter(Boolean);
    for (const form of forms) {
      const match = said.match(new RegExp(`[\\s]([ומלבשה]?)${form.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?=[\\s])`, 'u'));
      if (match) { found.push({ member, index: match.index }); break; }
    }
  }
  return found;
}

// Splits the request into clauses and gives each mentioned pupil the status said in their clause.
// "כולם הגיעו חוץ מ…" marks the named pupils absent (unless their clause says otherwise) and the rest present.
export function parseGroupAttendance(text, { members = [], legend = [], previous = null } = {}) {
  const value = String(text || '');
  const statuses = new Map(previous?.statuses || []);
  const clauses = value.split(/[,.;\n]+|\s+ו(?=(?:גם\s|כל|ה?שאר))/u).map(part => part.trim()).filter(Boolean);
  let allOthersPresent = Boolean(previous?.allOthersPresent);
  let inExceptList = false;
  for (const clause of clauses) {
    const named = mentions(clause, members);
    const said = STATUS_WORDS.find(item => item.pattern.test(clause));
    // "חוץ מנועה, איתי ודני": names in the clauses that follow "except", with no status of their own, are in the list too.
    const exceptAt = clause.search(EXCEPT) >= 0 ? clause.search(EXCEPT) : (inExceptList && !said ? 0 : -1);
    inExceptList = exceptAt >= 0 && (!said || said.effect === 'present');
    if (ALL.test(clause) || /(?:ה?שאר|כל\s+השאר)/u.test(clause)) {
      if (!said || said.effect === 'present') allOthersPresent = true;
    }
    for (const { member, index } of named) {
      let effect = said?.effect;
      // "כולם הגיעו חוץ מנועה": a name after "except" takes the opposite of what was said about everyone.
      if (exceptAt >= 0 && index >= exceptAt && (!said || said.effect === 'present')) effect = 'absent';
      if (!effect) effect = 'present';
      statuses.set(member.studentId, statusFor(effect, legend));
    }
  }
  if (allOthersPresent) {
    for (const member of members) if (!statuses.has(member.studentId)) statuses.set(member.studentId, statusFor('present', legend));
  }
  const missing = members.filter(member => !statuses.has(member.studentId));
  return { statuses: [...statuses.entries()], allOthersPresent, missing };
}

export function summarizeGroup({ statuses = [], members = [], legend = [] }) {
  const label = id => legend.find(item => item.id === id)?.label || id;
  const byStatus = new Map();
  for (const [studentId, statusId] of statuses) {
    const name = members.find(member => member.studentId === studentId)?.displayName || studentId;
    byStatus.set(statusId, [...(byStatus.get(statusId) || []), name]);
  }
  return [...byStatus.entries()].map(([statusId, names]) => ({ statusId, label: label(statusId), names }));
}

export function missingQuestion(missing = []) {
  const names = missing.map(member => member.displayName).filter(Boolean);
  if (!names.length) return '';
  const shown = names.slice(0, 8).join(', ');
  const more = names.length > 8 ? ` ועוד ${names.length - 8}` : '';
  return `ומה עם ${shown}${more}? אפשר לכתוב למשל: "${names[0]} נוכח", "${names[0]} חולה", או "השאר נוכחים".`;
}

export async function loadClassSheet({ schoolId, classId }) {
  const [{ collection, getDocs, query, where }, { db }, { schoolCollection }] = await Promise.all([
    import('firebase/firestore'), import('../firebase.js'), import('../services/firestore/paths.js'),
  ]);
  const files = await getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance'), where('classId', '==', classId)));
  const sheets = files.docs.map(item => ({ id: item.id, ...item.data() })).filter(file => file.status !== 'archived' && !file.trashedAt);
  if (!sheets.length) return { error: 'no-sheet' };
  // The newest sheet of the class is the one in use this year.
  const file = sheets.sort((a, b) => String(b.endDate || b.createdAt?.seconds || '').localeCompare(String(a.endDate || a.createdAt?.seconds || '')))[0];
  const [memberSnap, legendSnap] = await Promise.all([
    getDocs(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceMembers')),
    getDocs(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceLegend')),
  ]);
  const members = memberSnap.docs.map(item => ({ id: item.id, ...item.data() }))
    .filter(member => member.included !== false && (member.status || 'active') === 'active')
    .map(member => ({ studentId: member.studentId || member.id, displayName: member.displayName || '' }));
  const legend = legendSnap.docs.map(item => ({ id: item.id, ...item.data() }));
  return { file: { id: file.id, classId: file.classId || classId, _dataMode: 'nested' }, members, legend };
}

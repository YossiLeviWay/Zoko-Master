// "פתוח אצלי": the few things that wait on this staff member, built from the school's own data.
// Nothing here waits for someone to remember: an item exists while the data shows it is open,
// and it closes when the data changes (attendance filled, contact recorded, task done).

export const ACTIVITY_LEVELS = Object.freeze([
  { value: 0, label: 'שקט', hint: 'זוקי עונה רק כששואלים אותו.' },
  { value: 1, label: 'מזכיר', hint: 'זוקי שואל בכניסה מה בוצע, ומציג בדשבורד את הדברים הפתוחים.' },
  { value: 2, label: 'שואל', hint: 'גם שואל בדשבורד על כל היעדרות אם נוצר קשר.' },
  { value: 3, label: 'מוביל', hint: 'גם מעביר למנהל דברים שלא טופלו אחרי כמה ימים.' },
]);

export const DEFAULT_ACTIVITY = Object.freeze({ schoolLevel: 1, userLevels: {}, quietFrom: '16:00', quietTo: '07:30', escalateDays: 2 });
export const PANEL_LIMIT = 5;

const hhmm = value => (/^\d{2}:\d{2}$/u.test(value || '') ? value : '');
const level = value => (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 3 ? Number(value) : null);

export function normalizeActivity(data = {}) {
  const userLevels = Object.fromEntries(Object.entries(data.userLevels || {})
    .filter(([uid, value]) => /^[\w-]{1,128}$/u.test(uid) && level(value) !== null)
    .slice(0, 300).map(([uid, value]) => [uid, level(value)]));
  return {
    schoolLevel: level(data.schoolLevel) ?? DEFAULT_ACTIVITY.schoolLevel,
    userLevels,
    quietFrom: hhmm(data.quietFrom) || DEFAULT_ACTIVITY.quietFrom,
    quietTo: hhmm(data.quietTo) || DEFAULT_ACTIVITY.quietTo,
    escalateDays: Math.min(14, Math.max(1, Number.parseInt(data.escalateDays, 10) || DEFAULT_ACTIVITY.escalateDays)),
  };
}

export function levelFor(settings, uid) {
  const value = settings?.userLevels?.[uid];
  return value === undefined ? (settings?.schoolLevel ?? DEFAULT_ACTIVITY.schoolLevel) : value;
}

export function israelClock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(part => [part.type, part.value]));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(now);
  return { today, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday: parts.weekday };
}

// Quiet: after hours, and on Friday and Saturday. Zoki then keeps items in the panel and asks nothing.
export function isQuiet(settings, clock) {
  if (['Fri', 'Sat'].includes(clock.weekday)) return true;
  const toMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const from = toMinutes(settings.quietFrom);
  const to = toMinutes(settings.quietTo);
  return from > to ? (clock.minutes >= from || clock.minutes < to) : (clock.minutes >= from && clock.minutes < to);
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
const done = task => ['done', 'completed'].includes(task?.status);
const absentIds = legend => new Set([
  ...legend.filter(item => item.attendanceEffect === 'absent').map(item => item.id),
  'absent',
]);

// sheets: [{ fileId, classId, className, members, legend, records (recent days), totals: { studentId: absences this year } }]
export function buildOpenItems({ clock, tasks = [], sheets = [], escalateDays = 2, escalation = false, limit = PANEL_LIMIT }) {
  const items = [];
  const studyDay = !['Fri', 'Sat'].includes(clock.weekday);
  for (const sheet of sheets) {
    const name = id => sheet.members.find(member => member.studentId === id)?.displayName || '';
    const todays = sheet.records.filter(record => record.dateKey === clock.today && record.primaryStatusId);
    if (!escalation && studyDay && clock.minutes >= 600 && !todays.length) {
      items.push({ id: `fill_${sheet.fileId}`, kind: 'attendance_missing', rank: 2, age: 0, fileId: sheet.fileId, classId: sheet.classId,
        title: `דף הנוכחות של ${sheet.className} לא מולא היום`, action: 'fill' });
    }
    const absent = absentIds(sheet.legend);
    const open = sheet.records.filter(record => absent.has(record.primaryStatusId) && !String(record.note || '').trim() && record.dateKey <= clock.today)
      .map(record => ({ ...record, age: daysBetween(record.dateKey, clock.today) }))
      .filter(record => (escalation ? record.age >= escalateDays : true));
    // One item per pupil: the oldest absence without contact; the panel shows how long it has been open.
    const byStudent = new Map();
    for (const record of open.sort((a, b) => b.age - a.age)) if (!byStudent.has(record.studentId)) byStudent.set(record.studentId, record);
    const rows = [...byStudent.values()];
    if (rows.length > 3 && !escalation) {
      items.push({ id: `absent_${sheet.fileId}`, kind: 'absent_group', rank: 1, age: rows[0].age, fileId: sheet.fileId, classId: sheet.classId,
        title: `${rows.length} תלמידים ב${sheet.className} נעדרו ואין רישום של קשר`, detail: rows.map(row => name(row.studentId)).filter(Boolean).join(', '), action: 'fill' });
      continue;
    }
    for (const row of rows) {
      const total = sheet.totals?.[row.studentId];
      items.push({
        id: `absent_${sheet.fileId}_${row.studentId}_${row.dateKey}`, kind: escalation ? 'escalated' : 'absent', rank: escalation ? 0 : 1, age: row.age,
        fileId: sheet.fileId, classId: sheet.classId, studentId: row.studentId, dateKey: row.dateKey, record: row,
        title: `${name(row.studentId) || 'תלמיד/ה'} לא הגיע/ה ${row.age === 0 ? 'היום' : row.age === 1 ? 'אתמול' : `לפני ${row.age} ימים`}`,
        // The running total, not only today: people underestimate how much a pupil has missed.
        detail: [sheet.className, total ? `${total} היעדרויות השנה` : '', escalation ? 'עדיין אין רישום של קשר' : ''].filter(Boolean).join(' · '),
        action: 'contact',
      });
    }
  }
  for (const task of tasks) {
    if (done(task) || !task.dueDate) continue;
    const late = daysBetween(task.dueDate, clock.today);
    if (late < 0) continue;
    items.push({ id: `task_${task.id}`, kind: 'task', rank: late === 0 ? 2 : 3, age: late, taskId: task.id,
      title: task.title || 'משימה', detail: late === 0 ? 'להיום' : `באיחור ${late} ימים`, action: 'task' });
  }
  items.sort((a, b) => a.rank - b.rank || b.age - a.age);
  return { items: items.slice(0, limit), more: Math.max(0, items.length - limit), total: items.length };
}

export const CONTACT_OPTIONS = Object.freeze([
  { id: 'called', label: 'התקשרתי' },
  { id: 'visited', label: 'ביקרתי' },
  { id: 'known', label: 'הסיבה ידועה' },
]);

// Only the fact of contact is written, never what was said: conversations with families stay with the people in them.
export function contactNote(optionId, actorName, today) {
  const label = CONTACT_OPTIONS.find(item => item.id === optionId)?.label || 'טופל';
  return `קשר: ${label} (${[actorName, today].filter(Boolean).join(', ')})`;
}

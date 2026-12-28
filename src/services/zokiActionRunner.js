import { calendarDateFields } from '../utils/calendarInteractions.js';
import { summarizeStudentAttendance } from './studentAttendanceSummary.js';
import { applyDashboardLayout } from '../utils/dashboardWidgets.js';
import { releaseActionWrite, reserveActionWrite, summarizeAttendance } from '../utils/zokiActions.js';
import { academicYearForDate } from '../utils/academicYears.js';
import { schoolJobTitle } from '../utils/staffManagement.js';
import { driveSyncChanged } from '../utils/driveSyncPing.js';

const denied = text => ({ saved: false, text });
const undoOf = (card, tool, fields) => ({ tool, allowed: true, write: true, fields, lines: ['ביטול הפעולה'], requestId: `${card.requestId}_undo` });
const undoCreated = (card, kind, id) => (id ? undoOf(card, 'undo_created', { kind, id }) : null);

async function defaultDeps() {
  const [{ collection, doc, getDoc, getDocs, query, where, addDoc, deleteDoc, setDoc, updateDoc, arrayRemove }, { db }, attendance, classes, paths, tasks, teams, staffApi, lifecycle, deletion, staffRepo, years, worker, drive] = await Promise.all([
    import('firebase/firestore'),
    import('../firebase.js'),
    import('./firestore/attendanceRepository.js'),
    import('./firestore/classStudentRepository.js'),
    import('./firestore/paths.js'),
    import('./firestore/taskRepository.js'),
    import('./firestore/teamRepository.js'),
    import('./adminUserService.js'),
    import('./firestore/studentLifecycleRepository.js'),
    import('./firestore/studentDeletionRepository.js'),
    import('./firestore/staffManagementRepository.js'),
    import('./firestore/academicYearRepository.js'),
    import('./zokiClaudeService.js'),
    import('./driveSyncService.js'),
  ]);
  const { saveAttendanceCell } = attendance;
  const { createClass, updateClass } = classes;
  const { schoolCollection, schoolDoc } = paths;
  const { createOrganizationTask, createPersonalTask, patchTaskFields, updateTaskStatus, updateTaskAssignee } = tasks;
  const { addSchoolTeamMembers, createSchoolTeam } = teams;
  return {
    db,
    saveAttendanceCell,
    createClass,
    updateClass,
    createPersonalTask,
    createOrganizationTask,
    patchTaskFields,
    updateTaskStatus,
    updateTaskAssignee,
    createSchoolTeam,
    addSchoolTeamMembers,
    createStaff: input => staffApi.createStaffInvitation(input),
    updateStaff: input => staffApi.updateStaffUser(input),
    setStaffRole: input => staffApi.setUserRole(input),
    deleteTask: input => tasks.deleteTask(input),
    deleteEvent: (schoolId, id) => deleteDoc(doc(db, `events_${schoolId}`, id)).then(() => driveSyncChanged(schoolId)),
    archiveClass: input => classes.setClassArchived(input),
    deleteTeam: (schoolId, id) => deleteDoc(schoolDoc(db, schoolId, 'teams', id)),
    removeTeamMembers: (schoolId, teamId, memberIds) => updateDoc(schoolDoc(db, schoolId, 'teams', teamId), { memberIds: arrayRemove(...memberIds) }),
    revokeStaff: input => staffApi.manageStaffInvitation(input),
    // Spark-safe: the same rule-checked transaction the staff screen uses.
    changeStaffMember: input => staffRepo.changeStaffMember({ db, confirmed: true, ...input }),
    // Role, permission, active state, name and phone: checked and written by the Worker with the server's own key.
    staffChange: input => worker.requestStaffChange(input),
    createStudent: input => classes.createStudent({ db, ...input }),
    updateStudent: input => classes.updateStudent({ db, ...input }),
    addStudentNote: input => classes.addStudentNote({ db, ...input }),
    transferStudent: input => lifecycle.transferEnrollmentWithinYear({ db, ...input }),
    changeStudentStatus: input => lifecycle.changeEnrollmentStatus({ db, ...input }),
    deleteStudent: input => deletion.permanentlyDeleteStudent(input),
    studentContext: async (schoolId, studentId) => {
      const snap = await getDoc(schoolDoc(db, schoolId, 'students', studentId));
      if (!snap.exists()) return null;
      const student = { id: snap.id, ...snap.data() };
      const classSnap = student.classId ? await getDoc(schoolDoc(db, schoolId, 'classes', student.classId)).catch(() => null) : null;
      const currentClass = classSnap?.exists() ? { id: classSnap.id, ...classSnap.data() } : null;
      const yearId = String(student.currentEnrollmentId || '').split('__')[1] || currentClass?.academicYearId || years.academicYearIdFromLegacy(student.academicYear || currentClass?.academicYear);
      let enrollment = null;
      if (yearId) {
        const enrollmentSnap = await getDoc(schoolDoc(db, schoolId, 'studentEnrollments', lifecycle.studentEnrollmentId(student.id, yearId))).catch(() => null);
        enrollment = enrollmentSnap?.exists() ? { id: enrollmentSnap.id, ...enrollmentSnap.data() } : lifecycle.enrollmentFromStudent({ student, classItem: currentClass, academicYearId: yearId });
      }
      return { student, enrollment, currentClass };
    },
    getEvent: async (schoolId, id) => {
      const snap = await getDoc(doc(db, `events_${schoolId}`, id));
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    },
    updateEvent: (schoolId, id, patch) => updateDoc(doc(db, `events_${schoolId}`, id), patch).then(() => driveSyncChanged(schoolId)),
    restoreEvent: (schoolId, id, data) => setDoc(doc(db, `events_${schoolId}`, id), data).then(() => driveSyncChanged(schoolId)),
    getDashboard: async uid => {
      const snap = await getDoc(doc(db, 'users', uid));
      return snap.exists() ? (snap.data().dashboardPreferences?.widgets || []) : [];
    },
    saveDashboard: (uid, widgets) => updateDoc(doc(db, 'users', uid), { 'dashboardPreferences.widgets': widgets }),
    getStaff: async userId => {
      const snap = await getDoc(doc(db, 'users', userId));
      return snap.exists() ? snap.data() : null;
    },
    addEvent: (schoolId, fields) => addDoc(collection(db, `events_${schoolId}`), { ...fields, schoolId, createdAt: new Date().toISOString() }).then(saved => { driveSyncChanged(schoolId); return saved; }),
    saveQuestion: (schoolId, question) => drive.saveQuestion(schoolId, question),
    stopQuestion: (schoolId, id) => drive.stopQuestion(schoolId, id),
    sendToPrincipal: (schoolId, text) => drive.sendToPrincipal(schoolId, text),
    attendanceSheets: async (schoolId, classId) => (await getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance')))).docs
      .map(item => ({ id: item.id, ...item.data() })).filter(file => file.status !== 'archived' && !file.trashedAt && (!classId || file.classId === classId)),
    readLegend: async (schoolId, fileId) => (await getDocs(collection(db, 'schools', schoolId, 'files', fileId, 'attendanceLegend'))).docs.map(item => ({ id: item.id, ...item.data() })),
    addLegendItem: input => attendance.addAttendanceLegendItem({ db, ...input }),
    renameLegendItem: input => attendance.renameAttendanceLegendItem({ db, ...input }),
    listClassStudents: async ({ schoolId, classId, gradeLevel }) => {
      const gradeKey = value => String(value || '').replace(/שכבת|שכבה|כיתה|כיתת/gu, '').replace(/[^\p{L}\p{N}]/gu, '');
      const [classSnap, studentSnap, enrollSnap] = await Promise.all([getDocs(schoolCollection(db, schoolId, 'classes')), getDocs(schoolCollection(db, schoolId, 'students')), getDocs(schoolCollection(db, schoolId, 'studentEnrollments')).catch(() => ({ docs: [] }))]);
      const wanted = classSnap.docs.map(item => ({ id: item.id, ...item.data() }))
        .filter(item => item.status !== 'archived')
        .filter(item => (classId ? item.id === classId : !gradeLevel || gradeKey(item.gradeLevel) === gradeKey(gradeLevel)))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he'));
      const students = studentSnap.docs.map(item => ({ id: item.id, ...item.data() })).filter(item => !item.status || item.status === 'active');
      // The yearly enrolment is what the classes screen counts; the student card's own class is the fallback.
      const enrolled = new Map();
      for (const item of enrollSnap.docs.map(row => row.data())) {
        if (item.enrollmentStatus && item.enrollmentStatus !== 'active') continue;
        if (item.classId && item.studentId) enrolled.set(`${item.classId}|${item.studentId}`, item.displayName || '');
      }
      const nameOf = student => student.fullName || [student.firstName, student.lastName].filter(Boolean).join(' ');
      const roster = classItem => {
        const names = new Map(students.filter(student => student.classId === classItem.id).map(student => [student.id, nameOf(student)]));
        for (const [key, displayName] of enrolled) {
          const [enrolledClass, studentId] = key.split('|');
          if (enrolledClass !== classItem.id || names.has(studentId)) continue;
          const card = students.find(student => student.id === studentId);
          names.set(studentId, card ? nameOf(card) : displayName);
        }
        return [...names.values()].filter(Boolean).sort((a, b) => a.localeCompare(b, 'he'));
      };
      return wanted.map(item => ({
        className: item.name || 'כיתה', gradeLevel: item.gradeLevel || '',
        students: roster(item),
      }));
    },
    getClass: async (schoolId, classId) => {
      const snap = await getDoc(schoolDoc(db, schoolId, 'classes', classId));
      return snap.exists() ? snap.data() : null;
    },
    getTask: async (schoolId, taskId, uid) => {
      // School tasks live in two places: the new one and the original one. Both are on the tasks screen.
      for (const mode of ['nested', 'legacy']) {
        const saved = await getDoc(schoolDoc(db, schoolId, 'tasks', taskId, mode)).catch(() => null);
        if (saved?.exists()) return tasks.normalizeOrganizationTask({ ...saved.data(), id: saved.id }, mode);
      }
      const personal = uid ? await getDoc(doc(db, 'users', uid, 'personalTasks', taskId)).catch(() => null) : null;
      if (personal?.exists() && (!personal.data().schoolId || personal.data().schoolId === schoolId)) return tasks.normalizePersonalTask({ ...personal.data(), id: personal.id });
      return null;
    },
    overviewData: async ({ schoolId, kind, id }) => {
      const read = promise => promise.then(snap => snap.docs.map(item => ({ id: item.id, ...item.data() }))).catch(() => []);
      const classes = await read(getDocs(schoolCollection(db, schoolId, 'classes')));
      const staff = await Promise.all([
        read(getDocs(query(collection(db, 'users'), where('schoolId', '==', schoolId)))),
        read(getDocs(query(collection(db, 'users'), where('schoolIds', 'array-contains', schoolId)))),
      ]).then(lists => [...new Map(lists.flat().map(item => [item.id, item])).values()]);
      if (kind === 'staff') {
        const both = async (name, ...rules) => {
          const lists = await Promise.all(['legacy', 'nested'].map(mode => read(getDocs(query(schoolCollection(db, schoolId, name, mode), ...rules)))));
          return [...new Map(lists.flat().map(item => [item.id, item])).values()].filter(item => item.status !== 'archived');
        };
        const [teams, tasks] = await Promise.all([both('teams'), both('tasks', where('assigneeIds', 'array-contains', id))]);
        return { person: staff.find(item => item.id === id) || null, classes, teams, tasks };
      }
      const students = (await read(getDocs(schoolCollection(db, schoolId, 'students')))).filter(item => !item.status || item.status === 'active');
      const classId = kind === 'class' ? id : students.find(item => item.id === id)?.classId || '';
      const sheets = (await read(getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance'), where('classId', '==', classId || '-'))))).filter(file => file.status !== 'archived' && !file.trashedAt);
      const records = [];
      const legend = [];
      for (const file of sheets) {
        const base = collection(db, 'schools', schoolId, 'files', file.id, 'attendanceRecords');
        const [legendRows, recordRows] = await Promise.all([
          read(getDocs(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceLegend'))),
          read(getDocs(kind === 'student' ? query(base, where('studentId', '==', id)) : base)),
        ]);
        legend.push(...legendRows); records.push(...recordRows);
      }
      const books = classId ? (await read(getDocs(query(collection(db, `schools/${schoolId}/gradebooks`), where('classId', '==', classId))))).filter(item => item.status !== 'archived' && !item.trashedAt) : [];
      const grades = [];
      for (const book of books) grades.push(...(await read(getDocs(collection(db, `schools/${schoolId}/gradebooks/${book.id}/grades`)))).map(item => ({ ...item, subjects: book.subjects || [] })));
      return { students, classes, staff, classId, records, legend, grades: kind === 'student' ? grades.filter(item => item.studentId === id) : grades };
    },
    readAttendance: async ({ schoolId, studentId, classId, from, to }) => {
      const files = await getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance')));
      const sheets = files.docs.map(item => ({ id: item.id, ...item.data() })).filter(file => !classId || file.classId === classId);
      const records = [];
      const legend = [];
      for (const file of sheets) {
        const [legendSnap, recordSnap] = await Promise.all([
          getDocs(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceLegend')),
          getDocs(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceRecords')),
        ]);
        legend.push(...legendSnap.docs.map(item => ({ id: item.id, ...item.data() })));
        records.push(...recordSnap.docs.map(item => item.data()).filter(record => record.studentId === studentId && record.dateKey >= from && record.dateKey <= to));
      }
      return { records, legend };
    },
    getAttendanceRecord: async ({ schoolId, fileId, studentId, dateKey }) => {
      const snap = await getDoc(doc(db, 'schools', schoolId, 'files', fileId, 'attendanceRecords', `${studentId}__${dateKey}`));
      return snap.exists() ? { primaryStatusId: snap.data().primaryStatusId || '', actionIds: snap.data().actionIds || [], note: snap.data().note || '' } : { primaryStatusId: '', actionIds: [], note: '' };
    },
    readEvents: async ({ schoolId, from, to, grade }) => {
      const start = new Date(`${from}T12:00:00`);
      const snap = await getDocs(query(collection(db, `events_${schoolId}`), where('year', '==', start.getFullYear()), where('month', '==', start.getMonth())));
      return snap.docs.map(item => ({ id: item.id, ...item.data() })).filter(event => {
        const date = String(event.date || '').slice(0, 10);
        if (date < from || date > to) return false;
        return !grade || event.audience?.grade === grade || event.grade === grade;
      });
    },
  };
}

const nameOfStudent = student => student?.fullName || [student?.firstName, student?.lastName].filter(Boolean).join(' ') || '';
const average = values => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

// Subject averages of one pupil, from the grade mapping's own calculated results.
function gradeLines(rows) {
  const lines = [];
  for (const row of rows) {
    for (const subject of row.subjects || []) {
      const raw = row.calculated?.[subject.id];
      const value = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
      if (Number.isFinite(value)) lines.push({ subject: subject.name, value: Math.round(value) });
    }
  }
  return lines;
}

// Plain text of what was read. `names` lists every pupil named in it, so the caller can replace them before the model sees it.
export function overviewText(kind, fields, data, today = new Date().toISOString().slice(0, 10)) {
  if (kind === 'staff') {
    if (!data.person) return { text: 'לא מצאתי את איש הצוות.', names: [] };
    const open = data.tasks.filter(task => !['done', 'completed', 'cancelled'].includes(task.status) && !task.completedAt);
    const late = open.filter(task => task.dueDate && task.dueDate < today);
    const homeroom = data.classes.filter(item => item.teacherId === data.person.id && item.status !== 'archived');
    const teams = data.teams.filter(team => (team.memberIds || []).includes(data.person.id) || (team.leaderIds || []).includes(data.person.id));
    return { names: [], text: [
      `איש צוות: ${data.person.fullName || ''}${data.person.jobTitle ? ` · ${data.person.jobTitle}` : ''}`,
      `מחנך/ת של: ${homeroom.map(item => `${item.name} (${item.gradeLevel || ''})`).join(', ') || 'אין'}`,
      `צוותים: ${teams.map(team => team.name).join(', ') || 'אין'}`,
      `משימות פתוחות: ${open.length}, מהן באיחור: ${late.length}`,
      ...open.sort((a, b) => String(a.dueDate || '9').localeCompare(String(b.dueDate || '9'))).slice(0, 15).map(task => `- ${task.title}${task.dueDate ? ` (עד ${task.dueDate}${task.dueDate < today ? ', באיחור' : ''})` : ''}`),
    ].join('\n') };
  }
  const classItem = data.classes.find(item => item.id === data.classId);
  const teacher = data.staff.find(item => item.id === classItem?.teacherId)?.fullName || '';
  const header = classItem ? `כיתה: ${classItem.name} · שכבה ${classItem.gradeLevel || ''}${teacher ? ` · מחנך/ת ${teacher}` : ''}` : 'כיתה: לא משויך';
  const roster = kind === 'student' ? data.students.filter(item => item.id === fields.studentId) : data.students.filter(item => item.classId === data.classId);
  if (!roster.length) return { text: kind === 'student' ? 'לא מצאתי את התלמיד.' : `${header}\nאין תלמידים רשומים בכיתה.`, names: [] };
  const rows = roster.map(student => {
    const attendance = summarizeStudentAttendance(data.records.filter(record => record.studentId === student.id), data.legend, today);
    const grades = gradeLines(data.grades.filter(item => item.studentId === student.id));
    return { student, attendance, grades, mean: average(grades.map(item => item.value)) };
  }).sort((a, b) => nameOfStudent(a.student).localeCompare(nameOfStudent(b.student), 'he'));
  const status = part => (part.total ? `${part.percent}% נוכחות (${part.total} ימים מסומנים; ${part.statuses.map(item => `${item.label} ${item.count}`).join(', ')})` : 'אין סימונים');
  if (kind === 'student') {
    const [row] = rows;
    return { names: [nameOfStudent(row.student)], text: [
      `תלמיד/ה: ${nameOfStudent(row.student)}`, header,
      row.student.programTypes?.length ? `מסלול: ${row.student.programTypes.join(', ')}` : '',
      `נוכחות ב־30 הימים האחרונים: ${status(row.attendance.recent)}`,
      `נוכחות מתחילת השנה: ${status(row.attendance.year)}`,
      row.attendance.notes.length ? `הערות נוכחות אחרונות: ${row.attendance.notes.map(item => `${item.dateKey} ${item.note}`).join('; ')}` : '',
      row.grades.length ? `ציונים: ${row.grades.map(item => `${item.subject} ${item.value}`).join(', ')} (ממוצע ${row.mean})` : 'ציונים: לא הוזנו',
    ].filter(Boolean).join('\n') };
  }
  return { names: rows.map(row => nameOfStudent(row.student)), text: [
    header, `תלמידים: ${rows.length}`,
    ...rows.map(row => `- ${nameOfStudent(row.student)}: נוכחות שנה ${row.attendance.year.percent ?? '—'}%, 30 ימים ${row.attendance.recent.percent ?? '—'}%${row.mean !== null ? `, ממוצע ציונים ${row.mean}` : ''}${row.grades.filter(item => item.value < 55).length ? `, נכשלים: ${row.grades.filter(item => item.value < 55).map(item => item.subject).join(', ')}` : ''}`),
  ].join('\n') };
}

export async function runZokiAction(card, context, deps) {
  if (!card?.allowed) return denied(card?.reason || 'אין הרשאה לפעולה הזו.');
  const io = deps || await defaultDeps();
  const { schoolId, actor } = context;
  if (card.write) {
    const gate = reserveActionWrite(schoolId, actor.uid, card.requestId);
    if (!gate.ok) return denied(gate.reason === 'duplicate' ? 'הפעולה הזו כבר נשמרה.' : 'אפשר לאשר עוד פעולות בעוד כמה דקות.');
  }
  try {
    const outcome = await perform(card, context, io);
    return outcome;
  } catch (error) {
    if (card.write) releaseActionWrite(schoolId, actor.uid, card.requestId);
    const code = String(error?.code || error?.message || '');
    if (code.includes('CLASS_EXISTS')) return denied('כיתה בשם הזה כבר קיימת בשנת הלימודים. לא נשמר עותק נוסף.');
    if (code.includes('STUDENT_NOT_ARCHIVED')) return denied('אפשר למחוק לצמיתות רק תלמיד שכבר בארכיון או שפרש. לא נמחק דבר.');
    if (code.includes('CROSS_YEAR_TRANSFER')) return denied('אפשר להעביר תלמיד רק לכיתה באותה שנת לימודים. לא נשמר דבר.');
    if (code.includes('AMBIGUOUS_ACADEMIC_YEAR')) return denied('לא הצלחתי לזהות את שנת הלימודים של הכיתה. לא נשמר דבר.');
    if (code.includes('stale-proposal')) return denied('הפרטים השתנו מאז ההצעה. בקשו מזוקי שוב.');
    if (code.includes('staff-protected')) return denied('אפשר לשנות דרך זוקי רק אנשי צוות רגילים (צופה או עורך), לא מנהלים ולא את עצמך. לא נשמר דבר.');
    if (code.includes('permission-not-allowed')) return denied('את ההרשאה הזו אפשר לתת רק ממסך ההרשאות. לא נשמר דבר.');
    if (code.includes('staff-not-found')) return denied('איש הצוות לא נמצא. לא נשמר דבר.');
    if (code.includes('multi-school')) return denied('איש הצוות שייך לכמה בתי ספר, ולכן השבתה תחסום אותו בכולם. אפשר להסיר את הגישה שלו לבית הספר הזה במקום. לא נשמר דבר.');
    if (/agent-not-configured|not-found|unreachable|Failed to fetch|NetworkError/iu.test(code)) return denied('השרת של זוקי לא זמין כרגע לשינוי הזה. לא נשמר דבר.');
    if (code.includes('self-message')) return denied('זו הודעה למנהל, ואת/ה המנהל/ת. לא נשלח דבר.');
    if (code.includes('principal-not-found')) return denied('לא מצאתי מנהל פעיל בבית הספר. לא נשלח דבר.');
    if (code.includes('routine-limit')) return denied('יש כבר 20 שאלות פעילות לצוות. אפשר לעצור אחת ולנסות שוב.');
    if (/permission-denied|PERMISSION_DENIED/iu.test(code)) return denied('אין הרשאה לשמור את זה. לא נשמר דבר.');
    return denied('השמירה נדחתה. לא נשמר דבר.');
  }
}

async function perform(card, context, io) {
  const { schoolId, actor } = context;
  const fields = card.fields;
  if (card.tool === 'read_attendance') {
    const data = await io.readAttendance({ schoolId, ...fields });
    return { saved: false, text: summarizeAttendance({ studentName: fields.studentName, from: fields.from, to: fields.to, ...data }) };
  }
  if (card.tool === 'list_class_students') {
    const groups = await io.listClassStudents({ schoolId, ...fields });
    if (!groups.length) return { saved: false, text: fields.gradeLevel ? `לא מצאתי כיתות בשכבה ${fields.gradeLevel}.` : 'לא מצאתי כיתות להצגה.' };
    const text = groups.map(group => [`**${group.className}**${group.gradeLevel ? ` · ${group.gradeLevel}` : ''} · ${group.students.length} תלמידים`, ...group.students.map((name, index) => `${index + 1}. ${name}`), group.students.length ? '' : 'אין תלמידים רשומים בכיתה.'].filter(Boolean).join('\n')).join('\n\n');
    return { saved: false, text };
  }
  if (['student_overview', 'class_overview', 'staff_overview'].includes(card.tool)) {
    const kind = card.tool.split('_')[0];
    const data = await io.overviewData({ schoolId, kind, id: fields.studentId || fields.classId || fields.userId });
    return { saved: false, ...overviewText(kind, fields, data) };
  }
  if (card.tool === 'read_calendar') {
    const events = await io.readEvents({ schoolId, ...fields });
    const lines = events.map(event => `${event.date} ${event.title}${event.audience?.grade ? ` (שכבה ${event.audience.grade})` : ''}`);
    return { saved: false, text: lines.length ? lines.join('\n') : 'אין אירועים בטווח.' };
  }
  if (card.tool === 'mark_attendance_group') {
    const file = { id: fields.fileId, classId: fields.classId || '', _dataMode: 'nested' };
    const before = [];
    for (const entry of fields.entries) {
      const previous = await io.getAttendanceRecord({ schoolId, fileId: fields.fileId, studentId: entry.studentId, dateKey: fields.dateKey });
      before.push({ studentId: entry.studentId, statusId: previous.primaryStatusId, name: entry.name });
      await io.saveAttendanceCell({ db: io.db, schoolId, file, actor, studentId: entry.studentId, dateKey: fields.dateKey, value: { ...previous, primaryStatusId: entry.statusId, note: previous.note || '' } });
    }
    const restore = before.filter(entry => entry.statusId);
    return { saved: true, text: `הנוכחות נשמרה ל־${fields.entries.length} תלמידים.`, undo: restore.length === before.length ? { ...card, fields: { ...fields, entries: restore }, requestId: `${card.requestId}_undo` } : null };
  }
  if (card.tool === 'edit_attendance_cell' || card.tool === 'edit_attendance_note') {
    const file = { id: fields.fileId, classId: fields.classId || '', _dataMode: 'nested' };
    const previous = card.previous || await io.getAttendanceRecord({ schoolId, ...fields });
    const value = card.tool === 'edit_attendance_note'
      ? { ...previous, note: fields.note }
      : { ...previous, primaryStatusId: fields.statusId, note: previous.note || '' };
    await io.saveAttendanceCell({ db: io.db, schoolId, file, actor, studentId: fields.studentId, dateKey: fields.dateKey, value });
    return { saved: true, text: 'התא נשמר.', undo: { ...card, fields: { ...fields, statusId: previous.primaryStatusId, note: previous.note }, previous: value, requestId: `${card.requestId}_undo` } };
  }
  if (card.tool === 'create_staff_question') {
    const { memberIds, ...question } = fields;
    const saved = await io.saveQuestion(schoolId, { ...question, userIds: memberIds });
    if (saved?.repeated) return denied('השאלה הזו כבר נשלחת לצוות.');
    return { saved: true, text: 'השאלה נשלחה. התשובות יופיעו אצלך בדשבורד.', undo: undoOf(card, 'stop_staff_question', { id: saved.id }) };
  }
  if (card.tool === 'stop_staff_question') {
    await io.stopQuestion(schoolId, fields.id);
    return { saved: true, text: 'הפעולה בוטלה.' };
  }
  if (card.tool === 'message_principal') {
    await io.sendToPrincipal(schoolId, fields.text);
    return { saved: true, text: 'ההודעה נשלחה למנהל.' };
  }
  if (card.tool === 'set_legend_item') {
    const sheets = await io.attendanceSheets(schoolId, fields.classId);
    if (!sheets.length) return denied('לא מצאתי דף נוכחות. לא נשמר דבר.');
    for (const file of sheets) {
      const legend = await io.readLegend(schoolId, file.id);
      const existing = legend.find(item => String(item.shortCode || '').trim() === fields.code);
      if (existing) await io.renameLegendItem({ schoolId, fileId: file.id, itemId: existing.id, actor, label: fields.label });
      else await io.addLegendItem({ schoolId, file, actor, order: legend.length, input: { label: fields.label, shortCode: fields.code, color: '#8b5cf6', type: fields.effect === 'neutral' ? 'action' : 'status', attendanceEffect: fields.effect } });
    }
    return { saved: true, text: `המקרא עודכן ב־${sheets.length} דפי נוכחות.` };
  }
  if (card.tool === 'create_personal_task') {
    const created = await io.createPersonalTask({ db: io.db, schoolId, user: actor, input: fields, askWho: false, requestId: card.requestId });
    return { saved: true, text: 'המשימה האישית נשמרה.', undo: undoCreated(card, 'personal_task', created?.id || `quick_${card.requestId}`) };
  }
  if (card.tool === 'create_school_task' || card.tool === 'create_follow_up') {
    const input = card.tool === 'create_follow_up' ? {
      title: fields.title, dueDate: fields.dueDate, status: fields.status, tags: ['מעקב'],
      description: [`מקור: ${fields.sourceType} ${fields.sourceId}`, fields.nextStep && `הצעד הבא: ${fields.nextStep}`, fields.notes].filter(Boolean).join('\n'),
      assigneeIds: fields.ownerId ? [fields.ownerId] : [], scope: fields.ownerId ? 'assigned' : 'personal',
    } : { title: fields.title, dueDate: fields.dueDate, description: fields.description, assigneeIds: fields.assigneeId ? [fields.assigneeId] : [], teamId: fields.teamId, informedIds: fields.informIds || [], scope: fields.assigneeId ? 'assigned' : 'team' };
    const created = fields.ownerId || fields.assigneeId
      ? await io.createOrganizationTask({ db: io.db, schoolId, user: actor, input })
      : await io.createPersonalTask({ db: io.db, schoolId, user: actor, input: { ...input, description: input.description }, requestId: card.requestId });
    const kind = fields.ownerId || fields.assigneeId ? 'organization_task' : 'personal_task';
    return { saved: true, text: card.tool === 'create_follow_up' ? 'המעקב נשמר.' : 'המשימה נשמרה.', undo: undoCreated(card, kind, created?.id || (kind === 'personal_task' ? `quick_${card.requestId}` : '')) };
  }
  if (card.tool === 'update_task_fields') {
    const task = await io.getTask(schoolId, fields.taskId, actor.uid);
    if (!task) return denied('המשימה לא נמצאה. לא נשמר דבר.');
    await io.patchTaskFields({ db: io.db, schoolId, uid: actor.uid, task, fields });
    return { saved: true, text: 'המשימה עודכנה.', undo: { ...card, fields: { taskId: fields.taskId, title: task.title, description: task.description, dueDate: task.dueDate }, requestId: `${card.requestId}_undo` } };
  }
  if (card.tool === 'set_task_status') {
    const task = await io.getTask(schoolId, fields.taskId, actor.uid);
    if (!task) return denied('המשימה לא נמצאה. לא נשמר דבר.');
    await io.updateTaskStatus({ db: io.db, schoolId, uid: actor.uid, task, status: fields.status });
    return { saved: true, text: 'הסטטוס נשמר.', undo: { ...card, fields: { taskId: fields.taskId, status: task.status }, requestId: `${card.requestId}_undo` } };
  }
  if (card.tool === 'set_task_assignee') {
    const task = await io.getTask(schoolId, fields.taskId, actor.uid);
    if (!task) return denied('המשימה לא נמצאה. לא נשמר דבר.');
    await io.updateTaskAssignee({ db: io.db, schoolId, task, staffId: fields.assigneeId, assigned: fields.assigned, actorId: actor.uid });
    return { saved: true, text: 'השיוך נשמר.', undo: undoOf(card, 'set_task_assignee', { ...fields, assigned: !fields.assigned }) };
  }
  if (card.tool === 'create_class') {
    const classId = await io.createClass({ db: io.db, schoolId, actor, input: fields });
    return { saved: true, text: 'הכיתה נשמרה.', undo: undoCreated(card, 'class', classId) };
  }
  if (card.tool === 'update_class') {
    // The whole class record is the base of the update: only the fields that were asked for change.
    const existing = io.getClass ? await io.getClass(schoolId, fields.classId) : null;
    if (io.getClass && !existing) return denied('הכיתה לא נמצאה. לא נשמר דבר.');
    const base = existing || { name: card.previous?.name || fields.name, academicYear: card.previous?.academicYear || '' };
    const { classId, ...changes } = fields;
    await io.updateClass({ db: io.db, schoolId, actor, current: { id: classId, ...base }, input: { ...base, ...changes } });
    const before = existing ? { name: existing.name, gradeLevel: existing.gradeLevel || '', teacherId: existing.teacherId || '' } : card.previous;
    return { saved: true, text: 'הכיתה עודכנה.', undo: before ? undoOf(card, 'update_class', { classId, ...before }) : null };
  }
  if (card.tool === 'create_team') {
    const team = await io.createSchoolTeam({ db: io.db, schoolId, actor, name: fields.name, description: fields.description });
    return { saved: true, text: 'הצוות נשמר.', undo: undoCreated(card, 'team', team?.id) };
  }
  if (card.tool === 'add_team_members') {
    await io.addSchoolTeamMembers({ db: io.db, schoolId, teamId: fields.teamId, memberIds: fields.memberIds });
    return { saved: true, text: 'החברים נוספו.', undo: undoOf(card, 'remove_team_members', fields) };
  }
  if (['add_staff', 'update_staff', 'set_staff_role', 'set_staff_permission', 'deactivate_staff', 'remove_staff'].includes(card.tool)) {
    if (!context.manager) return denied('אין הרשאה לנהל סגל. לא נשמר דבר.');
    if (fields.userId && fields.userId === actor.uid) return denied('את הפרטים וההרשאות שלך אי אפשר לשנות דרך זוקי. לא נשמר דבר.');
    if (card.tool === 'add_staff') {
      const added = await io.createStaff({ schoolId, fullName: fields.fullName, email: fields.email, role: fields.role, source: 'zoki' });
      const text = added?.existingAccount
        ? 'איש הצוות נוסף לבית הספר עם החשבון הקיים שלו. הסיסמה שלו לא השתנתה.'
        : added?.delivery === 'email-failed'
          ? 'איש הצוות נוסף, אבל מייל קביעת הסיסמה לא נשלח. אפשר לשלוח אותו שוב ממסך הצוות.'
          : 'איש הצוות נוסף, ונשלח אליו מייל לקביעת סיסמה. לא נשמרה סיסמה.';
      return { saved: true, text, undo: added?.userId ? undoOf(card, 'remove_staff', { userId: added.userId }) : null };
    }
    if (card.tool === 'remove_staff') {
      await io.changeStaffMember({ actorId: actor.uid, schoolId, userId: fields.userId, operation: 'remove', requestId: card.requestId });
      return { saved: true, text: 'הגישה של איש הצוות לבית הספר הוסרה. החשבון עצמו לא נמחק.' };
    }
    if (card.tool === 'update_staff') {
      const previous = card.previous || await io.getStaff?.(fields.userId);
      if (fields.jobTitle) {
        await io.changeStaffMember({ actorId: actor.uid, schoolId, userId: fields.userId, operation: 'jobTitle', title: fields.jobTitle, expectedTitle: previous ? schoolJobTitle(previous, schoolId) : '', requestId: `${card.requestId}_title` });
      }
      if (fields.fullName || fields.phone) {
        await io.staffChange({ schoolId, userId: fields.userId, operation: 'profile', fullName: fields.fullName, phone: fields.phone, requestId: `${card.requestId}_profile` });
      }
      const undoFields = previous ? Object.fromEntries([['userId', fields.userId], ...['fullName', 'phone'].filter(key => fields[key] && previous[key]).map(key => [key, previous[key]]), ...(fields.jobTitle && schoolJobTitle(previous, schoolId) ? [['jobTitle', schoolJobTitle(previous, schoolId)]] : [])]) : null;
      return { saved: true, text: 'פרטי איש הצוות נשמרו.', undo: undoFields && Object.keys(undoFields).length > 1 ? undoOf(card, 'update_staff', undoFields) : null };
    }
    if (card.tool === 'set_staff_role') {
      const result = await io.staffChange({ schoolId, userId: fields.userId, operation: 'role', role: fields.role, requestId: card.requestId });
      const previous = card.previousRole || result?.previous?.role;
      return { saved: true, text: 'התפקיד נשמר.', undo: previous && previous !== fields.role ? undoOf(card, 'set_staff_role', { userId: fields.userId, role: previous }) : null };
    }
    if (card.tool === 'set_staff_permission') {
      const result = await io.staffChange({ schoolId, userId: fields.userId, operation: 'permission', permission: fields.permission, granted: fields.granted, requestId: card.requestId });
      const had = result?.previous?.granted;
      return { saved: true, text: fields.granted ? 'ההרשאה ניתנה. היא תיכנס לתוקף בכניסה הבאה של איש הצוות או ברענון הדף.' : 'ההרשאה הוסרה.', undo: had === fields.granted ? null : undoOf(card, 'set_staff_permission', { ...fields, granted: !fields.granted }) };
    }
    await io.staffChange({ schoolId, userId: fields.userId, operation: 'active', active: fields.active, requestId: card.requestId });
    return { saved: true, text: fields.active ? 'איש הצוות הופעל.' : 'איש הצוות הושבת. החשבון לא נמחק.', undo: undoOf(card, 'deactivate_staff', { ...fields, active: !fields.active }) };
  }
  if (card.tool === 'create_student') {
    const classItem = await io.getClass(schoolId, fields.classId);
    if (!classItem) return denied('הכיתה לא נמצאה. לא נשמר דבר.');
    const { classId, ...input } = fields;
    const studentId = await io.createStudent({ schoolId, actor, input: { ...input, joinedAt: input.joinedAt || new Date().toISOString().slice(0, 10) }, classItem: { id: classId, ...classItem } });
    return { saved: true, text: 'התלמיד/ה נוסף/ה לכיתה.', undo: studentId ? undoOf(card, 'set_student_status', { studentId, status: 'archived', reason: 'ביטול הוספה' }) : null };
  }
  if (['update_student', 'transfer_student', 'set_student_status', 'add_student_note', 'delete_student'].includes(card.tool)) {
    if (card.tool === 'delete_student') {
      if (!context.manager) return denied('מחיקה לצמיתות שמורה למנהל. לא נמחק דבר.');
      await io.deleteStudent({ schoolId, studentId: fields.studentId });
      return { saved: true, text: 'התלמיד/ה נמחק/ה לצמיתות.' };
    }
    if (card.tool === 'add_student_note') {
      await io.addStudentNote({ schoolId, actor, studentId: fields.studentId, content: fields.content, type: 'general', visibility: fields.visibility });
      return { saved: true, text: 'ההערה נשמרה בתיק.' };
    }
    const found = await io.studentContext(schoolId, fields.studentId);
    if (!found) return denied('התלמיד/ה לא נמצא/ה. לא נשמר דבר.');
    const { student, enrollment, currentClass } = found;
    const today = new Date().toISOString().slice(0, 10);
    if (card.tool === 'update_student') {
      const { studentId, ...changes } = fields;
      const input = { ...student, ...changes, fullName: changes.firstName || changes.lastName ? '' : student.fullName };
      await io.updateStudent({ schoolId, actor, student, input, classItem: currentClass });
      const before = Object.fromEntries(Object.keys(changes).map(key => [key, student[key] || '']));
      return { saved: true, text: 'פרטי התלמיד/ה עודכנו.', undo: undoOf(card, 'update_student', { studentId, ...before }) };
    }
    if (card.tool === 'transfer_student') {
      const nextClass = await io.getClass(schoolId, fields.classId);
      if (!nextClass) return denied('כיתת היעד לא נמצאה. לא נשמר דבר.');
      if (!enrollment) return denied('לא הצלחתי לזהות את שנת הלימודים של התלמיד/ה. לא נשמר דבר.');
      if (currentClass?.id === fields.classId) return denied('התלמיד/ה כבר בכיתה הזו.');
      await io.transferStudent({ schoolId, actor, student, enrollment, nextClass: { id: fields.classId, ...nextClass }, effectiveDate: today, reason: fields.reason || 'העברה דרך זוקי' });
      return { saved: true, text: 'התלמיד/ה הועבר/ה לכיתה החדשה. ההיסטוריה נשמרה.', undo: currentClass ? undoOf(card, 'transfer_student', { studentId: student.id, classId: currentClass.id, reason: 'ביטול העברה' }) : null };
    }
    const year = academicYearForDate(new Date());
    await io.changeStudentStatus({
      schoolId, actor, status: fields.status, effectiveDate: today,
      selections: [{ student, enrollment, currentClass, academicYear: enrollment ? { id: enrollment.academicYearId, label: enrollment.academicYearLabel || '' } : undefined }],
      reason: fields.reason || (fields.status === 'active' ? '' : 'עודכן דרך זוקי'), note: fields.note || '',
      graduationYear: fields.status === 'graduated' ? String(year?.gregorianEndYear ?? year?.endYear ?? '') : '',
    });
    const previous = student.status && student.status !== fields.status ? student.status : (fields.status === 'active' ? '' : 'active');
    return { saved: true, text: fields.status === 'active' ? 'התלמיד/ה הוחזר/ה לפעילות.' : 'המצב עודכן. המידע ההיסטורי נשמר.', undo: previous && previous !== 'completed' ? undoOf(card, 'set_student_status', { studentId: student.id, status: previous }) : null };
  }
  if (card.tool === 'delete_task') {
    const task = await io.getTask(schoolId, fields.taskId, actor.uid);
    if (!task) return denied('המשימה לא נמצאה. לא נמחק דבר.');
    await io.deleteTask({ db: io.db, schoolId, uid: actor.uid, task });
    return { saved: true, text: 'המשימה נמחקה.' };
  }
  if (card.tool === 'update_calendar_event') {
    const event = await io.getEvent(schoolId, fields.eventId);
    if (!event) return denied('האירוע לא נמצא. לא נשמר דבר.');
    const { eventId, date, ...rest } = fields;
    await io.updateEvent(schoolId, eventId, { ...rest, ...(date ? calendarDateFields(date) : {}), updatedBy: actor.uid });
    const before = Object.fromEntries(Object.keys(fields).filter(key => key !== 'eventId').map(key => [key, key === 'date' ? String(event.date || '').slice(0, 10) : (event[key] || '')]));
    return { saved: true, text: 'האירוע עודכן.', undo: undoOf(card, 'update_calendar_event', { eventId, ...before }) };
  }
  if (card.tool === 'delete_calendar_event') {
    const event = await io.getEvent(schoolId, fields.eventId);
    if (!event) return denied('האירוע לא נמצא. לא נמחק דבר.');
    await io.deleteEvent(schoolId, fields.eventId);
    const { id: eventId, ...data } = event;
    return { saved: true, text: 'האירוע נמחק מהגאנט.', undo: undoOf(card, 'restore_event', { eventId, data }) };
  }
  if (card.tool === 'restore_event') {
    await io.restoreEvent(schoolId, fields.eventId, fields.data);
    return { saved: true, text: 'הפעולה בוטלה.' };
  }
  if (card.tool === 'archive_class') {
    await io.archiveClass({ db: io.db, schoolId, actor, classItem: { id: fields.classId }, archived: fields.archived });
    return { saved: true, text: fields.archived ? 'הכיתה הועברה לארכיון.' : 'הכיתה הוחזרה מהארכיון.', undo: undoOf(card, 'archive_class', { classId: fields.classId, archived: !fields.archived }) };
  }
  if (card.tool === 'delete_team') {
    await io.deleteTeam(schoolId, fields.teamId);
    return { saved: true, text: 'הצוות נמחק.' };
  }
  if (card.tool === 'set_dashboard_layout') {
    const previous = await io.getDashboard(actor.uid);
    const next = fields.op === 'replace' && Array.isArray(fields.widgets)
      ? fields.widgets.slice(0, 8)
      : applyDashboardLayout(previous, fields);
    await io.saveDashboard(actor.uid, next);
    return { saved: true, text: 'סידור הדשבורד נשמר.', undo: undoOf(card, 'set_dashboard_layout', { op: 'replace', widgets: previous }) };
  }
  if (card.tool === 'create_calendar_event') {
    const dated = calendarDateFields(fields.date);
    const event = await io.addEvent(schoolId, { ...dated, title: fields.title, category: fields.category, description: fields.description, certainty: fields.certainty === 'tentative' ? 'tentative' : 'confirmed', visibleTo: 'all', audience: fields.grade ? { kind: 'activity', grade: fields.grade, subject: '', roleIds: [] } : null, createdBy: actor.uid });
    return { saved: true, text: 'האירוע נשמר.', undo: undoCreated(card, 'event', event?.id) };
  }
  if (card.tool === 'remove_team_members') {
    await io.removeTeamMembers(schoolId, fields.teamId, fields.memberIds);
    if (String(card.requestId || '').endsWith('_undo')) return { saved: true, text: 'הפעולה בוטלה.' };
    return { saved: true, text: 'החברים הוצאו מהצוות.', undo: undoOf(card, 'add_team_members', fields) };
  }
  if (card.tool === 'undo_created') {
    if (fields.kind === 'personal_task') await io.deleteTask({ db: io.db, schoolId, uid: actor.uid, task: { id: fields.id, _source: 'personal' } });
    else if (fields.kind === 'organization_task') await io.deleteTask({ db: io.db, schoolId, uid: actor.uid, task: { id: fields.id, _source: 'organization' } });
    else if (fields.kind === 'event') await io.deleteEvent(schoolId, fields.id);
    else if (fields.kind === 'class') await io.archiveClass({ db: io.db, schoolId, actor, classItem: { id: fields.id }, archived: true });
    else if (fields.kind === 'team') await io.deleteTeam(schoolId, fields.id);
    else if (fields.kind === 'staff_invite') await io.revokeStaff({ schoolId, invitationId: fields.id, action: 'revoke' });
    else return denied('אי אפשר לבטל את הפעולה הזו.');
    return { saved: true, text: 'הפעולה בוטלה.' };
  }
  return denied('הפעולה הזו אינה זמינה. לא נשמר דבר.');
}

import { academicYearForDate } from './academicYears.js';
import { DASHBOARD_WIDGET_TYPES } from './dashboardWidgets.js';
import { subscribePrivateSession } from './browserPrivacy.js';
import { V1_TOOLS, guardProposals } from '../../worker/src/zokiActionTools.js';

const WINDOW = 600000;
const WRITE_CAP = 60;
const windows = new Map();
subscribePrivateSession(() => windows.clear());

const text = (value, max) => String(value || '').replace(/\s+/gu, ' ').trim().slice(0, max);
const day = value => (/^\d{4}-\d{2}-\d{2}$/u.test(value || '') ? value : '');
const id = value => (/^[\w-]{1,128}$/u.test(value || '') ? value : '');
const ids = values => [...new Set((Array.isArray(values) ? values : String(values || '').split(/[,\s]+/u)).map(id).filter(Boolean))].slice(0, 50);

export const WEEKDAY_NAMES = Object.freeze(['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי']);
const spec = (keys, write, sanitize, lines) => ({ keys, write, sanitize, lines });

export const STUDENT_STATUS_LABELS = Object.freeze({
  archived: 'העברה לארכיון', withdrawn: 'סימון כפורש/ת', dropout: 'סימון כנושר/ת', transferred: 'סימון כעבר/ה בית ספר', graduated: 'הפיכה לבוגר/ת', active: 'החזרה לפעילות',
});
// The same key the students screen asks for each change of status.
const STUDENT_STATUS_KEYS = Object.freeze({
  archived: ['students.archive', 'students_archive'], withdrawn: ['students.markWithdrawn'], dropout: ['students.markWithdrawn', 'students.markDropout'],
  transferred: ['students.markWithdrawn'], graduated: ['students.markGraduate'], active: ['students.restore'],
});

// Tools only the browser proposes. The model is never offered them, so pupils' names stay on this device.
const LOCAL_TOOLS = new Set(['mark_attendance_group']);

const SPECS = {
  mark_attendance_group: spec(['attendance_edit'], true, input => {
    const fileId = id(input.fileId);
    const dateKey = day(input.dateKey);
    const entries = (Array.isArray(input.entries) ? input.entries : [])
      .map(entry => ({ studentId: id(entry.studentId), statusId: id(entry.statusId), name: text(entry.name, 120) }))
      .filter(entry => entry.studentId && entry.statusId).slice(0, 80);
    if (!fileId || !dateKey || !entries.length) return { error: 'חסרים גיליון, תאריך או תלמידים.' };
    return { value: { fileId, classId: id(input.classId), className: text(input.className, 80), dateKey, entries, groups: (Array.isArray(input.groups) ? input.groups : []).slice(0, 10).map(group => ({ label: text(group.label, 40), names: (group.names || []).map(name => text(name, 120)).slice(0, 80) })) } };
  }, fields => [`נוכחות ${fields.className || ''} ב־${fields.dateKey}`.replace(/\s+/gu, ' '), ...fields.groups.map(group => `${group.label} (${group.names.length}): ${group.names.join(', ')}`)]),
  create_personal_task: spec(['tasks.create'], true, input => {
    const title = text(input.title, 180);
    if (title.length < 2) return { error: 'חסרה כותרת למשימה.' };
    return { value: { title, dueDate: day(input.dueDate), description: text(input.description, 2000) } };
  }, fields => [`משימה אישית: ${fields.title}`, fields.dueDate && `תאריך: ${fields.dueDate}`, fields.description && `תיאור: ${fields.description}`]),
  student_overview: spec(['students.view', 'students_view', 'attendance_view', 'grades.view'], false, input => (id(input.studentId) ? { value: { studentId: id(input.studentId) } } : { error: 'לא זוהה תלמיד.' }), fields => [`תמונת מצב של ${fields.studentId}`]),
  class_overview: spec(['students.view', 'students_view', 'attendance_view', 'classes.update', 'classes_update'], false, input => (id(input.classId) ? { value: { classId: id(input.classId) } } : { error: 'לא זוהתה כיתה.' }), fields => [`תמונת מצב של כיתה ${fields.classId}`]),
  staff_overview: spec(['staff_view', 'staff.view', 'staff_edit', 'tasks.editAll'], false, input => (id(input.userId) ? { value: { userId: id(input.userId) } } : { error: 'לא זוהה איש צוות.' }), fields => [`תמונת מצב של ${fields.userId}`]),
  create_school_task: spec(['tasks.create'], true, input => {
    const title = text(input.title, 180);
    if (title.length < 2) return { error: 'חסרה כותרת למשימה.' };
    const assigneeId = id(input.assigneeId);
    return { value: { title, dueDate: day(input.dueDate), description: text(input.description, 2000), assigneeId, teamId: id(input.teamId), informIds: ids(input.informIds).filter(item => item !== assigneeId).slice(0, 10) } };
  }, fields => [`משימת מוסד: ${fields.title}`, fields.assigneeId && `אחראי: ${fields.assigneeId}`, fields.teamId && `צוות: ${fields.teamId}`, fields.informIds?.length && `יראו את המשימה גם: ${fields.informIds.join(', ')}`, fields.dueDate && `תאריך: ${fields.dueDate}`, fields.description && `פרטים: ${fields.description}`]),
  update_task_fields: spec(['tasks.editAll', 'tasks.create'], true, input => {
    const taskId = id(input.taskId);
    if (!taskId) return { error: 'חסר מזהה משימה.' };
    const value = { taskId };
    if (input.title) value.title = text(input.title, 180);
    if (input.description) value.description = text(input.description, 2000);
    if (input.dueDate) value.dueDate = day(input.dueDate);
    if (!value.title && !value.description && !value.dueDate) return { error: 'לא נבחר שדה לעדכון.' };
    return { value };
  }, fields => [`עדכון משימה ${fields.taskId}`, fields.title && `כותרת: ${fields.title}`, fields.dueDate && `תאריך: ${fields.dueDate}`, fields.description && `תיאור: ${fields.description}`]),
  set_task_status: spec(['tasks.editAll', 'tasks.viewOwn'], true, input => {
    const taskId = id(input.taskId);
    if (!taskId || !['todo', 'in_progress', 'done'].includes(input.status)) return { error: 'סטטוס לא מוכר.' };
    return { value: { taskId, status: input.status } };
  }, fields => [`סטטוס המשימה ${fields.taskId}: ${{ todo: 'לביצוע', in_progress: 'בביצוע', done: 'הושלמה' }[fields.status]}`]),
  set_task_assignee: spec(['tasks.assign'], true, input => {
    const taskId = id(input.taskId);
    const assigneeId = id(input.assigneeId);
    if (!taskId || !assigneeId) return { error: 'חסר מזהה משימה או אחראי.' };
    return { value: { taskId, assigneeId, assigned: input.assigned !== false } };
  }, fields => [`שיוך ${fields.assigneeId} למשימה ${fields.taskId}`]),
  read_attendance: spec(['attendance_view', 'attendance_edit'], false, input => {
    const from = day(input.from);
    const to = day(input.to);
    if (!from || !to || from > to) return { error: 'טווח תאריכים לא תקין.' };
    if (!id(input.studentId) && text(input.studentName, 120).length < 2) return { error: 'חסר תלמיד.' };
    return { value: { studentId: id(input.studentId), studentName: text(input.studentName, 120), from, to, classId: id(input.classId) } };
  }, fields => [`קריאת נוכחות: ${fields.studentName || fields.studentId}`, `מ־${fields.from} עד ${fields.to}`]),
  edit_attendance_cell: spec(['attendance_edit'], true, input => {
    const fileId = id(input.fileId);
    const studentId = id(input.studentId);
    const dateKey = day(input.dateKey);
    if (!fileId || !studentId || !dateKey) return { error: 'חסרים גיליון, תלמיד או תאריך.' };
    return { value: { fileId, studentId, dateKey, statusId: id(input.statusId) } };
  }, fields => [`עדכון נוכחות ${fields.studentId} ב־${fields.dateKey}`, `סטטוס: ${fields.statusId || 'ללא סימון'}`]),
  edit_attendance_note: spec(['attendance_edit'], true, input => {
    const fileId = id(input.fileId);
    const studentId = id(input.studentId);
    const dateKey = day(input.dateKey);
    const note = text(input.note, 2000);
    if (!fileId || !studentId || !dateKey || note.length < 1) return { error: 'חסרים גיליון, תלמיד, תאריך או הערה.' };
    return { value: { fileId, studentId, dateKey, note } };
  }, fields => [`הערה בנוכחות ${fields.studentId} ב־${fields.dateKey}`, fields.note]),
  read_calendar: spec(['calendar.view', 'calendar_view'], false, input => {
    const from = day(input.from);
    const to = day(input.to);
    if (!from || !to || from > to) return { error: 'טווח תאריכים לא תקין.' };
    return { value: { from, to, grade: text(input.grade, 20) } };
  }, fields => [`קריאת אירועי גאנט ${fields.from}–${fields.to}`, fields.grade && `שכבה ${fields.grade}`]),
  create_calendar_event: spec(['calendar.create', 'calendar.edit', 'calendar_edit'], true, input => {
    const title = text(input.title, 120);
    const date = day(input.date);
    if (title.length < 2 || !date) return { error: 'חסרים כותרת או תאריך לאירוע.' };
    const certainty = input.certainty === 'tentative' ? 'tentative' : 'confirmed';
    return { value: { title, date, category: text(input.category, 40) || 'כללי', description: text(input.description, 500), grade: text(input.grade, 20), certainty } };
  }, fields => [`אירוע גאנט: ${fields.title}`, `תאריך: ${fields.date}`, fields.certainty === 'tentative' ? 'מצב: לא סגור' : 'מצב: סגור', fields.grade && `שכבה: ${fields.grade}`, fields.category && `קטגוריה: ${fields.category}`]),
  create_follow_up: spec(['tasks.create'], true, input => {
    const title = text(input.title, 180);
    const dueDate = day(input.dueDate);
    if (title.length < 2 || !dueDate) return { error: 'למעקב חסרים כותרת או תאריך.' };
    const status = ['todo', 'in_progress', 'done'].includes(input.status) ? input.status : 'todo';
    return { value: { title, dueDate, status, ownerId: id(input.ownerId), sourceType: input.sourceType === 'event' ? 'event' : 'task', sourceId: id(input.sourceId), nextStep: text(input.nextStep, 500), notes: text(input.notes, 2000) } };
  }, fields => [`מעקב: ${fields.title}`, `סטטוס: ${fields.status}`, fields.ownerId && `אחראי: ${fields.ownerId}`, `תאריך: ${fields.dueDate}`, fields.nextStep && `הצעד הבא: ${fields.nextStep}`, fields.notes && `הערות: ${fields.notes}`]),
  list_class_students: spec(['students.view', 'students_view', 'classes.update', 'classes_update'], false, input => ({ value: { classId: id(input.classId), gradeLevel: text(input.gradeLevel, 20) } }),
    fields => [fields.classId ? `רשימה שמית: ${fields.classId}` : fields.gradeLevel ? `רשימה שמית לשכבה ${fields.gradeLevel}` : 'רשימה שמית של כל הכיתות']),
  create_class: spec(['classes.create', 'classes_create'], true, input => {
    const name = text(input.name, 80);
    if (name.length < 2) return { error: 'חסר שם כיתה.' };
    const year = academicYearForDate(new Date());
    return { value: { name, gradeLevel: text(input.gradeLevel, 20), academicYear: text(input.academicYear, 40) || year.hebrewLabel || year.label || '' } };
  }, fields => [`כיתה חדשה: ${fields.name}`, fields.gradeLevel && `שכבה: ${fields.gradeLevel}`, `שנת לימודים: ${fields.academicYear}`]),
  update_class: spec(['classes.update', 'classes_update'], true, input => {
    const classId = id(input.classId);
    if (!classId) return { error: 'חסר מזהה כיתה.' };
    const value = { classId };
    if (input.name) value.name = text(input.name, 80);
    if (input.gradeLevel) value.gradeLevel = text(input.gradeLevel, 20);
    if (input.teacherId) value.teacherId = id(input.teacherId);
    if (!value.name && !value.gradeLevel && value.teacherId === undefined) return { error: 'לא נבחר שדה לעדכון.' };
    return { value };
  }, fields => [`עדכון כיתה ${fields.classId}`, fields.name && `שם: ${fields.name}`, fields.gradeLevel && `שכבה: ${fields.gradeLevel}`, fields.teacherId && `מחנך: ${fields.teacherId}`]),
  create_team: spec(['teams_edit'], true, input => {
    const name = text(input.name, 120);
    if (name.length < 2) return { error: 'חסר שם צוות.' };
    return { value: { name, description: text(input.description, 500) } };
  }, fields => [`צוות חדש: ${fields.name}`, fields.description && fields.description]),
  add_staff: spec(['staff_edit'], true, input => {
    const fullName = text(input.fullName, 120);
    const email = String(input.email || '').trim().toLowerCase().slice(0, 120);
    const role = input.role === 'editor' ? 'editor' : 'viewer';
    if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) return { error: 'חסרים שם או דוא״ל תקינים.' };
    return { value: { fullName, email, role } };
  }, fields => [`הוספת איש צוות: ${fields.fullName}`, fields.email, `תפקיד: ${fields.role}`, 'נשלח לו מייל לקביעת סיסמה. לא נשמרת סיסמה.']),
  update_staff: spec(['staff_edit'], true, input => {
    const userId = id(input.userId);
    if (!userId) return { error: 'חסר איש צוות.' };
    const value = { userId };
    if (input.fullName) value.fullName = text(input.fullName, 120);
    if (input.phone) value.phone = text(input.phone, 32);
    if (input.jobTitle) value.jobTitle = text(input.jobTitle, 120);
    if (!value.fullName && !value.phone && !value.jobTitle) return { error: 'לא נבחר שדה לעדכון.' };
    return { value };
  }, fields => [`עדכון איש צוות ${fields.userId}`, fields.fullName && `שם: ${fields.fullName}`, fields.jobTitle && `תפקיד: ${fields.jobTitle}`, fields.phone && `טלפון: ${fields.phone}`]),
  set_staff_role: spec(['staff_edit'], true, input => {
    const userId = id(input.userId);
    const role = input.role === 'editor' ? 'editor' : input.role === 'viewer' ? 'viewer' : '';
    if (!userId || !role) return { error: 'אפשר לקבוע רק צופה או עורך.' };
    return { value: { userId, role } };
  }, fields => [`תפקיד ${fields.userId}: ${fields.role}`]),
  set_staff_permission: spec(['staff_edit'], true, input => {
    const userId = id(input.userId);
    const permission = text(input.permission, 64);
    if (!userId || !/^[a-z0-9._]{3,64}$/iu.test(permission)) return { error: 'חסרים איש צוות או הרשאה.' };
    return { value: { userId, permission, granted: input.granted !== false } };
  }, fields => [`${fields.granted ? 'מתן' : 'הסרת'} ${fields.permission} ל־${fields.userId}`]),
  deactivate_staff: spec(['staff_edit'], true, input => {
    const userId = id(input.userId);
    if (!userId) return { error: 'חסר איש צוות.' };
    return { value: { userId, active: input.active === true } };
  }, fields => [fields.active ? `הפעלה מחדש של ${fields.userId}` : `השבתת ${fields.userId}`, 'אין מחיקה.']),
  create_staff_question: spec(['tasks.assignMandatory'], true, input => {
    const title = text(input.title, 180);
    if (title.length < 2) return { error: 'חסרה השאלה לצוות.' };
    const every = input.every === 'week' ? 'week' : 'day';
    const weekday = every === 'week' && Number.isInteger(Number(input.weekday)) && Number(input.weekday) >= 0 && Number(input.weekday) <= 4 ? Number(input.weekday) : 0;
    return { value: { title, every, weekday, memberIds: ids(input.memberIds), contact: input.contact === true } };
  }, fields => [`שאלה לצוות: ${fields.title}`, fields.every === 'week' ? `בכל שבוע, מיום ${WEEKDAY_NAMES[fields.weekday]}` : 'בכל יום לימודים', fields.memberIds.length ? `אל: ${fields.memberIds.join(', ')}` : 'אל: כל המחנכים', fields.contact && 'תשובת „כן” נרשמת בדף הנוכחות']),
  message_principal: spec(['tasks.viewOwn'], true, input => {
    const message = String(input.text || '').trim().slice(0, 2000);
    return message.length < 2 ? { error: 'חסר תוכן להודעה.' } : { value: { text: message } };
  }, fields => ['הודעה למנהל', fields.text]),
  set_legend_item: spec(['attendance_edit'], true, input => {
    const code = text(input.code, 4);
    const label = text(input.label, 80);
    if (!code || label.length < 2) return { error: 'חסרים קוד או שם למקרא.' };
    return { value: { code, label, effect: ['present', 'absent', 'excused_absence', 'approved_activity'].includes(input.effect) ? input.effect : 'neutral', classId: id(input.classId) } };
  }, fields => [`מקרא הנוכחות: ${fields.code} - ${fields.label}`, fields.classId ? `כיתה: ${fields.classId}` : 'בכל הכיתות']),
  set_dashboard_layout: spec(['tasks.viewOwn'], true, input => {
    const op = ['add', 'remove', 'move', 'resize'].includes(input.op) ? input.op : '';
    if (!op) return { error: 'חסרה פעולה לדשבורד.' };
    const type = DASHBOARD_WIDGET_TYPES.includes(input.type) ? input.type : '';
    if (op === 'add' && !type) return { error: 'סוג התצוגה לא מוכר.' };
    const index = Number.isInteger(Number(input.index)) ? Number(input.index) : 0;
    return { value: { op, type, path: text(input.path, 80), title: text(input.title, 60), size: input.size === 'half' ? 'half' : 'full', index, direction: input.direction === 'up' ? 'up' : 'down' } };
  }, fields => [`דשבורד: ${fields.op}`, fields.type, fields.path].filter(Boolean)),
  remove_staff: spec(['staff.remove', 'staff_delete', 'staff_edit'], true, input => (id(input.userId) ? { value: { userId: id(input.userId) } } : { error: 'חסר איש צוות.' }),
    fields => [`הסרת הגישה של ${fields.userId} לבית הספר`, 'החשבון עצמו לא נמחק.']),
  create_student: spec(['students.create', 'students_create'], true, input => {
    const firstName = text(input.firstName, 60);
    const lastName = text(input.lastName, 60);
    const classId = id(input.classId);
    if (firstName.length < 1 || lastName.length < 1 || !classId) return { error: 'חסרים שם פרטי, שם משפחה או כיתה.' };
    return { value: { firstName, lastName, classId, idNumber: text(input.idNumber, 20), phone: text(input.phone, 32), parentPhone: text(input.parentPhone, 32), joinedAt: day(input.joinedAt) } };
  }, fields => [`תלמיד/ה חדש/ה: ${fields.firstName} ${fields.lastName}`, `כיתה: ${fields.classId}`, fields.idNumber && `מספר מזהה: ${fields.idNumber}`, fields.phone && `טלפון: ${fields.phone}`, fields.parentPhone && `טלפון הורה: ${fields.parentPhone}`, fields.joinedAt && `הצטרפות: ${fields.joinedAt}`]),
  update_student: spec(['students.update', 'students_update', 'students.edit', 'students_edit'], true, input => {
    const studentId = id(input.studentId);
    if (!studentId) return { error: 'לא זוהה תלמיד.' };
    const value = { studentId };
    for (const [key, max] of [['firstName', 60], ['lastName', 60], ['idNumber', 20], ['phone', 32], ['parentPhone', 32]]) if (input[key]) value[key] = text(input[key], max);
    if (Object.keys(value).length < 2) return { error: 'לא נבחר שדה לעדכון.' };
    return { value };
  }, fields => [`עדכון פרטי ${fields.studentId}`, fields.firstName && `שם פרטי: ${fields.firstName}`, fields.lastName && `שם משפחה: ${fields.lastName}`, fields.idNumber && `מספר מזהה: ${fields.idNumber}`, fields.phone && `טלפון: ${fields.phone}`, fields.parentPhone && `טלפון הורה: ${fields.parentPhone}`]),
  transfer_student: spec(['students.transferClass', 'students_transfer_class'], true, input => {
    const studentId = id(input.studentId);
    const classId = id(input.classId);
    if (!studentId || !classId) return { error: 'חסרים תלמיד או כיתת יעד.' };
    return { value: { studentId, classId, reason: text(input.reason, 300) } };
  }, fields => [`העברת ${fields.studentId} לכיתה ${fields.classId}`, fields.reason && `סיבה: ${fields.reason}`, 'ההיסטוריה נשמרת.']),
  set_student_status: spec(['students.archive', 'students_archive', 'students.markWithdrawn', 'students.markDropout', 'students.markGraduate', 'students.restore'], true, input => {
    const studentId = id(input.studentId);
    if (!studentId || !STUDENT_STATUS_LABELS[input.status]) return { error: 'חסרים תלמיד או מצב מוכר.' };
    return { value: { studentId, status: input.status, reason: text(input.reason, 300), note: text(input.note, 1000) } };
  }, fields => [`${fields.studentId}: ${STUDENT_STATUS_LABELS[fields.status]}`, fields.reason && `סיבה: ${fields.reason}`, fields.note && `הערה: ${fields.note}`, fields.status === 'active' ? '' : 'המידע ההיסטורי והתיק האישי נשמרים.']),
  delete_student: spec(['students.archive', 'students_archive'], true, input => (id(input.studentId) ? { value: { studentId: id(input.studentId) } } : { error: 'לא זוהה תלמיד.' }),
    fields => [`מחיקה לצמיתות של ${fields.studentId}`, 'נמחקים גם ההיסטוריה, השיוכים השנתיים, התיק האישי והקבצים. אי אפשר לשחזר.']),
  add_student_note: spec(['students.addNotes', 'students_add_notes'], true, input => {
    const studentId = id(input.studentId);
    const content = text(input.content, 2000);
    if (!studentId || content.length < 2) return { error: 'חסרים תלמיד או תוכן להערה.' };
    return { value: { studentId, content, visibility: input.visibility === 'school_admin' ? 'school_admin' : 'class_staff' } };
  }, fields => [`הערה בתיק של ${fields.studentId}`, fields.content, fields.visibility === 'school_admin' ? 'גלויה להנהלה בלבד' : 'גלויה לצוות הכיתה']),
  delete_task: spec(['tasks.editAll', 'tasks_edit', 'tasks.create'], true, input => (id(input.taskId) ? { value: { taskId: id(input.taskId) } } : { error: 'חסרה משימה.' }),
    fields => [`מחיקת המשימה ${fields.taskId}`]),
  update_calendar_event: spec(['calendar.edit', 'calendar_edit'], true, input => {
    const eventId = id(input.eventId);
    if (!eventId) return { error: 'לא זוהה אירוע.' };
    const value = { eventId };
    if (input.title) value.title = text(input.title, 120);
    if (day(input.date)) value.date = day(input.date);
    if (input.description) value.description = text(input.description, 500);
    if (['confirmed', 'tentative'].includes(input.certainty)) value.certainty = input.certainty;
    if (Object.keys(value).length < 2) return { error: 'לא נבחר שדה לעדכון.' };
    return { value };
  }, fields => [`עדכון האירוע ${fields.eventId}`, fields.title && `כותרת: ${fields.title}`, fields.date && `תאריך: ${fields.date}`, fields.certainty && (fields.certainty === 'tentative' ? 'מצב: לא סגור' : 'מצב: סגור'), fields.description && `תיאור: ${fields.description}`]),
  delete_calendar_event: spec(['calendar.edit', 'calendar_edit'], true, input => (id(input.eventId) ? { value: { eventId: id(input.eventId) } } : { error: 'לא זוהה אירוע.' }),
    fields => [`מחיקת האירוע ${fields.eventId} מהגאנט`]),
  archive_class: spec(['classes.archive', 'classes_archive'], true, input => (id(input.classId) ? { value: { classId: id(input.classId), archived: input.archived !== false } } : { error: 'חסרה כיתה.' }),
    fields => [fields.archived ? `העברת כיתה ${fields.classId} לארכיון` : `החזרת כיתה ${fields.classId} מהארכיון`, 'התלמידים לא נמחקים.']),
  remove_team_members: spec(['teams_edit'], true, input => {
    const teamId = id(input.teamId);
    const memberIds = ids(input.memberIds);
    if (!teamId || !memberIds.length) return { error: 'חסרים צוות או חברים.' };
    return { value: { teamId, memberIds } };
  }, fields => [`הוצאת חברים מצוות ${fields.teamId}`, fields.memberIds.join(', ')]),
  delete_team: spec(['teams_edit'], true, input => (id(input.teamId) ? { value: { teamId: id(input.teamId) } } : { error: 'חסר צוות.' }),
    fields => [`מחיקת הצוות ${fields.teamId}`, 'המשימות והאנשים לא נמחקים.']),
  add_team_members: spec(['teams_edit'], true, input => {
    const teamId = id(input.teamId);
    const memberIds = ids(input.memberIds);
    if (!teamId || !memberIds.length) return { error: 'חסרים צוות או חברים.' };
    return { value: { teamId, memberIds } };
  }, fields => [`הוספת חברים לצוות ${fields.teamId}`, fields.memberIds.join(', ')]),
};

export function requestKey(tool, fields) {
  const body = JSON.stringify(fields);
  let hash = 0;
  for (let index = 0; index < body.length; index += 1) hash = (hash * 33 + body.charCodeAt(index)) >>> 0;
  return `zoki_${tool}_${hash.toString(16)}`;
}

const STAFF_TOOLS = new Set(['add_staff', 'update_staff', 'set_staff_role', 'set_staff_permission', 'deactivate_staff', 'remove_staff']);
// Only the principal may do these, as on the screens.
const MANAGER_TOOLS = new Set(['delete_student']);

export function prepareZokiAction(proposal, { permissions = {}, manager = false, actorId = '' } = {}) {
  const tool = proposal?.tool;
  const entry = SPECS[tool];
  if (!entry || (!V1_TOOLS[tool] && !LOCAL_TOOLS.has(tool))) return null;
  const parsed = entry.sanitize(proposal.input || {});
  if (parsed.error) return { tool, allowed: false, write: entry.write, reason: parsed.error, lines: [parsed.error], fields: {}, requestId: '' };
  const teacherChange = tool === 'update_class' && parsed.value.teacherId;
  const assignsSomeone = (tool === 'create_follow_up' && parsed.value.ownerId) || (tool === 'create_school_task' && parsed.value.assigneeId);
  const canAssign = manager || permissions['tasks.assign'] === true || permissions.tasks_assign === true;
  const staffChange = STAFF_TOOLS.has(tool);
  const selfLock = staffChange && parsed.value.userId && parsed.value.userId === actorId;
  const keys = tool === 'set_student_status' ? STUDENT_STATUS_KEYS[parsed.value.status] : entry.keys;
  const allowed = (manager || keys.some(key => permissions[key] === true))
    && (!MANAGER_TOOLS.has(tool) || manager)
    && (!staffChange || manager)
    && !selfLock
    && (!teacherChange || manager || permissions['classes.assignTeacher'] === true || permissions.classes_assign_teacher === true)
    && (!assignsSomeone || canAssign);
  return {
    tool,
    allowed,
    write: entry.write,
    reason: selfLock ? 'את הפרטים וההרשאות שלך אי אפשר לשנות דרך זוקי, כדי לא לנעול את עצמך בטעות. את זה עושים במסך הפרופיל.' : (allowed ? '' : 'אין הרשאה לפעולה הזו.'),
    lines: [...entry.lines(parsed.value), !allowed && 'אין הרשאה לפעולה הזו.'].filter(Boolean),
    fields: parsed.value,
    requestId: requestKey(tool, parsed.value),
  };
}

export function proposalsFromReply(userText, proposals = [], earlierText = '') {
  return guardProposals(userText, proposals, earlierText);
}

export function proposalFromReply(userText, proposals = [], earlierText = '') {
  const [proposal] = guardProposals(userText, proposals, earlierText);
  return proposal || null;
}

export function reserveActionWrite(schoolId, uid, requestId) {
  const key = `${uid}:${schoolId}`;
  const now = Date.now();
  const recent = (windows.get(key) || []).filter(item => item.at > now - WINDOW);
  if (recent.some(item => item.id === requestId)) return { ok: false, reason: 'duplicate' };
  if (recent.length >= WRITE_CAP) return { ok: false, reason: 'rate' };
  recent.push({ id: requestId, at: now });
  windows.set(key, recent);
  return { ok: true };
}

export function releaseActionWrite(schoolId, uid, requestId) {
  const key = `${uid}:${schoolId}`;
  windows.set(key, (windows.get(key) || []).filter(item => item.id !== requestId));
}

export function summarizeAttendance({ studentName = '', from, to, records = [], legend = [] }) {
  const byId = new Map(legend.map(item => [item.id, item]));
  const rows = records.filter(record => record.dateKey >= from && record.dateKey <= to)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  const counts = new Map();
  const notes = [];
  for (const record of rows) {
    const status = byId.get(record.primaryStatusId);
    const label = status ? `${status.shortCode} ${status.label}` : (record.primaryStatusId || 'ללא סימון');
    counts.set(label, (counts.get(label) || 0) + 1);
    if (record.note) notes.push(`${record.dateKey}: ${record.note}`);
  }
  const tally = [...counts.entries()].map(([label, count]) => `${label} × ${count}`).join(', ') || 'אין סימונים';
  return [`נוכחות ${studentName || 'התלמיד'} ${from}–${to}: ${tally}.`, notes.length ? `הערות:\n${notes.join('\n')}` : ''].filter(Boolean).join('\n');
}

export { ids };

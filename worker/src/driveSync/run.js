// One pass of the Drive sync for one school: read both sides, plan, write the app, write the file, remember what was agreed.
import { calculateGradebook } from '../../../src/utils/gradeFormula.js';
import { emptyAttendanceState, linkRows, parseTracker, planAttendance } from './attendancePlan.js';
import { PAST_DAYS, planGantt } from './ganttPlan.js';
import { planGrades } from './gradesPlan.js';
import { cellMatches, metaRequests, structureRequests } from './sheetsApi.js';
import { addDays, cellKey, hash, schoolYearStart } from './text.js';

export const KINDS = Object.freeze(['attendance', 'gantt', 'grades']);
const MINUTE = 60000;
const LOCK = 2 * MINUTE;
const APP_EVERY = { attendance: 10 * MINUTE, gantt: 120 * MINUTE, grades: 60 * MINUTE };
const ROSTER_FOR = 60 * MINUTE;
const PASSES = 6;
const BY = 'drive-sync';

const root = schoolId => `driveSync/${schoolId}`;
export const paths = {
  config: schoolId => `${root(schoolId)}/meta/config`,
  status: schoolId => `${root(schoolId)}/meta/status`,
  report: (schoolId, kind) => `${root(schoolId)}/meta/report_${kind}`,
  state: (schoolId, kind) => `${root(schoolId)}/state/${kind}`,
};
const parse = (value, fallback) => { try { return JSON.parse(value) ?? fallback; } catch { return fallback; } };
const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);

export function normalizeConfig(data = {}) {
  const mode = value => (['preview', 'on'].includes(value) ? value : 'off');
  const map = value => Object.fromEntries(Object.entries(value || {}).filter(([key, item]) => key && typeof item === 'string').slice(0, 400));
  const part = value => ({ mode: mode(value?.mode), sheetId: text(value?.sheetId, 128), tab: text(value?.tab, 120), allowClear: value?.allowClear === true });
  return {
    attendance: { ...part(data.attendance), classes: map(data.attendance?.classes), answers: map(data.attendance?.answers) },
    gantt: part(data.gantt),
    grades: { ...part(data.grades), tabs: map(data.grades?.tabs) },
  };
}

export const israelToday = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(now));
export const israelHour = now => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)));

async function digest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes.slice(0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
}

// The school keeps its records either in "students_{school}" or under "schools/{school}": the one that has classes.
export async function dataPaths(store, schoolId) {
  const legacy = await store.query(`classes_${schoolId}`);
  const nested = legacy.length ? [] : await store.query(`schools/${schoolId}/classes`);
  const at = (old, now) => (nested.length ? `schools/${schoolId}/${now}` : `${old}_${schoolId}`);
  return { classes: legacy.length ? legacy : nested, students: at('students', 'students'), enrollments: at('student_enrollments', 'studentEnrollments'), personalFiles: at('personal_files', 'personalFiles') };
}
const yearIdOf = item => item.academicYearId || (/(20\d{2})\D+(20\d{2})/u.exec(item.academicYear || '') || []).slice(1, 3).reduce((id, year) => `${id}_${year}`, 'year').replace(/^year$/u, '');

async function loadRoster(store, schoolId, { now, today, classIds }) {
  const found = await dataPaths(store, schoolId);
  const classes = found.classes.filter(item => item.status !== 'archived').map(item => ({ id: item.id, name: item.name || '', gradeLevel: item.gradeLevel || '', academicYear: item.academicYear || '', yearId: yearIdOf(item) }));
  const [students, files] = await Promise.all([store.query(found.students), store.query(`schools/${schoolId}/files`, [['fileType', 'EQUAL', 'attendance']])]);
  const fileOf = {};
  for (const classId of classIds) {
    const open = files.filter(file => file.classId === classId && file.status !== 'archived' && !file.trashedAt);
    const current = open.filter(file => !file.dateRange?.start || (file.dateRange.start <= today && today <= file.dateRange.end));
    const pick = (current.length ? current : open).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
    if (pick) fileOf[classId] = pick.id;
  }
  const roster = { at: now, students: students.map(item => ({ id: item.id, fullName: item.fullName || [item.firstName, item.lastName].filter(Boolean).join(' '), firstName: item.firstName || '', lastName: item.lastName || '', classId: item.classId || '', status: item.status || 'active', currentEnrollmentId: item.currentEnrollmentId || '' })),
    classes, paths: { students: found.students, enrollments: found.enrollments, personalFiles: found.personalFiles }, fileOf, legends: {}, days: {}, members: {} };
  await Promise.all(Object.values(fileOf).map(async fileId => {
    const base = `schools/${schoolId}/files/${fileId}`;
    const [legend, days, members] = await Promise.all([store.query(`${base}/attendanceLegend`), store.query(`${base}/attendanceDays`), store.query(`${base}/attendanceMembers`)]);
    roster.legends[fileId] = legend.map(item => ({ id: item.id, label: item.label || '', shortCode: item.shortCode || '', type: item.type || 'status', active: item.active !== false }));
    roster.days[fileId] = days.map(item => item.id);
    roster.members[fileId] = members.map(item => item.id);
  }));
  return roster;
}

const recordValue = item => ({ status: item?.primaryStatusId || '', actions: item?.actionIds || [], note: item?.note || '' });

// App writes of one attendance plan. Also brings the roster up to date, so the next pass sees them.
async function attendanceWrites({ store, schoolId, plan, roster, today, quiet, conflicts }) {
  const writes = [];
  const student = id => roster.students.find(item => item.id === id);
  const classOf = id => roster.classes.find(item => item.id === id);
  const fileBase = fileId => `schools/${schoolId}/files/${fileId}`;
  const addMember = (person, classId) => {
    const fileId = roster.fileOf[classId];
    if (!fileId || roster.members[fileId]?.includes(person.id)) return;
    writes.push(store.write(`${fileBase(fileId)}/attendanceMembers/${person.id}`, { schoolId, fileId, classId, studentId: person.id, displayName: person.fullName, joinedAt: '', endDate: '', status: 'active', included: true, order: roster.members[fileId].length, createdBy: BY }, { stamps: ['createdAt'] }));
    roster.members[fileId].push(person.id);
  };
  const records = plan.app.filter(item => item.op === 'record');
  const recordPath = item => `${fileBase(item.fileId)}/attendanceRecords/${item.studentId}__${item.dateKey}`;
  const current = await store.many(records.map(recordPath));
  const stampKey = hash(`${today}${Math.random()}`);
  for (const [index, item] of records.entries()) {
    const existing = current.get(recordPath(item));
    const previous = recordValue(existing);
    if (cellKey(previous) === cellKey(item.value)) continue;
    // Changed in the app after this run began: the file still wins, and what was there is kept.
    if (item.expect && existing && cellKey(previous) !== cellKey(item.expect) && !conflicts.some(row => row.studentId === item.studentId && row.dateKey === item.dateKey)) conflicts.push({ studentId: item.studentId, name: student(item.studentId)?.fullName || '', dateKey: item.dateKey, kept: '', other: [previous.status, ...previous.actions, previous.note].filter(Boolean).join(' ') });
    const common = { schoolId, fileId: item.fileId, classId: item.classId, studentId: item.studentId, dateKey: item.dateKey };
    const value = { primaryStatusId: item.value.status, actionIds: item.value.actions, note: item.value.note.slice(0, 2000) };
    writes.push(store.write(recordPath(item), { ...common, ...value, updatedBy: BY }, { stamps: ['updatedAt'], expect: existing ? existing._updateTime : null }));
    if (!quiet || existing) writes.push(store.write(`${fileBase(item.fileId)}/attendanceHistory/drive_${stampKey}_${index}`, { ...common, recordId: `${item.studentId}__${item.dateKey}`, type: existing ? 'cell_updated' : 'cell_created', previous: existing ? { primaryStatusId: previous.status, actionIds: previous.actions, note: previous.note } : null, next: value, source: 'drive', createdBy: BY }, { stamps: ['createdAt'] }));
    if (!roster.days[item.fileId].includes(item.dateKey)) {
      roster.days[item.fileId].push(item.dateKey);
      writes.push(store.write(`${fileBase(item.fileId)}/attendanceDays/${item.dateKey}`, { id: item.dateKey, dateKey: item.dateKey, scheduled: true, blocked: false, blockedReason: '', source: 'drive', schoolId, fileId: item.fileId, createdBy: BY }, { stamps: ['createdAt', 'updatedAt'] }));
    }
    if (student(item.studentId)) addMember(student(item.studentId), item.classId);
  }
  for (const [index, item] of plan.app.entries()) {
    const person = student(item.studentId);
    const history = fields => store.write(`${roster.paths.students}/${item.studentId}/history/drive_${stampKey}_${index}`, { schoolId, studentId: item.studentId, ...fields, reason: 'סנכרון מהקובץ בדרייב', effectiveDate: today, createdBy: BY }, { stamps: ['createdAt'] });
    if (item.op === 'legendAdd') {
      const { id, ...fields } = item.item;
      writes.push(store.write(`${fileBase(item.fileId)}/attendanceLegend/${id}`, { schoolId, fileId: item.fileId, ...fields, createdBy: BY }, { stamps: ['createdAt', 'updatedAt'] }));
      roster.legends[item.fileId].push({ ...item.item });
    } else if (item.op === 'legendLabel') {
      writes.push(store.write(`${fileBase(item.fileId)}/attendanceLegend/${item.id}`, { label: item.label, updatedBy: BY }, { merge: true, stamps: ['updatedAt'] }));
      roster.legends[item.fileId].find(row => row.id === item.id).label = item.label;
    } else if (item.op === 'rename') {
      const names = { firstName: item.firstName, lastName: item.lastName, fullName: item.fullName };
      writes.push(store.write(`${roster.paths.students}/${item.studentId}`, { ...names, updatedBy: BY }, { merge: true, stamps: ['updatedAt'] }), history({ type: 'name_changed', previousName: item.previous, nextName: item.fullName }));
      for (const [fileId, members] of Object.entries(roster.members)) if (members.includes(item.studentId)) writes.push(store.write(`${fileBase(fileId)}/attendanceMembers/${item.studentId}`, { displayName: item.fullName }, { merge: true }));
      if (person.currentEnrollmentId && await store.get(`${roster.paths.enrollments}/${person.currentEnrollmentId}`)) writes.push(store.write(`${roster.paths.enrollments}/${person.currentEnrollmentId}`, { displayName: item.fullName, updatedBy: BY }, { merge: true, stamps: ['updatedAt'] }));
      Object.assign(person, names);
    } else if (item.op === 'transfer') {
      const target = classOf(item.classId);
      const from = classOf(person.classId);
      const enrollmentId = `${person.id}__${target.yearId}`;
      const placed = { classId: target.id, className: target.name };
      const existing = await store.get(`${roster.paths.enrollments}/${enrollmentId}`);
      writes.push(existing
        ? store.write(`${roster.paths.enrollments}/${enrollmentId}`, { ...placed, grade: target.gradeLevel, updatedBy: BY }, { merge: true, stamps: ['updatedAt'] })
        : store.write(`${roster.paths.enrollments}/${enrollmentId}`, { studentId: person.id, schoolId, academicYearId: target.yearId, academicYearLabel: target.academicYear, ...placed, grade: target.gradeLevel, majorIds: [], studyProgramIds: [], enrollmentStatus: 'active', startDate: today, endDate: '', exitReason: '', displayName: person.fullName, createdBy: BY, updatedBy: BY }, { stamps: ['createdAt', 'updatedAt'] }));
      writes.push(store.write(`${roster.paths.students}/${person.id}`, { ...placed, gradeLevel: target.gradeLevel, academicYear: target.academicYear, currentEnrollmentId: enrollmentId, status: 'active', updatedBy: BY }, { merge: true, stamps: ['updatedAt'] }),
        history({ type: 'class_transfer', previousClassId: from?.id || '', previousClassName: from?.name || '', nextClassId: target.id, nextClassName: target.name, academicYearId: target.yearId }));
      Object.assign(person, { classId: target.id, currentEnrollmentId: enrollmentId });
      addMember(person, target.id);
    } else if (item.op === 'createStudent') {
      const target = classOf(item.classId);
      if (!target?.yearId) continue;
      const id = `drive_${hash(item.key)}${hash(`${stampKey}${index}`)}`;
      const enrollmentId = `${id}__${target.yearId}`;
      const fullName = `${item.firstName} ${item.lastName}`.trim();
      const placed = { classId: target.id, className: target.name };
      writes.push(
        store.write(`${roster.paths.students}/${id}`, { firstName: item.firstName, lastName: item.lastName, fullName, idNumber: '', phone: '', parentPhone: '', ...placed, gradeLevel: target.gradeLevel, academicYear: target.academicYear, trackIds: [], trackId: '', programTypes: [], programType: '', additionalSubjects: [], joinedAt: today, endDate: '', status: 'active', schoolId, currentEnrollmentId: enrollmentId, requirementStatus: {}, createdBy: BY, updatedBy: BY }, { stamps: ['createdAt', 'updatedAt'], expect: null }),
        store.write(`${roster.paths.students}/${id}/history/created`, { type: 'student_created', schoolId, studentId: id, nextClassId: target.id, effectiveDate: today, createdBy: BY }, { stamps: ['createdAt'] }),
        store.write(`${roster.paths.enrollments}/${enrollmentId}`, { studentId: id, schoolId, academicYearId: target.yearId, academicYearLabel: target.academicYear, ...placed, grade: target.gradeLevel, majorIds: [], studyProgramIds: [], enrollmentStatus: 'active', startDate: today, endDate: '', exitReason: '', displayName: fullName, createdBy: BY, updatedBy: BY }, { stamps: ['createdAt', 'updatedAt'] }),
        store.write(`${roster.paths.personalFiles}/${id}`, { studentId: id, schoolId, status: 'active', createdBy: BY, updatedBy: BY }, { stamps: ['createdAt', 'updatedAt'] }),
      );
      const person2 = { id, fullName, firstName: item.firstName, lastName: item.lastName, classId: target.id, status: 'active', currentEnrollmentId: enrollmentId };
      roster.students.push(person2);
      addMember(person2, target.id);
    }
  }
  return writes;
}

async function runAttendance(ctx, grid) {
  const { store, sheets, schoolId, config, now, today, write, tab, fresh } = ctx;
  const part = config.attendance;
  const saved = await store.get(paths.state(schoolId, 'attendance'));
  const state = parse(saved?.json, emptyAttendanceState());
  const classIds = Object.values(part.classes).filter(Boolean);
  // A class that was disconnected starts over if it is ever connected again.
  for (const [id, item] of Object.entries(state.rows)) if (!classIds.includes(item.classId)) { delete state.rows[id]; delete state.cells[id]; }
  let roster = state.roster;
  const usable = roster && !fresh && now - roster.at < ROSTER_FOR && classIds.every(id => id in roster.fileOf);
  if (usable && (await store.query(roster.paths.students, [['updatedAt', 'GREATER_THAN', new Date(state.cursor || 0)]])).some(item => item.updatedBy !== BY)) roster = null;
  if (!usable || !roster) roster = await loadRoster(store, schoolId, { now, today, classIds });
  const startYear = schoolYearStart(today);
  const firstImport = !Object.keys(state.rows).length;
  const changed = {};
  const loaded = new Set();
  const load = async (fileId, all) => {
    const rows = await store.query(`schools/${schoolId}/files/${fileId}/attendanceRecords`, all || !state.cursor ? [] : [['updatedAt', 'GREATER_THAN', new Date(state.cursor)]]);
    for (const item of rows) (changed[item.studentId] ||= {})[item.dateKey] = recordValue(item);
  };
  await Promise.all(Object.values(roster.fileOf).map(fileId => load(fileId, false)));

  const conflicts = [];
  const totals = { toApp: 0, toSheet: 0 };
  let table = grid;
  let plan;
  for (let pass = 0; pass < PASSES; pass += 1) {
    const meta = await sheets.rowMeta(part.sheetId, tab.id);
    // A pupil who joins the sync brings all earlier marks from the app, not only the recent ones.
    const { links } = linkRows({ rows: parseTracker(table, { startYear, classMap: part.classes }).rows, roster, rowMeta: meta.rows, answers: part.answers });
    if (state.cursor) for (const id of links.values()) {
      const fileId = roster.fileOf[roster.students.find(item => item.id === id)?.classId];
      if (!state.rows[id] && fileId && !loaded.has(fileId)) { loaded.add(fileId); await load(fileId, true); }
    }
    plan = planAttendance({ grid: table, rowMeta: meta.rows, startYear, classMap: part.classes, answers: part.answers, state, roster, changed, allowClear: part.allowClear });
    if (!write) break;
    const created = plan.app.filter(item => item.op === 'createStudent');
    if (created.length) {
      await store.commit(await attendanceWrites({ store, schoolId, plan: { app: created }, roster, today, conflicts }));
      continue;
    }
    const requests = structureRequests(tab.id, plan.structure);
    if (requests.length) {
      await sheets.change(part.sheetId, requests);
      table = await sheets.grid(part.sheetId, part.tab);
      continue;
    }
    conflicts.push(...plan.report.conflicts);
    await store.commit(await attendanceWrites({ store, schoolId, plan, roster, today, quiet: firstImport, conflicts }));
    const latest = plan.cells.length ? await sheets.grid(part.sheetId, part.tab) : table;
    const good = plan.cells.filter(item => cellMatches(latest, item));
    for (const item of plan.cells.filter(row => !good.includes(row))) {
      // Someone edited this very cell a moment ago. It is compared again in the next run.
      plan.complete = false; plan.appPending = true;
      if (item.kind === 'cell') { const old = state.cells[item.studentId]?.[item.dateKey]; if (old) plan.next.cells[item.studentId][item.dateKey] = old; else delete plan.next.cells[item.studentId][item.dateKey]; }
      if (item.kind === 'name') plan.next.rows[item.studentId] = state.rows[item.studentId];
    }
    await sheets.write(part.sheetId, part.tab, good);
    if (plan.meta.length) await sheets.change(part.sheetId, metaRequests(tab.id, plan.meta, meta.ids));
    totals.toApp = plan.app.length; totals.toSheet = good.length;
    const next = { ...plan.next, roster, cursor: plan.appPending ? state.cursor || '' : new Date(now - MINUTE).toISOString() };
    await store.commit([store.write(paths.state(schoolId, 'attendance'), { json: JSON.stringify(next) }, { stamps: ['updatedAt'] })]);
    break;
  }
  return { report: { ...plan.report, structure: plan.structure.map(item => item.text || '').filter(Boolean).slice(0, 40), conflicts: write ? conflicts : plan.report.conflicts }, complete: plan.complete, totals, conflicts };
}

async function runGantt(ctx, grid) {
  const { store, sheets, schoolId, config, today, write, tab } = ctx;
  const part = config.gantt;
  const state = parse((await store.get(paths.state(schoolId, 'gantt')))?.json, { items: {} });
  const [events, categories] = await Promise.all([
    store.query(`events_${schoolId}`, [['date', 'GREATER_THAN_OR_EQUAL', addDays(today, -PAST_DAYS)]]), store.query(`categories_${schoolId}`),
  ]);
  const plan = planGantt({ grid, merges: tab.merges, state, events, today, categories: categories.map(item => item.name).filter(Boolean), allowClear: part.allowClear });
  if (!write) return { report: plan.report, complete: true, totals: { toApp: 0, toSheet: 0 }, conflicts: [] };
  const at = Date.now().toString(36);
  const writes = plan.app.map((item, index) => {
    if (item.op === 'eventCreate') {
      const id = `drive_${hash(`${item.key}|${index}`)}_${at}`;
      plan.next.items[id] = item.line;
      return store.write(`events_${schoolId}/${id}`, { ...item.fields, schoolId, createdBy: BY, createdAt: new Date().toISOString() }, { expect: null });
    }
    if (item.op === 'eventArchive') return store.write(`events_${schoolId}/${item.id}`, { status: 'archived', updatedBy: BY }, { merge: true });
    return store.write(`events_${schoolId}/${item.id}`, { ...Object.fromEntries(item.only.map(key => [key, item.fields[key]])), updatedBy: BY }, { merge: true });
  });
  await store.commit(writes);
  const latest = plan.cells.length ? await sheets.grid(part.sheetId, part.tab) : grid;
  const good = plan.cells.filter(item => String((latest[item.row] || [])[item.col] ?? '') === item.expect && JSON.stringify((latest[item.row] || [])[0] ?? '') === JSON.stringify((grid[item.row] || [])[0] ?? ''));
  await sheets.write(part.sheetId, part.tab, good);
  // If a cell moved on meanwhile, nothing new is remembered for it: the next run compares again.
  const settled = good.length === plan.cells.length;
  const items = settled ? plan.next.items : { ...state.items, ...Object.fromEntries(Object.entries(plan.next.items).filter(([id]) => id.startsWith('drive_') && !state.items[id])) };
  await store.commit([store.write(paths.state(schoolId, 'gantt'), { json: JSON.stringify({ items }) }, { stamps: ['updatedAt'] })]);
  return { report: plan.report, complete: plan.complete && settled, totals: { toApp: plan.app.length, toSheet: good.length }, conflicts: plan.report.conflicts };
}

async function runGrades(ctx) {
  const { store, sheets, schoolId, config, write, info, grids } = ctx;
  const part = config.grades;
  const state = parse((await store.get(paths.state(schoolId, 'grades')))?.json, {});
  const found = await dataPaths(store, schoolId);
  const totals = { toApp: 0, toSheet: 0 };
  const report = { toApp: 0, toSheet: 0, conflicts: [], notes: [], hold: 0, classes: [] };
  let complete = true;
  for (const [classId, tabName] of Object.entries(part.tabs)) {
    const tab = info.tabs.find(item => item.title === tabName);
    const className = found.classes.find(item => item.id === classId)?.name || '';
    if (!tab) { report.notes.push(`הלשונית „${tabName}” לא נמצאה.`); continue; }
    const books = (await store.query(`schools/${schoolId}/gradebooks`, [['classId', 'EQUAL', classId]])).filter(item => item.status !== 'archived' && !item.trashedAt);
    if (books.length !== 1) { report.notes.push(`ל${className} ${books.length ? 'יש כמה דפי ציונים פתוחים' : 'אין דף מיפוי ציונים'} באפליקציה.`); continue; }
    const [book] = books;
    const students = (await store.query(found.students, [['classId', 'EQUAL', classId]])).filter(item => !item.status || item.status === 'active');
    const rows = await store.query(`schools/${schoolId}/gradebooks/${book.id}/grades`);
    const grid = grids[tabName];
    const plan = planGrades({ grid, merges: tab.merges, students, subjects: book.subjects || [], grades: Object.fromEntries(rows.map(item => [item.id, item])), state: state[classId] || {}, allowClear: part.allowClear });
    report.toApp += plan.report.toApp; report.toSheet += plan.report.toSheet; report.hold += plan.report.hold; report.conflicts.push(...plan.report.conflicts);
    report.classes.push({ classId, name: className, tab: tabName, matched: plan.report.matched, unmatched: plan.report.unmatched.slice(0, 40) });
    complete &&= plan.complete;
    if (!write) continue;
    await store.commit(plan.app.map(item => {
      const student = students.find(row => row.id === item.studentId);
      return store.write(`schools/${schoolId}/gradebooks/${book.id}/grades/${item.studentId}`, { schoolId, gradebookId: book.id, classId, studentId: item.studentId, displayName: student.fullName || '', scores: item.scores, calculated: calculateGradebook(book.subjects || [], item.scores), updatedBy: BY }, { merge: true, stamps: ['updatedAt'], expect: rows.find(row => row.id === item.studentId)?._updateTime ?? null });
    }));
    const latest = plan.cells.length ? await sheets.grid(part.sheetId, tabName) : grid;
    const good = plan.cells.filter(item => cellMatches(latest, item) && JSON.stringify((latest[item.row] || []).slice(0, 2)) === JSON.stringify((grid[item.row] || []).slice(0, 2)));
    await sheets.write(part.sheetId, tabName, good.map(item => ({ ...item, value: item.text !== '' && Number.isFinite(Number(item.text)) ? Number(item.text) : item.text })));
    if (good.length === plan.cells.length) state[classId] = plan.next; else complete = false;
    totals.toApp += plan.app.length; totals.toSheet += good.length;
  }
  if (write) await store.commit([store.write(paths.state(schoolId, 'grades'), { json: JSON.stringify(state) }, { stamps: ['updatedAt'] })]);
  return { report, complete, totals, conflicts: report.conflicts };
}

const RUN = { attendance: runAttendance, gantt: runGantt, grades: runGrades };

/*
 trigger: 'cron' (every minute), 'app' (someone saved in the app) or 'manual' (the principal pressed a button).
 `only` limits a manual run to one kind. A kind in preview mode is run by hand only and writes nothing but its report.
*/
export async function syncSchool({ store, sheets, schoolId, trigger = 'cron', only = '', now = Date.now() }) {
  const config = normalizeConfig(await store.get(paths.config(schoolId)) || {});
  const kinds = KINDS.filter(kind => (only ? kind === only : true) && config[kind].sheetId && (config[kind].mode === 'on' || (trigger === 'manual' && config[kind].mode === 'preview')));
  if (!kinds.length) return { ran: [] };
  if (trigger === 'cron') { const hour = israelHour(now); if ((hour < 6 || hour >= 22) && Math.floor(now / MINUTE) % 10) return { ran: [] }; }
  const status = await store.get(paths.status(schoolId));
  if (Number(status?.lockUntil || 0) > now) return { ran: [], busy: true };

  const due = [];
  const errors = {};
  const opened = {};
  for (const kind of kinds) {
    const part = config[kind];
    const mine = status?.[kind] || {};
    // A file that cannot be reached is tried again every five minutes, not every minute.
    if (trigger === 'cron' && mine.error && now - Date.parse(mine.errorAt || 0) < 5 * MINUTE) continue;
    try {
      const names = kind === 'grades' ? [...new Set(Object.values(part.tabs).filter(Boolean))] : [part.tab];
      if (!names.length || !names[0]) throw new Error('sheet-tab-missing');
      const grids = Object.fromEntries(await Promise.all(names.map(async name => [name, await sheets.grid(part.sheetId, name)])));
      const mark = await digest(JSON.stringify(grids));
      const appDue = Number(status?.pingAt || 0) > Number(mine.appAt || 0) || now - Number(mine.appAt || 0) > APP_EVERY[kind];
      if (trigger !== 'cron' || mark !== mine.mark || mine.complete === false || mine.error || appDue) due.push({ kind, grids, mark });
    } catch (error) {
      errors[kind] = String(error?.message || 'sync-failed').slice(0, 80);
      due.push({ kind });
    }
  }
  if (!due.length) return { ran: [] };
  try { await store.commit([store.write(paths.status(schoolId), { lockUntil: now + LOCK }, { merge: true, expect: status ? status._updateTime : null })]); }
  catch { return { ran: [], busy: true }; }

  const ran = [];
  const after = { lockUntil: 0 };
  for (const { kind, grids, mark } of due) {
    const part = config[kind];
    const write = part.mode === 'on';
    const at = new Date(now).toISOString();
    const before = status?.[kind] || {};
    if (errors[kind]) { after[kind] = { ...before, error: errors[kind], errorAt: at }; ran.push({ kind, error: errors[kind] }); continue; }
    try {
      const info = opened[part.sheetId] ||= await sheets.info(part.sheetId);
      const tab = kind === 'grades' ? null : info.tabs.find(item => item.title === part.tab);
      if (kind !== 'grades' && !tab) throw new Error('sheet-tab-missing');
      const result = await RUN[kind]({ store, sheets, schoolId, config, now, today: israelToday(now), write, tab, info, grids, fresh: trigger === 'manual' || Number(status?.freshAt || 0) > Number(before.appAt || 0) }, grids[part.tab]);
      const { conflicts = [], totals } = result;
      after[kind] = { mark: write && !totals.toSheet ? mark : '', complete: result.complete, appAt: now, at, error: '', hold: result.report.hold || 0, questions: result.report.questions?.length || 0, ...(write ? {} : { previewAt: at }), ...(before.previewAt && write ? { previewAt: before.previewAt } : {}) };
      const moved = totals.toApp || totals.toSheet || conflicts.length;
      if (!write || moved || trigger === 'manual' || result.report.hold) {
        await store.commit([
          store.write(paths.report(schoolId, kind), { json: JSON.stringify({ ...result.report, at, mode: part.mode, totals }) }),
          ...(write && moved ? [store.write(`${root(schoolId)}/log/${now}_${kind}`, { kind, at, ...totals, conflicts: conflicts.slice(0, 200) })] : []),
        ]);
      }
      ran.push({ kind, ...totals, report: result.report });
    } catch (error) {
      const code = String(error?.message || 'sync-failed').slice(0, 80);
      console.error('drive-sync-failed', kind, code);
      after[kind] = { ...before, complete: false, error: code, errorAt: at };
      ran.push({ kind, error: code });
    }
  }
  const cleared = due.filter(({ kind }) => config[kind].allowClear && !after[kind]?.error).map(({ kind }) => kind);
  await store.commit([
    store.write(paths.status(schoolId), after, { merge: true }),
    // "Yes, it was on purpose" is good for one run.
    ...(cleared.length ? [store.write(paths.config(schoolId), Object.fromEntries(cleared.map(kind => [kind, { ...config[kind], allowClear: false }])), { merge: true })] : []),
  ]);
  return { ran };
}

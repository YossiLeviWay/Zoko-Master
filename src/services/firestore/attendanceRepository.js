import {
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { schoolCollection, schoolDoc, schoolSubcollection } from './paths';
import { driveSyncChanged } from '../../utils/driveSyncPing.js';
import {
  ATTENDANCE_TIMEZONE,
  DEFAULT_ATTENDANCE_LEGEND,
  attendanceRecordId,
  buildScheduledDays,
  studentsMissingFromSheet,
} from '../../utils/attendance';

const CHILD_BATCH_SIZE = 400;
const DATA_MODE = 'nested';

function uniqueStrings(values = []) {
  return [...new Set(values.filter(value => typeof value === 'string' && value))];
}

function childCollection(db, schoolId, fileId, name, mode = DATA_MODE) {
  return schoolSubcollection(db, schoolId, 'files', fileId, name, mode);
}

async function commitInChunks(db, operations) {
  for (let index = 0; index < operations.length; index += CHILD_BATCH_SIZE) {
    const batch = writeBatch(db);
    operations.slice(index, index + CHILD_BATCH_SIZE).forEach(operation => operation(batch));
    await batch.commit();
  }
}

export async function createAttendanceSheets({ db, schoolId, actor, folderId, input, selections }) {
  if (!actor?.uid || !schoolId || !folderId || selections.length === 0) throw new Error('INVALID_ATTENDANCE_SHEET');
  const created = [];

  for (const selection of selections) {
    const { classItem, students } = selection;
    const days = buildScheduledDays({
      startDate: input.startDate,
      endDate: input.endDate,
      studyDays: classItem.studyDays || [],
    });
    const fileRef = doc(schoolCollection(db, schoolId, 'files', DATA_MODE));
    const title = selections.length === 1
      ? input.title.trim()
      : `${input.title.trim()} - ${classItem.name}`;

    await setDoc(fileRef, {
      name: title,
      fileType: 'attendance',
      type: 'application/x-attendance-sheet',
      folderId,
      size: 0,
      schoolId,
      classId: classItem.id,
      className: classItem.name,
      academicYearId: input.academicYearId || classItem.academicYearId,
      academicYear: input.academicYear || classItem.academicYear,
      academicYearRange: input.academicYearRange || classItem.academicYearRange || '',
      dateRange: { start: input.startDate, end: input.endDate },
      timezone: ATTENDANCE_TIMEZONE,
      description: input.description?.trim() || '',
      status: 'active',
      setupStatus: 'creating',
      studentCount: students.length,
      scheduledDayCount: days.length,
      createdBy: actor.uid,
      updatedBy: actor.uid,
      uploadedBy: actor.fullName || '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const operations = [];
    DEFAULT_ATTENDANCE_LEGEND.forEach(item => {
      const itemRef = doc(childCollection(db, schoolId, fileRef.id, 'attendanceLegend'), item.id);
      operations.push(batch => batch.set(itemRef, {
        ...item,
        schoolId,
        fileId: fileRef.id,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    });
    students.forEach((student, order) => {
      const memberRef = doc(childCollection(db, schoolId, fileRef.id, 'attendanceMembers'), student.id);
      operations.push(batch => batch.set(memberRef, {
        schoolId,
        fileId: fileRef.id,
        classId: classItem.id,
        studentId: student.id,
        displayName: student.fullName || `${student.firstName || ''} ${student.lastName || ''}`.trim(),
        joinedAt: student.joinedAt || '',
        endDate: student.endDate || '',
        status: student.status || 'active',
        included: true,
        order,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      }));
    });
    days.forEach(day => {
      const dayRef = doc(childCollection(db, schoolId, fileRef.id, 'attendanceDays'), day.id);
      operations.push(batch => batch.set(dayRef, {
        ...day,
        schoolId,
        fileId: fileRef.id,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }));
    });
    try {
      await commitInChunks(db, operations);
      await updateDoc(fileRef, {
        setupStatus: 'ready',
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      try {
        await updateDoc(fileRef, {
          setupStatus: 'error',
          updatedBy: actor.uid,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Preserve the original setup error; no data is deleted automatically.
      }
      throw error;
    }
    created.push({
      id: fileRef.id,
      name: title,
      fileType: 'attendance',
      type: 'application/x-attendance-sheet',
      folderId,
      schoolId,
      classId: classItem.id,
      className: classItem.name,
      academicYearId: input.academicYearId || classItem.academicYearId,
      academicYear: input.academicYear || classItem.academicYear,
      academicYearRange: input.academicYearRange || classItem.academicYearRange || '',
      dateRange: { start: input.startDate, end: input.endDate },
      timezone: ATTENDANCE_TIMEZONE,
      status: 'active',
      setupStatus: 'ready',
    });
  }
  return created;
}

function subscribeChild({ db, schoolId, fileId, name, mode = DATA_MODE, onData, onError, sort }) {
  return onSnapshot(
    childCollection(db, schoolId, fileId, name, mode),
    snapshot => {
      const items = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      onData(sort ? items.sort(sort) : items);
    },
    onError,
  );
}

export function subscribeAttendanceLegend(options) {
  return subscribeChild({ ...options, name: 'attendanceLegend', sort: (a, b) => (a.order || 0) - (b.order || 0) });
}

export function subscribeAttendanceMembers(options) {
  return subscribeChild({ ...options, name: 'attendanceMembers', sort: (a, b) => (a.order || 0) - (b.order || 0) });
}

export function subscribeAttendanceDays(options) {
  return subscribeChild({ ...options, name: 'attendanceDays', sort: (a, b) => a.dateKey.localeCompare(b.dateKey) });
}

export function subscribeAttendanceRecords(options) {
  return subscribeChild({ ...options, name: 'attendanceRecords' });
}

export async function saveAttendanceCell({ db, schoolId, file, actor, studentId, dateKey, value }) {
  const recordId = attendanceRecordId(studentId, dateKey);
  const recordRef = doc(childCollection(db, schoolId, file.id, 'attendanceRecords', file._dataMode), recordId);
  const historyRef = doc(childCollection(db, schoolId, file.id, 'attendanceHistory', file._dataMode));
  const previousSnapshot = await getDoc(recordRef);
  const previous = previousSnapshot.exists() ? previousSnapshot.data() : null;
  const primaryStatusId = value.primaryStatusId || '';
  const actionIds = uniqueStrings(value.actionIds);
  const note = value.note?.trim().slice(0, 2000) || '';
  const empty = !primaryStatusId && actionIds.length === 0 && !note;
  const batch = writeBatch(db);

  if (empty) {
    if (!previous) return;
    batch.set(recordRef, {
      schoolId,
      fileId: file.id,
      classId: file.classId,
      studentId,
      dateKey,
      primaryStatusId: '',
      actionIds: [],
      note: '',
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(recordRef, {
      schoolId,
      fileId: file.id,
      classId: file.classId,
      studentId,
      dateKey,
      primaryStatusId,
      actionIds,
      note,
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    });
  }
  batch.set(historyRef, {
    schoolId,
    fileId: file.id,
    classId: file.classId,
    recordId,
    studentId,
    dateKey,
    type: empty ? 'cell_cleared' : previous ? 'cell_updated' : 'cell_created',
    previous: previous ? {
      primaryStatusId: previous.primaryStatusId || '',
      actionIds: previous.actionIds || [],
      note: previous.note || '',
    } : null,
    next: empty ? null : { primaryStatusId, actionIds, note },
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  driveSyncChanged(schoolId);
}

export async function markAttendanceDate({ db, schoolId, file, actor, members, dateKey, statusId = 'present' }) {
  const operations = [];
  members.filter(member => member.included !== false).forEach(member => {
    const recordId = attendanceRecordId(member.studentId, dateKey);
    const recordRef = doc(childCollection(db, schoolId, file.id, 'attendanceRecords', file._dataMode), recordId);
    const historyRef = doc(childCollection(db, schoolId, file.id, 'attendanceHistory', file._dataMode));
    operations.push(batch => batch.set(recordRef, {
      schoolId,
      fileId: file.id,
      classId: file.classId,
      studentId: member.studentId,
      dateKey,
      primaryStatusId: statusId,
      actionIds: [],
      note: '',
      updatedBy: actor.uid,
      updatedAt: serverTimestamp(),
    }, { merge: true }));
    operations.push(batch => batch.set(historyRef, {
      schoolId,
      fileId: file.id,
      classId: file.classId,
      recordId,
      studentId: member.studentId,
      dateKey,
      type: 'bulk_status_applied',
      next: { primaryStatusId: statusId, actionIds: [], note: '' },
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
    }));
  });
  await commitInChunks(db, operations);
  driveSyncChanged(schoolId);
}

export async function addAttendanceLegendItem({ db, schoolId, file, actor, input, order }) {
  const itemRef = doc(childCollection(db, schoolId, file.id, 'attendanceLegend', file._dataMode));
  await setDoc(itemRef, {
    schoolId,
    fileId: file.id,
    label: input.label.trim().slice(0, 80),
    shortCode: input.shortCode.trim().slice(0, 4),
    color: input.color,
    type: input.type,
    attendanceEffect: input.attendanceEffect,
    order,
    active: true,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  driveSyncChanged(schoolId, { structure: true });
  return itemRef.id;
}

export async function renameAttendanceLegendItem({ db, schoolId, fileId, itemId, actor, label }) {
  await updateDoc(doc(childCollection(db, schoolId, fileId, 'attendanceLegend'), itemId), { label: label.trim().slice(0, 80), updatedBy: actor.uid, updatedAt: serverTimestamp() });
  driveSyncChanged(schoolId, { structure: true });
}

export async function deleteAttendanceLegendItem({ db, schoolId, fileId, itemId, mode = DATA_MODE }) {
  await deleteDoc(doc(childCollection(db, schoolId, fileId, 'attendanceLegend', mode), itemId));
}

export async function archiveAttendanceSheet({ db, schoolId, fileId, actor, mode = DATA_MODE }) {
  await updateDoc(schoolDoc(db, schoolId, 'files', fileId, mode), {
    status: 'archived',
    updatedBy: actor.uid,
    updatedAt: serverTimestamp(),
  });
}

// Adds one student (who already has a student card) to one attendance sheet.
export async function addAttendanceMember({ db, schoolId, file, actor, student, classId }) {
  if (!actor?.uid || !file?.id || !student?.id) throw new Error('INVALID_ATTENDANCE_MEMBER');
  const memberRef = doc(childCollection(db, schoolId, file.id, 'attendanceMembers', file._dataMode || DATA_MODE), student.id);
  await setDoc(memberRef, {
    schoolId,
    fileId: file.id,
    classId: classId || file.classId || '',
    studentId: student.id,
    displayName: student.fullName || `${student.firstName || ''} ${student.lastName || ''}`.trim(),
    joinedAt: student.joinedAt || '',
    endDate: student.endDate || '',
    status: student.status || 'active',
    included: true,
    order: Date.now(),
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
  });
}

// Full sync, database -> sheet: every active student of the sheet's class who is not yet a row in the
// sheet is added to it. Both lists are read from the server (never from the in-memory cache), so a
// partial cached list can not be mistaken for the real one. Existing rows are never changed.
export async function addMissingClassStudentsToSheet({ db, schoolId, file, actor, classId }) {
  if (!actor?.uid || !file?.id || !classId) return { added: 0, failed: 0 };
  const [memberSnapshot, studentSnapshot, enrollmentSnapshot] = await Promise.all([
    getDocsFromServer(childCollection(db, schoolId, file.id, 'attendanceMembers', file._dataMode || DATA_MODE)),
    getDocsFromServer(query(schoolCollection(db, schoolId, 'students'), where('classId', '==', classId))),
    getDocsFromServer(query(schoolCollection(db, schoolId, 'studentEnrollments'), where('classId', '==', classId))).catch(() => null),
  ]);
  const missing = studentsMissingFromSheet({
    members: memberSnapshot.docs.map(item => ({ id: item.id, studentId: item.id })),
    students: studentSnapshot.docs.map(item => /** @type {any} */ ({ id: item.id, ...item.data() })),
    enrollments: enrollmentSnapshot ? enrollmentSnapshot.docs.map(item => item.data()) : [],
  });
  const results = await Promise.allSettled(missing.map(student => addAttendanceMember({ db, schoolId, file, actor, student, classId })));
  const failed = results.filter(result => result.status === 'rejected').length;
  return { added: results.length - failed, failed };
}

// A new student joins every active attendance sheet of their class. Best effort: the student card
// is already saved, so a permission problem here must never undo or block it.
export async function addStudentToClassSheets({ db, schoolId, actor, studentId, student, classItem }) {
  if (!studentId || !classItem?.id) return 0;
  const snapshot = await getDocs(query(
    schoolCollection(db, schoolId, 'files', DATA_MODE),
    where('fileType', '==', 'attendance'),
    where('classId', '==', classItem.id),
  ));
  let added = 0;
  for (const item of snapshot.docs) {
    const file = { id: item.id, ...item.data() };
    if (file.status === 'archived') continue;
    try {
      await addAttendanceMember({ db, schoolId, file, actor, student: { ...student, id: studentId }, classId: classItem.id });
      added += 1;
    } catch { /* leave the sheet as is; the student card exists */ }
  }
  return added;
}

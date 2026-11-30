// One student's attendance across the sheets of their class, for the student card.
// Reads with the signed-in user's own permissions; a sheet the user may not open is skipped.

export function summarizeStudentAttendance(records = [], legend = [], today = new Date().toISOString().slice(0, 10)) {
  const byId = new Map(legend.map(item => [item.id, item]));
  const since = new Date(new Date(`${today}T00:00:00Z`).getTime() - 30 * 86400000).toISOString().slice(0, 10);
  const marked = records.filter(record => record.primaryStatusId && record.dateKey <= today);
  const count = rows => {
    const groups = new Map();
    for (const record of rows) {
      const item = byId.get(record.primaryStatusId);
      const label = item?.label || 'סטטוס שהוסר מהמקרא';
      const entry = groups.get(label) || { label, color: item?.color || '', present: item?.attendanceEffect === 'present', count: 0 };
      entry.count += 1;
      groups.set(label, entry);
    }
    const statuses = [...groups.values()].sort((a, b) => b.count - a.count);
    const present = statuses.filter(item => item.present).reduce((sum, item) => sum + item.count, 0);
    return { total: rows.length, present, percent: rows.length ? Math.round((present / rows.length) * 100) : null, statuses };
  };
  const notes = marked.filter(record => record.note).sort((a, b) => b.dateKey.localeCompare(a.dateKey)).slice(0, 5).map(record => ({ dateKey: record.dateKey, note: record.note }));
  return { year: count(marked), recent: count(marked.filter(record => record.dateKey >= since)), notes, lastDate: marked.map(record => record.dateKey).sort().pop() || '' };
}

export async function loadStudentAttendance({ schoolId, studentId, classId }) {
  if (!schoolId || !studentId || !classId) return { sheets: 0, summary: summarizeStudentAttendance() };
  const [{ collection, getDocs, query, where }, { db }, { schoolCollection }] = await Promise.all([
    import('firebase/firestore'), import('../firebase.js'), import('./firestore/paths.js'),
  ]);
  const files = await getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance'), where('classId', '==', classId)));
  const sheets = files.docs.map(item => ({ id: item.id, ...item.data() })).filter(file => file.status !== 'archived' && !file.trashedAt);
  const records = [];
  const legend = [];
  let read = 0;
  for (const file of sheets) {
    try {
      const [legendSnap, recordSnap] = await Promise.all([
        getDocs(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceLegend')),
        getDocs(query(collection(db, 'schools', schoolId, 'files', file.id, 'attendanceRecords'), where('studentId', '==', studentId))),
      ]);
      legend.push(...legendSnap.docs.map(item => ({ id: item.id, ...item.data() })));
      records.push(...recordSnap.docs.map(item => item.data()));
      read += 1;
    } catch { /* a sheet this user may not read */ }
  }
  return { sheets: read, summary: summarizeStudentAttendance(records, legend) };
}

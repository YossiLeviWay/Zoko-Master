// "פתוח אצלי": up to five things that wait on this staff member, each with one button.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { CircleAlert, CircleCheck, ClipboardCheck, ListTodo, Sparkles } from 'lucide-react';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useTaskAssistantContext } from '../../hooks/useTaskAssistantContext';
import { schoolCollection } from '../../services/firestore/paths.js';
import { saveAttendanceCell } from '../../services/firestore/attendanceRepository.js';
import { loadZokiActivity } from '../../services/firestore/zokiActivityRepository.js';
import { CONTACT_OPTIONS, buildOpenItems, contactNote, israelClock, isQuiet, levelFor } from '../../utils/openItems.js';
import { DEFAULT_ATTENDANCE_LEGEND } from '../../utils/attendance.js';
import './OpenItems.css';

const RECENT_DAYS = 7;
const ICONS = { attendance_missing: ClipboardCheck, absent: CircleAlert, absent_group: CircleAlert, escalated: CircleAlert, task: ListTodo };

async function loadSheet(schoolId, file, from) {
  const base = ['schools', schoolId, 'files', file.id];
  const [members, legend, records] = await Promise.all([
    getDocs(collection(db, ...base, 'attendanceMembers')),
    getDocs(collection(db, ...base, 'attendanceLegend')),
    getDocs(query(collection(db, ...base, 'attendanceRecords'), where('dateKey', '>=', from))),
  ]);
  const legendRows = legend.docs.map(item => ({ id: item.id, ...item.data() }));
  return {
    fileId: file.id, classId: file.classId, className: file.className || file.name || '',
    members: members.docs.map(item => item.data()).filter(item => item.included !== false).map(item => ({ studentId: item.studentId, displayName: item.displayName || '' })),
    legend: legendRows.length ? legendRows : [...DEFAULT_ATTENDANCE_LEGEND],
    records: records.docs.map(item => item.data()),
  };
}

// The running total of absences this year, for the pupils who appear in the panel only.
async function addTotals(schoolId, sheet, studentIds) {
  const absent = new Set([...sheet.legend.filter(item => item.attendanceEffect === 'absent').map(item => item.id), 'absent']);
  sheet.totals = {};
  await Promise.all(studentIds.map(async studentId => {
    const snap = await getDocs(query(collection(db, 'schools', schoolId, 'files', sheet.fileId, 'attendanceRecords'), where('studentId', '==', studentId)));
    sheet.totals[studentId] = snap.docs.filter(item => absent.has(item.data().primaryStatusId)).length;
  }));
}

export default function OpenItemsPanel({ tasks = [] }) {
  const { currentUser, userData, selectedSchool, isPrincipal } = useAuth();
  const schoolId = selectedSchool || userData?.schoolId;
  const navigate = useNavigate();
  const { schoolContext } = useTaskAssistantContext();
  const sourceClasses = schoolContext?.sources?.classes;
  const classes = useMemo(() => sourceClasses || [], [sourceClasses]);
  const [state, setState] = useState({ loading: true, level: 1, items: [], more: 0, escalated: [] });
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const principal = isPrincipal();
  const uid = currentUser?.uid;

  const load = useCallback(async () => {
    if (!schoolId || !uid) return;
    try {
      const settings = await loadZokiActivity({ db, schoolId }).catch(() => null);
      const level = settings ? levelFor(settings, uid) : 1;
      if (level === 0) { setState({ loading: false, level, items: [], more: 0, escalated: [] }); return; }
      const clock = israelClock();
      const from = new Date(Date.parse(`${clock.today}T12:00:00Z`) - RECENT_DAYS * 86400000).toISOString().slice(0, 10);
      const mine = classes.filter(item => item.teacherId === uid || (item.homeroomTeacherIds || []).includes(uid));
      const wanted = principal && level === 3 ? classes : mine;
      const files = wanted.length ? (await getDocs(query(schoolCollection(db, schoolId, 'files', 'nested'), where('fileType', '==', 'attendance'))))
        .docs.map(item => ({ id: item.id, ...item.data() })).filter(file => file.status !== 'archived' && !file.trashedAt && wanted.some(item => item.id === file.classId)) : [];
      const sheets = (await Promise.all(files.map(file => loadSheet(schoolId, { ...file, className: wanted.find(item => item.id === file.classId)?.name }, from).catch(() => null)))).filter(Boolean);
      const mineSheets = sheets.filter(sheet => mine.some(item => item.id === sheet.classId));
      const panel = buildOpenItems({ clock, tasks, sheets: mineSheets });
      const escalated = principal && level === 3 ? buildOpenItems({ clock, sheets, escalation: true, escalateDays: settings?.escalateDays || 2, limit: 3 }).items : [];
      for (const sheet of sheets) {
        const ids = [...panel.items, ...escalated].filter(item => item.fileId === sheet.fileId && item.studentId).map(item => item.studentId);
        if (ids.length) await addTotals(schoolId, sheet, [...new Set(ids)]).catch(() => undefined);
      }
      const rebuilt = buildOpenItems({ clock, tasks, sheets: mineSheets });
      const rebuiltEscalated = escalated.length ? buildOpenItems({ clock, sheets, escalation: true, escalateDays: settings?.escalateDays || 2, limit: 3 }).items : [];
      setState({ loading: false, level, quiet: settings ? isQuiet(settings, clock) : false, items: rebuilt.items, more: rebuilt.more, escalated: rebuiltEscalated });
    } catch {
      setState(previous => ({ ...previous, loading: false }));
    }
  }, [schoolId, uid, principal, classes, tasks]);

  useEffect(() => { load(); }, [load]);

  async function recordContact(item, optionId) {
    setBusy(item.id); setMessage('');
    try {
      const record = item.record || {};
      await saveAttendanceCell({ db, schoolId, file: { id: item.fileId, classId: item.classId, _dataMode: 'nested' }, actor: { uid },
        studentId: item.studentId, dateKey: item.dateKey,
        value: { primaryStatusId: record.primaryStatusId, actionIds: record.actionIds || [], note: contactNote(optionId, userData?.fullName || '', israelClock().today) } });
      setMessage('נרשם. הפריט נסגר.');
      await load();
    } catch {
      setMessage('לא הצלחתי לשמור. ייתכן שאין הרשאה לעדכן את הנוכחות של הכיתה.');
    } finally { setBusy(''); }
  }

  function open(item) {
    if (item.action === 'task') navigate('/tasks');
    else navigate(`/files?kind=attendance&openAttendanceClass=${encodeURIComponent(item.classId || '')}`);
  }

  if (state.loading || state.level === 0) return null;
  const all = [...state.escalated, ...state.items];
  return (
    <section className="open-items" aria-label="פתוח אצלי">
      <header className="open-items__head">
        <h2><Sparkles size={16} aria-hidden="true" /> פתוח אצלי</h2>
        {all.length > 0 && <span className="open-items__count">{state.items.length + state.more + state.escalated.length}</span>}
      </header>
      {!all.length && <p className="open-items__empty"><CircleCheck size={16} aria-hidden="true" /> אין כרגע דברים פתוחים. יום טוב!</p>}
      <ul className="open-items__list">
        {all.map(item => {
          const Icon = ICONS[item.kind] || CircleAlert;
          return (
            <li key={item.id} className={`open-item open-item--${item.kind}`}>
              <span className="open-item__dot" aria-hidden="true"><Icon size={16} /></span>
              <div className="open-item__text">
                <strong>{item.kind === 'escalated' ? `הועבר אליך: ${item.title}` : item.title}</strong>
                {item.detail && <span>{item.detail}</span>}
                {item.action === 'contact' && state.level >= 2 && !state.quiet && <span className="open-item__ask">יצרת קשר?</span>}
              </div>
              <div className="open-item__actions">
                {item.action === 'contact'
                  ? CONTACT_OPTIONS.map(option => <button key={option.id} type="button" className="btn btn-sm btn-secondary" disabled={busy === item.id} onClick={() => recordContact(item, option.id)}>{option.label}</button>)
                  : <button type="button" className="btn btn-sm btn-primary" onClick={() => open(item)}>{item.action === 'fill' ? 'לדף הנוכחות' : 'למשימה'}</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {state.more > 0 && <button type="button" className="open-items__more" onClick={() => navigate('/tasks')}>ועוד {state.more}</button>}
      {message && <p className="open-items__message" role="status">{message}</p>}
    </section>
  );
}

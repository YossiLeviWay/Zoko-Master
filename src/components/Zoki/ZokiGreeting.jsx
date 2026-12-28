// Zoki starts the conversation: on sign-in he asks one short thing at a time, by the person's role.
// Shown as a small bubble beside his button, or above the text box when his window is open. It never blocks the page.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { db } from '../../firebase.js';
import { useAuth } from '../../contexts/AuthContext.jsx';
import zokiAvatar from '../../assets/zoki-avatar-minimal.svg';
import { isZokiClaudeConfigured } from '../../services/zokiClaudeService.js';
import { answerQuestion, loadMyQuestions } from '../../services/driveSyncService.js';
import { answerRoleCheck, loadRoles, saveRole, saveTopic, tellAssigned } from '../../services/zokiRolesService.js';
import { convertPersonalTask, listVisibleTasks, updateTaskAssignee, updateTaskStatus } from '../../services/firestore/taskRepository.js';
import { loadZokiActivity } from '../../services/firestore/zokiActivityRepository.js';
import { israelClock, isQuiet, levelFor } from '../../utils/openItems.js';
import { TASK_CREATED, greetingQueue, hello, topicOf } from '../../utils/zokiGreeting.js';
import { subscribePrivateSession } from '../../utils/browserPrivacy.js';

// One conversation for the bubble and the window. In memory only, so what was put off is asked again next time.
const EMPTY = Object.freeze({ handled: new Set(), created: [], closed: false, answered: 0 });
let session = EMPTY;
const listeners = new Set();
const setSession = patch => { session = { ...session, ...patch }; listeners.forEach(listener => listener()); };
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
subscribePrivateSession(() => { session = EMPTY; listeners.forEach(listener => listener()); });

function StaffPicker({ staff, value, onChange, label }) {
  return <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
    <option value="">בחירה מהצוות…</option>
    {staff.map(person => <option key={person.id} value={person.id}>{person.name}{person.jobTitle ? ` (${person.jobTitle})` : ''}</option>)}
  </select>;
}

export default function ZokiGreeting({ inline = false, onCount = () => undefined }) {
  const { currentUser, userData, selectedSchool } = useAuth();
  const uid = currentUser?.uid;
  const schoolId = selectedSchool || userData?.schoolId;
  const state = useSyncExternalStore(subscribe, () => session);
  const [loaded, setLoaded] = useState(null);
  const [pick, setPick] = useState('');
  const [remember, setRemember] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const teamIds = userData?.teamIdsBySchool?.[schoolId] || userData?.teamIds;

  const load = useCallback(async () => {
    const settings = await loadZokiActivity({ db, schoolId }).catch(() => null);
    if (settings && levelFor(settings, uid) === 0) return null;
    const worker = isZokiClaudeConfigured();
    const [data, routines, tasks] = await Promise.all([
      worker ? loadRoles(schoolId).catch(() => ({})) : {},
      worker ? loadMyQuestions(schoolId).then(result => result.open).catch(() => []) : [],
      listVisibleTasks({ db, schoolId, uid, teamIds: teamIds || [] }).catch(() => []),
    ]);
    return { data, routines, tasks, quiet: settings ? isQuiet(settings, israelClock()) : false };
  }, [schoolId, uid, teamIds]);

  useEffect(() => {
    if (!uid || !schoolId) return undefined;
    let active = true;
    const refresh = () => load().then(result => { if (active) setLoaded(result); }).catch(() => undefined);
    // The page itself comes first.
    const timer = setTimeout(refresh, inline ? 0 : 1500);
    const created = event => {
      if (event.detail?.schoolId !== schoolId) return;
      if (!session.created.includes(event.detail.id)) setSession({ created: [...session.created, event.detail.id], closed: false });
      refresh();
    };
    window.addEventListener(TASK_CREATED, created);
    return () => { active = false; clearTimeout(timer); window.removeEventListener(TASK_CREATED, created); };
  }, [uid, schoolId, load, inline]);

  // Once his window has been opened, the bubble does not come back for the same questions.
  useEffect(() => { if (inline) setSession({ closed: true }); }, [inline]);

  const clock = israelClock();
  const { queue, total } = useMemo(() => (loaded
    ? greetingQueue({ ...loaded, uid, today: clock.today, handled: state.handled, created: state.created }) : { queue: [], total: 0 }),
  [loaded, uid, clock.today, state.handled, state.created]);
  const item = queue[0];
  useEffect(() => { onCount(total); }, [total, onCount]);

  // Outside working hours the staff see only the dot on Zoki's button; the principal set those hours and is still asked.
  const hidden = !inline && (state.closed || (loaded?.quiet && !loaded.data.manager && !item?.isNew));
  if (!loaded || hidden || (!item && !remember && !note)) return null;

  const next = (key, answered = true) => { setPick(''); setSession({ handled: new Set([...session.handled, key]), answered: session.answered + (answered ? 1 : 0) }); };
  async function act(run, done = '') {
    setBusy(true); setNote('');
    try { await run(); next(item.key); setNote(done); }
    catch { setNote('לא הצלחתי לשמור. נסו שוב.'); }
    finally { setBusy(false); }
  }
  const patchData = result => setLoaded(previous => ({ ...previous, data: { ...previous.data, map: result.map, missing: result.missing } }));
  const staffName = id => loaded.data.staff?.find(person => person.id === id)?.name || '';

  const setRole = (userId, none = false) => act(async () => patchData(await saveRole(schoolId, item.roleId, { userIds: userId ? [userId] : [], none })), userId ? `רשמתי. ${item.label}: ${staffName(userId)}.` : 'רשמתי, לא אשאל שוב.');
  const assign = userId => act(async () => {
    const { task } = item;
    if (task._source === 'personal') await convertPersonalTask({ db, schoolId, user: { uid, fullName: userData?.fullName }, task, assignment: { scope: 'assigned', assigneeIds: [userId] } });
    else await updateTaskAssignee({ db, schoolId, task, staffId: userId, assigned: true, actorId: uid });
    await tellAssigned(schoolId, { taskId: task.id, title: task.title, userId }).catch(() => undefined);
    // Known already by role or topic: nothing new to learn.
    if (!item.people.some(person => person.uid === userId)) setRemember({ userId, phrase: topicOf(task.title) });
  }, `המשימה עברה אל ${staffName(userId)}.`);
  async function learn() {
    setBusy(true);
    try { patchData(await saveTopic(schoolId, remember.phrase, remember.userId)); setNote(`אזכור: „${remember.phrase}” שייך אל ${staffName(remember.userId)}.`); setRemember(null); }
    catch { setNote('לא הצלחתי לשמור. נסו שוב.'); }
    finally { setBusy(false); }
  }

  const button = (label, onClick, primary = false, disabled = false) => <button type="button" className={`btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`} disabled={busy || disabled} onClick={onClick}>{label}</button>;
  const later = () => { setNote(''); next(item.key, false); };
  const close = () => { setNote(''); setSession({ closed: true }); };
  let body = null;
  if (remember) body = <>
    <p>לזכור לפעם הבאה שהנושא הזה שייך אל {staffName(remember.userId)}?</p>
    <input aria-label="הנושא לזכור" maxLength={60} value={remember.phrase} onChange={event => setRemember({ ...remember, phrase: event.target.value })} />
    <small>בלי שמות של תלמידים.</small>
    <div>{button('כן, לזכור', learn, true, remember.phrase.trim().length < 2)}{button('לא', () => { setRemember(null); setNote(''); })}</div>
  </>;
  else if (!item) body = null;
  else if (item.kind === 'task') body = <>
    <p>„{item.task.title}” ({item.when}). בוצע?</p>
    <div>{button('בוצע', () => act(() => updateTaskStatus({ db, schoolId, uid, task: item.task, status: 'done' }), 'סימנתי שבוצע.'), true)}{button('עוד לא', later)}</div>
  </>;
  else if (item.kind === 'routine') body = <>
    <p>{item.title}</p>
    <div>{[['yes', 'כן'], ['partial', 'חלקית'], ['no', 'לא']].map(([status, label]) => <span key={status}>{button(label, () => act(() => answerQuestion(schoolId, item.id, status), 'רשמתי.'), status === 'yes')}</span>)}</div>
  </>;
  else if (item.kind === 'check') body = <>
    <p>{item.cadence === 'weekly' ? 'השבוע' : 'החודש'}, כחלק מהתפקיד שלך ({item.label}): {item.title}. בוצע?</p>
    <div>{button('בוצע', () => act(() => answerRoleCheck(schoolId, item.id, 'yes'), 'רשמתי.'), true)}{button('עוד לא', () => act(() => answerRoleCheck(schoolId, item.id, 'no')))}</div>
  </>;
  else if (item.kind === 'role') body = <>
    <p>{item.suggested ? <>{staffName(item.suggested)} בתפקיד <b>{item.label}</b>, נכון?</> : <>מי אצלנו בתפקיד <b>{item.label}</b>?</>}</p>
    {item.suggested && pick !== 'other' && <div>{button('נכון', () => setRole(item.suggested), true)}{button('מישהו אחר', () => setPick('other'))}{button('אחר כך', later)}</div>}
    {(!item.suggested || pick === 'other') && <><StaffPicker label={`מי בתפקיד ${item.label}`} staff={loaded.data.staff || []} value="" onChange={value => value && setRole(value)} />
      <div>{button('אין אצלנו', () => setRole('', true))}{button('אחר כך', later)}</div></>}
  </>;
  else if (item.kind === 'more') body = <>
    <p>נשארו עוד {item.count} תפקידים בלי שם. להמשיך?</p>
    <div>{button('להמשיך', () => { setNote(''); next(item.key); }, true)}{button('מספיק להיום', close)}</div>
  </>;
  else body = <>
    <p>{item.isNew ? 'המשימה החדשה' : 'למשימה אין אחראי:'} „{item.task.title}”{item.people.length ? <>. נראה ששייכת אל <b>{item.people.map(person => person.name).join(' או ')}</b> ({item.reason}). לחבר?</> : <>. למי היא קשורה?{item.roleId && ` עוד לא רשום מי בתפקיד ${item.reason}.`}</>}</p>
    {item.people.length > 0 && pick !== 'other' && <div>{item.people.slice(0, 3).map(person => <span key={person.uid}>{button(item.people.length > 1 ? person.name : 'כן, לחבר', () => assign(person.uid), true)}</span>)}{button('מישהו אחר', () => setPick('other'))}{button(item.isNew ? 'היא שלי' : 'אחר כך', later)}</div>}
    {(!item.people.length || pick === 'other') && <><StaffPicker label="למי המשימה קשורה" staff={(loaded.data.staff || []).filter(person => person.id !== uid)} value="" onChange={value => value && assign(value)} />
      <div>{button(item.isNew ? 'היא שלי' : 'אחר כך', later)}</div></>}
  </>;

  return <aside className={`zoki-greeting${inline ? ' zoki-greeting--inline' : ''}`} aria-label="זוקי שואל">
    <header><img src={zokiAvatar} alt="" /><strong>{state.answered ? 'זוקי' : hello(userData?.fullName, clock.minutes)}</strong>
      {total > 1 && <span>עוד {total - 1}</span>}
      {!inline && <button type="button" onClick={close} aria-label="לא עכשיו" title="לא עכשיו"><X size={18} /></button>}</header>
    <div className="zoki-greeting__body" role="status">{note && <p className="zoki-greeting__note">{note}</p>}{body || <p>זה הכול כרגע, תודה.</p>}</div>
  </aside>;
}

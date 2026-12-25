// The principal's one screen for how active Zoki is: a level for the school, exceptions for people,
// quiet hours, and after how many days an untreated absence reaches the principal.
import { useEffect, useState } from 'react';
import { db } from '../../firebase';
import { useAuth } from '../../contexts/AuthContext';
import { useTaskAssistantContext } from '../../hooks/useTaskAssistantContext';
import { loadZokiActivity, saveZokiActivity } from '../../services/firestore/zokiActivityRepository.js';
import { ACTIVITY_LEVELS, DEFAULT_ACTIVITY } from '../../utils/openItems.js';

export default function ZokiActivitySettings({ schoolId }) {
  const actorId = useAuth().currentUser?.uid;
  const { schoolContext } = useTaskAssistantContext();
  const staff = (schoolContext?.sources?.staff || []).map(person => ({ id: person.id || person.uid, name: person.fullName || person.name || '' })).filter(person => person.id && person.name);
  const [settings, setSettings] = useState({ ...DEFAULT_ACTIVITY });
  const [pick, setPick] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (schoolId) loadZokiActivity({ db, schoolId }).then(setSettings).catch(() => undefined); }, [schoolId]);
  const set = patch => setSettings(previous => ({ ...previous, ...patch }));
  const setPerson = (uid, value) => set({ userLevels: Object.fromEntries(Object.entries({ ...settings.userLevels, [uid]: value }).filter(([, item]) => item !== null)) });
  async function save() {
    setBusy(true); setStatus('');
    try { setSettings(await saveZokiActivity({ db, schoolId, actorId, settings })); setStatus('נשמר.'); }
    catch { setStatus('לא הצלחתי לשמור. רק מנהל יכול לשנות את ההגדרה.'); }
    finally { setBusy(false); }
  }
  const levelSelect = (value, onChange, label) => (
    <select aria-label={label} value={value} onChange={event => onChange(Number(event.target.value))}>
      {ACTIVITY_LEVELS.map(item => <option key={item.value} value={item.value}>{item.value} · {item.label}</option>)}
    </select>
  );
  return (
    <section className="zoki-activity-settings">
      <label>רמה לכל בית הספר {levelSelect(settings.schoolLevel, value => set({ schoolLevel: value }), 'רמה לבית הספר')}</label>
      <p className="zoki-activity-hint">{ACTIVITY_LEVELS.find(item => item.value === settings.schoolLevel)?.hint}</p>
      <div>
        <span>חריגים לאנשי צוות</span>
        <ul>
          {Object.entries(settings.userLevels).map(([uid, value]) => (
            <li key={uid}>{staff.find(person => person.id === uid)?.name || 'איש צוות'} {levelSelect(value, next => setPerson(uid, next), 'רמה לאיש הצוות')}
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPerson(uid, null)}>הסרה</button></li>
          ))}
        </ul>
        <select aria-label="הוספת חריג" value={pick} onChange={event => { if (event.target.value) setPerson(event.target.value, settings.schoolLevel); setPick(''); }}>
          <option value="">הוספת איש צוות…</option>
          {staff.filter(person => settings.userLevels[person.id] === undefined).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </div>
      <div className="zoki-times" role="group" aria-label="שעות שקט"><label>שעות שקט, מ־<input type="time" value={settings.quietFrom} onChange={event => set({ quietFrom: event.target.value })} /></label><label>עד<input type="time" value={settings.quietTo} onChange={event => set({ quietTo: event.target.value })} /></label></div>
      <label>אחרי כמה ימים היעדרות בלי קשר עוברת למנהל (ברמה 3)<input type="number" min="1" max="14" value={settings.escalateDays} onChange={event => set({ escalateDays: event.target.value })} /></label>
      <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>שמירה</button>
      {status && <p role="status">{status}</p>}
    </section>
  );
}

// The principal's view of what Zoki knows: who fills each role and which topics belong to whom. Everything can be corrected here.
import { useEffect, useState } from 'react';
import { ROLE_ORDER, roleById } from '../../../worker/src/roleMap.js';
import { loadRoles, saveRole, saveTopic } from '../../services/zokiRolesService.js';

export default function ZokiRoleMap({ schoolId }) {
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    loadRoles(schoolId).then(result => { if (active) setData(result); }).catch(() => { if (active) setStatus('מפת התפקידים עוד לא זמינה.'); });
    return () => { active = false; };
  }, [schoolId]);
  async function change(run) {
    setBusy(true); setStatus('');
    try { setData(await run()); setStatus('נשמר.'); }
    catch { setStatus('לא הצלחתי לשמור. נסו שוב.'); }
    finally { setBusy(false); }
  }
  if (!data?.map) return status ? <p role="status">{status}</p> : null;
  const people = id => data.map.roles[id]?.people || [];
  const filled = ROLE_ORDER.filter(id => people(id).length).length;
  return <details className="zoki-role-map">
    <summary><strong>מי אחראי על מה</strong> · {filled} תפקידים רשומים</summary>
    <ul>
      {ROLE_ORDER.map(id => <li key={id}>
        <span>{roleById(id).label}</span>
        {people(id).map(person => <span key={person.uid} className="zoki-role-map__person">{person.name}<button type="button" disabled={busy} aria-label={`הסרת ${person.name} מתפקיד ${roleById(id).label}`} onClick={() => change(() => saveRole(schoolId, id, { userIds: people(id).filter(item => item.uid !== person.uid).map(item => item.uid) }))}>×</button></span>)}
        <select aria-label={`הוספה לתפקיד ${roleById(id).label}`} disabled={busy} value={data.map.roles[id]?.none ? 'none' : ''} onChange={event => { const { value } = event.target; if (value !== 'none' || !people(id).length) change(() => saveRole(schoolId, id, value === 'none' ? { none: true } : { userIds: [...people(id).map(item => item.uid), value].filter(Boolean) })); }}>
          <option value="">{people(id).length ? 'הוספה…' : 'לא רשום'}</option>
          {!people(id).length && <option value="none">אין אצלנו</option>}
          {data.staff.filter(person => !people(id).some(item => item.uid === person.id)).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </li>)}
    </ul>
    {data.map.topics.length > 0 && <><strong>נושאים שזוקי למד</strong><ul>{data.map.topics.map(topic => <li key={topic.phrase}><span>{topic.phrase}</span><span className="zoki-role-map__person">{topic.name}<button type="button" disabled={busy} aria-label={`מחיקת הנושא ${topic.phrase}`} onClick={() => change(() => saveTopic(schoolId, topic.phrase))}>×</button></span></li>)}</ul></>}
    {status && <p role="status">{status}</p>}
  </details>;
}

// The principal's recurring questions. Staff answer with one tap; whoever sends them sees who answered.
import { useCallback, useEffect, useState } from 'react';
import { MessageCircleQuestion, Plus } from 'lucide-react';
import { isZokiClaudeConfigured } from '../../services/zokiClaudeService.js';
import { answerQuestion, loadMyQuestions, loadQuestionBoard, remindQuestion, saveQuestion, stopQuestion } from '../../services/driveSyncService.js';
import { ANSWER_OPTIONS, boardSummary, whenAsked } from '../../utils/staffQuestions.js';
import { WEEKDAY_NAMES } from '../../utils/zokiActions.js';
import './OpenItems.css';

const EMPTY = { title: '', every: 'day', weekday: 0, contact: false };

export default function StaffQuestions({ schoolId }) {
  const [mine, setMine] = useState({ open: [], canSend: false });
  const [board, setBoard] = useState([]);
  const [form, setForm] = useState(null);
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const next = await loadMyQuestions(schoolId);
    const rows = next.canSend ? (await loadQuestionBoard(schoolId)).board : [];
    return { next, rows };
  }, [schoolId]);
  const show = ({ next, rows }) => { setMine(next); setBoard(rows); };
  useEffect(() => {
    if (!schoolId || !isZokiClaudeConfigured()) return undefined;
    let active = true;
    load().then(result => { if (active) show(result); }).catch(() => undefined);
    return () => { active = false; };
  }, [schoolId, load]);

  async function act(run, done) {
    setBusy(true); setMessage('');
    try { const result = await run(); setMessage(typeof done === 'function' ? done(result) : done); show(await load()); return true; }
    catch { setMessage('לא הצלחתי לשמור. נסו שוב.'); return false; }
    finally { setBusy(false); }
  }
  const answer = (item, status) => act(() => answerQuestion(schoolId, item.id, status, notes[item.id] || ''),
    result => (result.recorded ? `נרשם, וגם בדף הנוכחות (${result.recorded}).` : 'נרשם.'));
  async function send(event) {
    event.preventDefault();
    if (await act(() => saveQuestion(schoolId, form), result => (result.repeated ? 'השאלה הזו כבר נשלחת.' : 'נשלח.'))) setForm(null);
  }

  if (!mine.open.length && !mine.canSend) return message ? <p className="open-items__message" role="status">{message}</p> : null;
  return (
    <section className="open-items" aria-label="שאלות לצוות">
      <header className="open-items__head">
        <h2><MessageCircleQuestion size={16} aria-hidden="true" /> {mine.canSend ? 'שאלות לצוות' : 'שאלה מהמנהל'}</h2>
        {mine.canSend && !form && <button type="button" className="btn btn-sm btn-secondary" onClick={() => setForm(EMPTY)}><Plus size={14} aria-hidden="true" /> חדשה</button>}
      </header>
      {form && <form className="staff-question-form" onSubmit={send}>
        <input aria-label="השאלה" placeholder="התקשרת לתלמידים שחסרו אתמול?" maxLength={180} required minLength={2} value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} />
        <select aria-label="מתי" value={form.every === 'week' ? String(form.weekday) : 'day'} onChange={event => setForm(event.target.value === 'day' ? { ...form, every: 'day', weekday: 0 } : { ...form, every: 'week', weekday: Number(event.target.value) })}>
          <option value="day">בכל יום</option>
          {WEEKDAY_NAMES.map((name, index) => <option key={name} value={index}>בכל יום {name}</option>)}
        </select>
        <label><input type="checkbox" checked={form.contact} onChange={event => setForm({ ...form, contact: event.target.checked })} /> „כן” נרשם בנוכחות</label>
        <button className="btn btn-sm btn-primary" disabled={busy}>שליחה למחנכים</button>
        <button type="button" className="btn btn-sm btn-secondary" onClick={() => setForm(null)}>ביטול</button>
      </form>}
      {!form && !mine.open.length && !board.length && <p className="open-items__message">אין כרגע שאלה פעילה.</p>}
      <ul className="open-items__list">
        {mine.open.map(item => (
          <li key={item.id} className="open-item">
            <div className="open-item__text"><strong>{item.title}</strong>
              <input className="staff-question-note" aria-label="הערה, לא חובה" placeholder="הערה (לא חובה)" maxLength={300} value={notes[item.id] || ''} onChange={event => setNotes({ ...notes, [item.id]: event.target.value })} /></div>
            <div className="open-item__actions">{ANSWER_OPTIONS.map(option => <button key={option.id} type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => answer(item, option.id)}>{option.label}</button>)}</div>
          </li>
        ))}
        {board.map(item => (
          <li key={`board_${item.id}`} className="open-item">
            <details className="open-item__text">
              <summary><strong>{item.title}</strong> <span>{whenAsked(item)} · {boardSummary(item)}</span></summary>
              <ul>{item.people.map(person => <li key={person.uid}>{person.name}: {ANSWER_OPTIONS.find(option => option.id === person.status)?.label || 'טרם ענה/תה'}{person.note ? ` · ${person.note}` : ''}</li>)}</ul>
            </details>
            <div className="open-item__actions">
              {item.open && item.answered < item.people.length && <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => act(() => remindQuestion(schoolId, item.id), 'נשלחה תזכורת.')}>תזכורת</button>}
              <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => act(() => stopQuestion(schoolId, item.id), 'השאלה הופסקה.')}>הפסקה</button>
            </div>
          </li>
        ))}
      </ul>
      {message && <p className="open-items__message" role="status">{message}</p>}
    </section>
  );
}

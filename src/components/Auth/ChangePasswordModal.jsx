// Every signed-in user changes their own password here. The current password is asked again,
// so an unlocked screen is not enough to take over the account.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { auth } from '../../firebase';

const MIN_LENGTH = 12;

export function passwordChangeError(current, next, confirm) {
  if (!current) return 'יש להקליד את הסיסמה הנוכחית.';
  if (next.length < MIN_LENGTH) return `הסיסמה החדשה צריכה לפחות ${MIN_LENGTH} תווים.`;
  if (next !== confirm) return 'שתי הסיסמאות החדשות אינן זהות.';
  if (next === current) return 'הסיסמה החדשה זהה לנוכחית.';
  return '';
}

function firebaseMessage(code) {
  if (['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(code)) return 'הסיסמה הנוכחית שגויה.';
  if (code === 'auth/weak-password') return 'הסיסמה החדשה חלשה מדי.';
  if (code === 'auth/too-many-requests') return 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.';
  if (code === 'auth/network-request-failed') return 'אין חיבור לרשת. נסו שוב.';
  return 'הסיסמה לא שונתה. נסו שוב.';
}

export default function ChangePasswordModal({ onClose }) {
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const change = event => setForm(previous => ({ ...previous, [event.target.name]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    const problem = passwordChangeError(form.current, form.next, form.confirm);
    if (problem) { setError(problem); return; }
    const user = auth.currentUser;
    if (!user?.email) { setError('צריך להתחבר מחדש כדי לשנות סיסמה.'); return; }
    setBusy(true); setError('');
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, form.current));
      await updatePassword(user, form.next);
      setDone(true);
    } catch (caught) {
      setError(firebaseMessage(caught?.code));
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" role="dialog" aria-modal="true" aria-label="שינוי סיסמה" onClick={event => event.stopPropagation()}>
        <div className="modal-header"><h3>שינוי סיסמה</h3><button className="modal-close" onClick={onClose} aria-label="סגירה"><X size={18} /></button></div>
        {done ? (
          <div className="modal-form">
            <p role="status">הסיסמה שונתה. בכניסה הבאה השתמשו בסיסמה החדשה.</p>
            <div className="form-actions"><button type="button" className="btn btn-primary" onClick={onClose}>סגירה</button></div>
          </div>
        ) : (
          <form className="modal-form" onSubmit={submit}>
            {error && <div className="auth-error" role="alert">{error}</div>}
            <div className="form-group"><label htmlFor="pw-current">סיסמה נוכחית</label><input id="pw-current" name="current" type="password" value={form.current} onChange={change} required autoComplete="current-password" dir="ltr" autoFocus /></div>
            <div className="form-group"><label htmlFor="pw-next">סיסמה חדשה</label><input id="pw-next" name="next" type="password" value={form.next} onChange={change} required minLength={MIN_LENGTH} maxLength={128} autoComplete="new-password" dir="ltr" /><span className="form-hint">לפחות {MIN_LENGTH} תווים.</span></div>
            <div className="form-group"><label htmlFor="pw-confirm">אימות הסיסמה החדשה</label><input id="pw-confirm" name="confirm" type="password" value={form.confirm} onChange={change} required minLength={MIN_LENGTH} maxLength={128} autoComplete="new-password" dir="ltr" /></div>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose}>ביטול</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'שומר...' : 'שינוי סיסמה'}</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

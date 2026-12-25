// The principal's one place for the Drive sync: connect a file, run a check, answer who is who, switch on, stop.
import { useEffect, useState } from 'react';
import { loadDriveSync, runDriveSync, saveDriveSync } from '../../services/driveSyncService.js';
import { SYNC_PARTS, errorText, reportLines, statusLine } from '../../utils/driveSyncView.js';

function Part({ kind, title, part, classes, busy, act }) {
  const [link, setLink] = useState('');
  const report = part.report;
  const save = payload => act('save', { kind, ...payload });
  const on = part.mode === 'on';
  return (
    <details open={Boolean(part.state?.error || part.state?.hold || part.state?.questions)}>
      <summary><strong>{title}</strong> · {statusLine(part)}</summary>
      {!on && <label>קישור לקובץ<input dir="ltr" value={link} placeholder={part.file?.title || 'https://docs.google.com/spreadsheets/…'} onChange={event => setLink(event.target.value)} />
        <button type="button" disabled={busy || !link.trim()} onClick={() => save({ sheet: link }).then(ok => { if (ok) setLink(''); })}>חיבור</button></label>}
      {!on && kind !== 'grades' && part.file?.tabs?.length > 1 && <label>לשונית<select value={part.tab} disabled={busy} onChange={event => save({ tab: event.target.value })}>{part.file.tabs.map(tab => <option key={tab}>{tab}</option>)}</select></label>}
      {kind === 'grades' && part.file?.tabs && classes.map(item => <label key={item.id}>{item.name}<select value={part.tabs?.[item.id] || ''} disabled={busy || on} onChange={event => save({ tabs: { [item.id]: event.target.value } })}><option value="">לא מחובר</option>{part.file.tabs.map(tab => <option key={tab}>{tab}</option>)}</select></label>)}
      {kind === 'attendance' && report?.sections?.map(section => <label key={section.key}>{section.title}
        <select value={part.classes?.[section.key] || ''} disabled={busy || on} onChange={event => save({ classes: { [section.key]: event.target.value } })}>
          <option value="">לא מסונכרנת</option>
          {classes.map(item => <option key={item.id} value={item.id}>{item.name}{section.suggestion === item.id ? ' (הצעה)' : ''}</option>)}
        </select></label>)}
      {report?.questions?.map(question => <label key={question.key}>מי זה „{question.name}” ({question.classTitle})?
        <select value={part.answers?.[question.key] || ''} disabled={busy} onChange={event => save({ answers: { [question.key]: event.target.value } })}>
          <option value="">בחירה…</option>
          {question.options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="new">תלמיד/ה חדש/ה</option><option value="skip">לא לסנכרן</option>
        </select></label>)}
      {report && <ul>{reportLines(report).map(line => <li key={line}>{line}</li>)}</ul>}
      {report?.hold > 0 && <p>{report.hold} ערכים נמחקו בבת אחת, ולכן המחיקה מחכה. <button type="button" disabled={busy} onClick={() => save({ allowClear: true }).then(ok => ok && act('run', { kind }))}>זה בכוונה</button></p>}
      {part.sheetId && <div>
        <button type="button" disabled={busy} onClick={() => (on ? act('run', { kind }) : save({ mode: 'preview' }).then(ok => ok && act('run', { kind })))}>{on ? 'סנכרון עכשיו' : 'בדיקה (לא משנה דבר)'}</button>
        {on ? <button type="button" disabled={busy} onClick={() => save({ mode: 'off' })}>עצירה</button>
          : part.state?.previewAt && <button type="button" disabled={busy} onClick={() => { if (window.confirm('להפעיל? מעכשיו שינויים יעברו בין האפליקציה לקובץ. לפני כן נשמר גיבוי בתוך הקובץ.')) save({ mode: 'on' }).then(ok => ok && act('run', { kind })); }}>הפעלה</button>}
      </div>}
    </details>
  );
}

export default function DriveSyncSettings({ schoolId }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    loadDriveSync(schoolId).then(next => { if (active) setData(next); }).catch(error => { if (active) setMessage(errorText(error.code)); });
    return () => { active = false; };
  }, [schoolId]);
  async function act(action, payload) {
    setBusy(true); setMessage('');
    try { setData(action === 'run' ? await runDriveSync(schoolId, payload.kind) : await saveDriveSync(schoolId, payload)); setMessage('נשמר.'); return true; }
    catch (error) { setMessage(errorText(error.code)); return false; }
    finally { setBusy(false); }
  }
  const classes = data?.classes || [];
  const copyAccount = () => navigator.clipboard.writeText(data.account).then(() => setMessage('הכתובת הועתקה.')).catch(() => setMessage('לא הצלחתי להעתיק. אפשר לסמן את הכתובת ולהעתיק.'));
  return (
    <section className="zoki-activity-settings zoki-drive-sync">
      {data && <div className="zoki-share"><span>לשתף כל קובץ, כעורך, עם:</span><code dir="ltr">{data.account}</code><button type="button" onClick={copyAccount}>העתקת הכתובת</button></div>}
      {data && SYNC_PARTS.map(item => <Part key={item.kind} {...item} part={data[item.kind]} classes={classes} busy={busy} act={act} />)}
      {(message || busy) && <p role="status">{busy ? 'רגע…' : message}</p>}
    </section>
  );
}

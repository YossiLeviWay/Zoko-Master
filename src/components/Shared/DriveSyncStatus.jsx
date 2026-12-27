// One line on a page that a Drive file feeds: is it connected, and when was it last updated. For the principal only.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { isZokiClaudeConfigured } from '../../services/zokiClaudeService.js';
import { loadDriveSync } from '../../services/driveSyncService.js';
import { statusLine } from '../../utils/driveSyncView.js';
import './DriveSyncStatus.css';

export default function DriveSyncStatus({ schoolId, kind }) {
  const { isPrincipal, isGlobalAdmin } = useAuth();
  const manager = isPrincipal() || isGlobalAdmin();
  const [part, setPart] = useState(null);
  useEffect(() => {
    if (!schoolId || !manager || !isZokiClaudeConfigured()) return undefined;
    let active = true;
    loadDriveSync(schoolId).then(data => { if (active) setPart(data[kind] || null); }).catch(() => undefined);
    return () => { active = false; };
  }, [schoolId, manager, kind]);
  if (!part) return null;
  const live = part.mode === 'on' && !part.state?.error;
  return (
    <p className={`drive-sync-status${live ? ' is-live' : ''}`} role="status">
      <RefreshCw size={14} aria-hidden="true" />
      <span>{part.sheetId ? `סנכרון עם הקובץ בדרייב: ${statusLine(part)}` : 'הקובץ בדרייב עוד לא מחובר, ולכן מה שכתוב בו לא מופיע כאן.'}</span>
      <Link to="/zoki?settings=sync">{part.sheetId ? 'הגדרות' : 'חיבור הקובץ'}</Link>
    </p>
  );
}

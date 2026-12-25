import { Component, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext.jsx';
import zokiAvatar from '../../assets/zoki-avatar-minimal.svg';
import { useZokiWindow } from '../../hooks/useZokiWindow.js';
import ZokiPage from './ZokiPage.jsx';
import './Zoki.css';

class ZokiPanelErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    // Keep failures private: the recovery view does not expose user or school data.
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="zoki-floating-layer">
      <section className="zoki-window zoki-window-error" role="alert" aria-label="שגיאה בפתיחת העוזר">
        <img src={zokiAvatar} alt="" />
        <h2>לא הצלחתי להיפתח כרגע</h2>
        <p>האפליקציה נשארה פעילה. אפשר לנסות שוב או למזער את החלון.</p>
        <div>
          <button type="button" className="btn btn-primary" onClick={() => this.setState({ failed: false })}>ניסיון נוסף</button>
          <button type="button" className="btn btn-secondary" onClick={this.props.onClose}>מזעור</button>
        </div>
      </section>
    </div>;
  }
}

export default function ZokiLauncher() {
  const { userData, selectedSchool, isPending, isPlatformAdmin } = useAuth();
  const { pathname } = useLocation();
  // Once opened, the window is only hidden: a draft, an open setting or an answer on its way is never lost.
  const [started, setStarted] = useState(false);
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(false);
  const launcher = useRef(null);
  const wasOpen = useRef(false);
  const minimize = () => setOpen(false);
  // The full Zoki page is the same conversation, so the window steps aside there.
  const available = !(isPlatformAdmin() || isPending() || !(selectedSchool || userData?.schoolId)) && pathname !== '/zoki';
  const shown = open && available;
  const frame = useZokiWindow({ open: shown, onMinimize: minimize });
  const { shrinkSheet } = frame;
  useEffect(() => { shrinkSheet(); }, [pathname, shrinkSheet]);
  useEffect(() => {
    if (wasOpen.current && !open) launcher.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  if (!available) return null;
  const label = unread ? 'פתיחת זוקי, יש תשובה חדשה' : 'פתיחת זוקי';
  return <>
    {started && <ZokiPanelErrorBoundary onClose={() => { setOpen(false); setStarted(false); }}>
      <ZokiPage embedded visible={open} frame={frame} onMinimize={minimize} onUnread={() => setUnread(true)} />
    </ZokiPanelErrorBoundary>}
    {!open && <button ref={launcher} type="button" className="zoki-launcher" onClick={() => { setStarted(true); setOpen(true); setUnread(false); }} aria-label={label} title={label}>
      <img src={zokiAvatar} alt="" />
      {unread && <span className="zoki-launcher-dot" aria-hidden="true" />}
    </button>}
    <span className="zoki-sr" role="status">{unread && !open ? 'זוקי ענה' : ''}</span>
  </>;
}

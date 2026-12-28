import { Component, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext.jsx';
import zokiAvatar from '../../assets/zoki-avatar-minimal.svg';
import ZokiGreeting from './ZokiGreeting.jsx';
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
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [unread, setUnread] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const launcher = useRef(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) launcher.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  // Zoki has a page of its own; two copies of one conversation would only confuse.
  if (pathname === '/zoki' || isPlatformAdmin() || isPending() || !(selectedSchool || userData?.schoolId)) return null;
  const show = () => { setLoaded(true); setOpen(true); setUnread(false); };
  const minimize = () => setOpen(false);
  const label = unread ? 'פתיחת זוקי, יש תשובה חדשה' : waiting ? 'פתיחת זוקי, יש לו שאלה' : 'פתיחת זוקי';
  return <>
    {loaded && <ZokiPanelErrorBoundary onClose={() => { setOpen(false); setLoaded(false); }}><ZokiPage embedded open={open} onMinimize={minimize} onAnswer={() => { if (!open) setUnread(true); }} /></ZokiPanelErrorBoundary>}
    {!open && <ZokiGreeting onCount={setWaiting} />}
    {!open && <button ref={launcher} type="button" className="zoki-launcher" onClick={show} aria-label={label} title={label}>
      <img src={zokiAvatar} alt="" />
      {(unread || waiting > 0) && <span className="zoki-unread" aria-hidden="true" />}
    </button>}
    <span className="zoki-sr-only" role="status">{unread && !open ? 'זוקי ענה' : ''}</span>
  </>;
}

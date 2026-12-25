import { useEffect, useRef } from 'react';
import { ArrowRight, X } from 'lucide-react';

// A settings screen of Zoki. Inside the floating window it takes the place of the chat, so the page stays free;
// on the full Zoki page it is a dialog.
export default function ZokiPanel({ title, embedded = false, onClose, children }) {
  const back = useRef(null);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  if (embedded) return (
    <section className="zoki-view" aria-label={title}>
      <header><button ref={back} type="button" onClick={onClose} aria-label="חזרה לשיחה" title="חזרה לשיחה"><ArrowRight size={20} /></button><h2>{title}</h2></header>
      {children}
    </section>
  );
  return (
    <div className="zoki-brain-overlay" onClick={onClose}>
      <aside className="zoki-brain-panel" role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
        <header><h2>{title}</h2><button ref={back} type="button" onClick={onClose} aria-label="סגירה"><X size={20} /></button></header>
        {children}
      </aside>
    </div>
  );
}

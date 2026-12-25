import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { DOCK_QUERY, LARGE_SIZE, PHONE_QUERY, REGULAR_SIZE, cornerWindow, fitWindow, keyboardInset, resizeWindow, sheetAfterPull } from '../utils/zokiWindow.js';

const screenSize = () => ({ width: window.innerWidth, height: window.innerHeight });

function useMedia(query) {
  const subscribe = useCallback(notify => {
    const media = window.matchMedia(query);
    media.addEventListener('change', notify);
    return () => media.removeEventListener('change', notify);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

// Zoki's window never blocks the page: a sheet on a phone, a movable or docked window on a computer.
// The layout lives in memory only, for as long as the app is open.
export function useZokiWindow({ open, onMinimize }) {
  const phone = useMedia(PHONE_QUERY);
  const canDock = useMedia(DOCK_QUERY);
  const [box, setBox] = useState(() => cornerWindow(REGULAR_SIZE, 'left', screenSize()));
  const [side, setSide] = useState('left');
  const [large, setLarge] = useState(false);
  const [wantsDock, setWantsDock] = useState(false);
  const [snap, setSnap] = useState('half');
  const [pull, setPull] = useState(null);
  const drag = useRef(null);
  const docked = !phone && canDock && wantsDock;
  const mode = phone ? 'sheet' : docked ? 'dock' : 'float';

  useEffect(() => {
    const refit = () => setBox(previous => fitWindow(previous, screenSize()));
    window.addEventListener('resize', refit);
    return () => window.removeEventListener('resize', refit);
  }, []);

  // The page makes room for the window (see Zoki.css), so its last rows can always be reached.
  useEffect(() => {
    const root = document.documentElement;
    if (open && mode !== 'float') root.dataset.zoki = mode === 'dock' ? 'dock' : `sheet-${snap}`;
    else delete root.dataset.zoki;
    return () => { delete root.dataset.zoki; };
  }, [open, mode, snap]);

  // On a phone the sheet rides on top of the keyboard.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!open || !phone || !viewport) return undefined;
    const root = document.documentElement;
    const follow = () => {
      root.style.setProperty('--zoki-keyboard', `${keyboardInset({ innerHeight: window.innerHeight, height: viewport.height, offsetTop: viewport.offsetTop, scale: viewport.scale })}px`);
    };
    follow();
    viewport.addEventListener('resize', follow); viewport.addEventListener('scroll', follow);
    return () => { viewport.removeEventListener('resize', follow); viewport.removeEventListener('scroll', follow); root.style.removeProperty('--zoki-keyboard'); };
  }, [open, phone]);

  const start = kind => event => {
    if (event.button || (kind === 'move' && event.target.closest('button, a, input, textarea, select, [role="menu"]'))) return;
    if (docked) return;
    // Captured at once: a quick move leaves the small handle before the next event.
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind, id: event.pointerId, x: event.clientX, y: event.clientY, box, moved: false, height: event.currentTarget.closest('.zoki-window').offsetHeight };
  };
  const move = event => {
    const from = drag.current;
    if (!from || from.id !== event.pointerId) return;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (!from.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      from.moved = true;
    }
    if (phone) { from.dy = dy; setPull(Math.max(120, from.height - dy)); }
    else if (from.kind === 'resize') setBox(resizeWindow(from.box, dx, dy, screenSize()));
    else setBox(fitWindow({ ...from.box, left: from.box.left + dx, top: from.box.top + dy }, screenSize()));
  };
  const end = event => {
    const from = drag.current;
    if (!from || from.id !== event.pointerId) return;
    drag.current = null;
    setPull(null);
    if (!phone || !from.moved || event.type === 'pointercancel') return;
    const next = sheetAfterPull(snap, from.dy);
    if (next === 'closed') onMinimize(); else setSnap(next);
  };
  const handlers = kind => ({ onPointerDown: start(kind), onPointerMove: move, onPointerUp: end, onPointerCancel: end });

  const toggleSize = () => { setLarge(!large); setBox(cornerWindow(large ? REGULAR_SIZE : LARGE_SIZE, side, screenSize())); };
  const changeSide = () => { const next = side === 'left' ? 'right' : 'left'; setSide(next); setBox(previous => cornerWindow(previous, next, screenSize())); };
  const shrinkSheet = useCallback(() => setSnap('half'), []);

  return {
    mode, snap, side, large, canDock: !phone && canDock, docked,
    style: mode === 'float' ? box : pull ? { height: pull, transition: 'none' } : undefined,
    moveHandlers: handlers('move'), resizeHandlers: handlers('resize'),
    toggleDock: () => setWantsDock(value => !value), toggleSize, changeSide, shrinkSheet,
    toggleSnap: () => setSnap(value => (value === 'full' ? 'half' : 'full')),
  };
}

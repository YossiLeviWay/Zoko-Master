import { useCallback, useEffect, useRef, useState } from 'react';
import { fitRect, moveRect, otherSide, resizeRect, settleSheet, sheetHeight, startRect } from '../utils/floatingWindow.js';

const PHONE = '(max-width: 768px)';
const screenSize = () => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight });
// The part of the screen above the on-screen keyboard. While zoomed in, the sheet keeps its size and is zoomed like the page.
function visibleArea() {
  const view = window.visualViewport;
  if (!view || view.scale > 1.01) return { top: 0, height: screenSize().height };
  return { top: Math.round(view.offsetTop), height: Math.round(view.height) };
}

// Computer: a window that is dragged by its header and resized by its edges.
// Phone: a bottom sheet, half or nearly full, that is dragged up and down.
export function useFloatingWindow({ active, onClose }) {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  const [rect, setRect] = useState(() => startRect(screenSize()));
  const [size, setSize] = useState('half');
  const [area, setArea] = useState(visibleArea);
  const [dragHeight, setDragHeight] = useState(null);
  const stopDrag = useRef(null);

  useEffect(() => {
    const media = window.matchMedia(PHONE);
    const update = () => { setPhone(media.matches); setArea(visibleArea()); setRect(current => fitRect(current, screenSize())); };
    media.addEventListener('change', update);
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    return () => {
      media.removeEventListener('change', update);
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
      stopDrag.current?.();
    };
  }, []);

  const height = dragHeight ?? sheetHeight(size, area.height);
  // The page gets the same amount of room at its end, so its last lines can scroll out from behind the sheet.
  useEffect(() => {
    if (!active || !phone) return undefined;
    const root = document.documentElement;
    root.style.setProperty('--zoki-sheet', `${sheetHeight('half', screenSize().height)}px`);
    return () => root.style.removeProperty('--zoki-sheet');
  }, [active, phone]);

  const track = useCallback((event, onMove, onEnd) => {
    if (event.button) return;
    const from = { x: event.clientX, y: event.clientY };
    let last = { dx: 0, dy: 0 };
    const move = next => {
      if (next.pointerId !== event.pointerId) return;
      last = { dx: next.clientX - from.x, dy: next.clientY - from.y };
      onMove(last.dx, last.dy);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.documentElement.classList.remove('is-moving-zoki');
      stopDrag.current = null;
    };
    const end = next => { if (next.pointerId === event.pointerId) { stop(); onEnd?.(last.dx, last.dy); } };
    stopDrag.current?.();
    stopDrag.current = stop;
    document.documentElement.classList.add('is-moving-zoki');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }, []);

  function drag(event) {
    if (event.target.closest('.zoki-window-header nav')) return;
    if (!phone) {
      const start = rect;
      track(event, (dx, dy) => setRect(moveRect(start, dx, dy, screenSize())));
      return;
    }
    const start = height;
    const limit = sheetHeight('full', area.height);
    const next = dy => Math.min(limit, Math.max(80, start - dy));
    track(event, (dx, dy) => setDragHeight(next(dy)), (dx, dy) => {
      setDragHeight(null);
      if (Math.abs(dy) < 6) return;
      const rest = settleSheet(next(dy), area.height);
      if (rest === 'closed') onClose(); else setSize(rest);
    });
  }

  const resize = edge => event => {
    event.preventDefault();
    const start = rect;
    track(event, (dx, dy) => setRect(resizeRect(start, edge, dx, dy, screenSize())));
  };

  const large = phone ? size === 'full' : rect.width >= 560;
  function toggleSize() {
    if (phone) { setSize(large ? 'half' : 'full'); return; }
    const screen = screenSize();
    const width = large ? 400 : 640;
    const nextHeight = large ? 600 : screen.height;
    const right = rect.left + rect.width / 2 > screen.width / 2;
    setRect(fitRect({ width, height: nextHeight, left: right ? rect.left + rect.width - width : rect.left, top: rect.top + rect.height - Math.min(nextHeight, screen.height) }, screen));
  }

  return {
    phone, large, drag, resize, toggleSize,
    dragging: dragHeight !== null,
    switchSide: () => setRect(current => otherSide(current, screenSize())),
    style: phone ? { height, top: area.top + area.height - height, bottom: 'auto' } : rect,
  };
}

// Where Zoki's window sits. Pure functions, so the rules can be tested without a browser.
export const PHONE_QUERY = '(max-width: 768px)';
export const DOCK_QUERY = '(min-width: 1100px)';
export const MARGIN = 12;
export const MIN_SIZE = Object.freeze({ width: 320, height: 380 });
export const REGULAR_SIZE = Object.freeze({ width: 420, height: 620 });
export const LARGE_SIZE = Object.freeze({ width: 620, height: 820 });
const SHEET_STEP = 60;

const between = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));

// The whole window always stays on the screen, whatever was dragged and however the screen changed.
export function fitWindow(box, screen) {
  const width = between(box.width, Math.min(MIN_SIZE.width, screen.width - 2 * MARGIN), screen.width - 2 * MARGIN);
  const height = between(box.height, Math.min(MIN_SIZE.height, screen.height - 2 * MARGIN), screen.height - 2 * MARGIN);
  return { width, height, left: between(box.left, MARGIN, screen.width - width - MARGIN), top: between(box.top, MARGIN, screen.height - height - MARGIN) };
}

export function cornerWindow(size, side, screen) {
  return fitWindow({ ...size, left: side === 'right' ? screen.width : 0, top: screen.height }, screen);
}

// The handle is the top right corner: the bottom left one stays where it is.
export function resizeWindow(box, dx, dy, screen) {
  const width = between(box.width + dx, MIN_SIZE.width, screen.width - MARGIN - box.left);
  const height = between(box.height - dy, MIN_SIZE.height, box.top + box.height - MARGIN);
  return fitWindow({ left: box.left, top: box.top + box.height - height, width, height }, screen);
}

// Phone sheet: a short pull changes nothing, a pull down from the half height puts Zoki away.
export function sheetAfterPull(snap, dy) {
  if (Math.abs(dy) < SHEET_STEP) return snap;
  if (dy < 0) return 'full';
  return snap === 'full' ? 'half' : 'closed';
}

// How much of the bottom of the screen the on-screen keyboard covers. A pinch zoom is not a keyboard.
export function keyboardInset({ innerHeight, height, offsetTop = 0, scale = 1 }) {
  if (scale > 1.05) return 0;
  const covered = Math.round(innerHeight - height - offsetTop);
  return covered > 80 ? covered : 0;
}

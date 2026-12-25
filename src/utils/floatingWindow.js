// Geometry of Zoki's floating window. Pure functions: the page underneath always stays reachable.
export const MIN_WIDTH = 320;
export const MIN_HEIGHT = 360;
const EDGE = 12;
const between = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));

// Keeps the whole window on the screen, whatever the drag, resize or browser size.
export function fitRect({ left, top, width, height }, screen) {
  const w = between(width, Math.min(MIN_WIDTH, screen.width - EDGE * 2), screen.width - EDGE * 2);
  const h = between(height, Math.min(MIN_HEIGHT, screen.height - EDGE * 2), screen.height - EDGE * 2);
  return { width: w, height: h, left: between(left, EDGE, screen.width - w - EDGE), top: between(top, EDGE, screen.height - h - EDGE) };
}

export function startRect(screen) {
  return fitRect({ width: 400, height: 600, left: EDGE, top: screen.height }, screen);
}

export function moveRect(start, dx, dy, screen) {
  return fitRect({ ...start, left: start.left + dx, top: start.top + dy }, screen);
}

// edge: any of n, s, e, w. The opposite side stays where it was.
export function resizeRect(start, edge, dx, dy, screen) {
  const next = { ...start };
  if (edge.includes('e')) next.width = between(start.width + dx, MIN_WIDTH, screen.width - EDGE - start.left);
  if (edge.includes('s')) next.height = between(start.height + dy, MIN_HEIGHT, screen.height - EDGE - start.top);
  if (edge.includes('w')) {
    next.width = between(start.width - dx, MIN_WIDTH, start.left + start.width - EDGE);
    next.left = start.left + start.width - next.width;
  }
  if (edge.includes('n')) {
    next.height = between(start.height - dy, MIN_HEIGHT, start.top + start.height - EDGE);
    next.top = start.top + start.height - next.height;
  }
  return fitRect(next, screen);
}

export function otherSide(rect, screen) {
  const onLeft = rect.left + rect.width / 2 < screen.width / 2;
  return fitRect({ ...rect, left: onLeft ? screen.width : 0 }, screen);
}

// On a phone the window is a sheet at the bottom: half the screen, or nearly all of it.
export const SHEET = { half: 0.55, full: 0.92 };

export function sheetHeight(size, available) {
  return Math.round(available * SHEET[size]);
}

// Where a dragged sheet comes to rest. 'closed' = the person pulled it down out of the way.
export function settleSheet(height, available) {
  const share = height / available;
  if (share < 0.3) return 'closed';
  return share < (SHEET.half + SHEET.full) / 2 ? 'half' : 'full';
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { LARGE_SIZE, MARGIN, MIN_SIZE, REGULAR_SIZE, cornerWindow, fitWindow, keyboardInset, resizeWindow, sheetAfterPull } from '../../src/utils/zokiWindow.js';

const screen = { width: 1280, height: 800 };
const inside = (box, size = screen) => box.left >= MARGIN && box.top >= MARGIN && box.left + box.width <= size.width - MARGIN && box.top + box.height <= size.height - MARGIN;

test('the window opens in the chosen corner and always stays on the screen', () => {
  assert.deepEqual(cornerWindow(REGULAR_SIZE, 'left', screen), { width: 420, height: 620, left: 12, top: 168 });
  assert.equal(cornerWindow(REGULAR_SIZE, 'right', screen).left, 1280 - 420 - 12);
  assert.ok(inside(cornerWindow(LARGE_SIZE, 'right', screen)));
  for (const [left, top] of [[-900, -900], [5000, 5000]]) assert.ok(inside(fitWindow({ ...REGULAR_SIZE, left, top }, screen)));
  const small = { width: 800, height: 360 };
  assert.ok(inside(fitWindow({ ...REGULAR_SIZE, left: 600, top: 300 }, small), small));
});

test('resizing keeps the bottom left corner in place and respects the smallest size', () => {
  const box = cornerWindow(REGULAR_SIZE, 'left', screen);
  const bigger = resizeWindow(box, 100, -50, screen);
  assert.deepEqual([bigger.left, bigger.top + bigger.height, bigger.width, bigger.height], [box.left, box.top + box.height, 520, 670]);
  const smallest = resizeWindow(box, -2000, 2000, screen);
  assert.deepEqual([smallest.width, smallest.height, smallest.top + smallest.height], [MIN_SIZE.width, MIN_SIZE.height, box.top + box.height]);
  assert.ok(inside(resizeWindow(box, 9000, -9000, screen)));
});

test('pulling the phone sheet opens, halves or puts it away, and a small slip does nothing', () => {
  assert.equal(sheetAfterPull('half', 20), 'half');
  assert.equal(sheetAfterPull('half', -120), 'full');
  assert.equal(sheetAfterPull('full', 120), 'half');
  assert.equal(sheetAfterPull('half', 120), 'closed');
});

test('only a keyboard lifts the sheet, not a browser bar or a pinch zoom', () => {
  assert.equal(keyboardInset({ innerHeight: 800, height: 460 }), 340);
  assert.equal(keyboardInset({ innerHeight: 800, height: 460, offsetTop: 100 }), 240);
  assert.equal(keyboardInset({ innerHeight: 800, height: 760 }), 0);
  assert.equal(keyboardInset({ innerHeight: 800, height: 400, scale: 2 }), 0);
});

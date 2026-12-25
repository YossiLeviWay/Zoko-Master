import assert from 'node:assert/strict';
import test from 'node:test';
import { fitRect, moveRect, otherSide, resizeRect, settleSheet, sheetHeight, startRect } from '../../src/utils/floatingWindow.js';

const screen = { width: 1280, height: 800 };
const inside = (rect, area) => rect.left >= 0 && rect.top >= 0 && rect.left + rect.width <= area.width && rect.top + rect.height <= area.height;

test('the window opens at the bottom left and never leaves the screen', () => {
  const start = startRect(screen);
  assert.deepEqual(start, { left: 12, top: 188, width: 400, height: 600 });
  assert.ok(inside(moveRect(start, 5000, -5000, screen), screen));
  assert.ok(inside(moveRect(start, -5000, 5000, screen), screen));
  const small = { width: 900, height: 400 };
  assert.ok(inside(fitRect(moveRect(start, 5000, 0, screen), small), small));
});

test('resizing one edge keeps the opposite one in place', () => {
  const start = { left: 300, top: 100, width: 400, height: 500 };
  const wider = resizeRect(start, 'nw', -50, -40, screen);
  assert.deepEqual(wider, { left: 250, top: 60, width: 450, height: 540 });
  const tiny = resizeRect(start, 'w', 5000, 0, screen);
  assert.equal(tiny.width, 320);
  assert.equal(tiny.left + tiny.width, 700);
  assert.ok(inside(resizeRect(start, 'se', 5000, 5000, screen), screen));
});

test('it can change sides without dragging', () => {
  const start = startRect(screen);
  const right = otherSide(start, screen);
  assert.equal(right.left, 868);
  assert.equal(otherSide(right, screen).left, 12);
});

test('on a phone the page stays visible above the sheet, and a pull down closes it', () => {
  assert.equal(sheetHeight('half', 800), 440);
  assert.ok(sheetHeight('full', 800) < 800);
  assert.equal(settleSheet(150, 800), 'closed');
  assert.equal(settleSheet(400, 800), 'half');
  assert.equal(settleSheet(700, 800), 'full');
});

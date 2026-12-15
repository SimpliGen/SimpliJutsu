import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialView, zoomView, panView, revealTrim, toX, toTime,
  rulerTicks, rulerFive, partTags, formatRuler, frameSlots, slideTrim, setLength,
} from './timelineView.mjs';

const SWAP = { min: 4, max: 30 };

test('a clip up to two minutes opens whole; a longer one opens on two minutes around the selection', () => {
  assert.deepEqual(initialView(83, { start: 0, end: 30 }), { from: 0, to: 83 });
  assert.deepEqual(initialView(600, { start: 300, end: 310 }), { from: 245, to: 365 });
  assert.deepEqual(initialView(600, { start: 0, end: 10 }), { from: 0, to: 120 });
});

test('zooming keeps the time under the pointer where it is, and stays inside the clip', () => {
  const v = zoomView({ from: 0, to: 80 }, 0.5, 40, 80);
  assert.deepEqual(v, { from: 20, to: 60 });
  assert.deepEqual(zoomView({ from: 0, to: 80 }, 0.5, 0, 80), { from: 0, to: 40 });
  assert.deepEqual(zoomView({ from: 20, to: 60 }, 4, 40, 80), { from: 0, to: 80 });
});

test('zooming in stops at two seconds across', () => {
  const v = zoomView({ from: 10, to: 14 }, 0.1, 12, 80);
  assert.deepEqual(v, { from: 11, to: 13 });
});

test('panning moves the view along the clip without leaving it', () => {
  assert.deepEqual(panView({ from: 20, to: 60 }, 10, 80), { from: 30, to: 70 });
  assert.deepEqual(panView({ from: 20, to: 60 }, 50, 80), { from: 40, to: 80 });
  assert.deepEqual(panView({ from: 20, to: 60 }, -50, 80), { from: 0, to: 40 });
});

test('a selection outside the view brings the view to it, zooming out when it is wider', () => {
  const view = { from: 0, to: 20 };
  assert.equal(revealTrim(view, { start: 5, end: 15 }, 80), view);
  assert.deepEqual(revealTrim(view, { start: 50, end: 60 }, 80), { from: 45, to: 65 });
  assert.deepEqual(revealTrim(view, { start: 30, end: 60 }, 80), { from: 27, to: 63 });
});

test('times and pixels map both ways through the view', () => {
  const view = { from: 10, to: 30 };
  assert.equal(toX(20, view, 400), 200);
  assert.equal(toTime(100, view, 400), 15);
  assert.equal(toTime(-50, view, 400), 10);
  assert.equal(toTime(900, view, 400), 30);
});

test('ruler labels sit at least 70 px apart on a round step, with finer ticks between', () => {
  const { step, major, minor } = rulerTicks({ from: 0, to: 83 }, 700);
  assert.equal(step, 10);
  assert.deepEqual(major.map((m) => m.t), [0, 10, 20, 30, 40, 50, 60, 70, 80]);
  assert.equal(major[1].label, '0:10');
  assert.ok(minor.includes(2) && minor.includes(4) && !minor.includes(10));
  const close = rulerTicks({ from: 4, to: 8 }, 700);
  assert.equal(close.step, 0.5);
  assert.equal(close.major[1].label, '0:04.5');
});

test('ruler labels read minutes and seconds', () => {
  assert.equal(formatRuler(83, 1), '1:23');
  assert.equal(formatRuler(4.5, 0.5), '0:04.5');
  assert.equal(formatRuler(0, 10), '0:00');
});

test('each frame slot shows the frame of the time under its middle', () => {
  const strip = { count: 80, tileWidth: 27, tileHeight: 48 };
  const slots = frameSlots({ from: 0, to: 80 }, 270, strip, 80, 48);
  assert.equal(slots.length, 10);
  assert.deepEqual(slots[0], { x: 0, index: 4 });
  assert.deepEqual(slots[9], { x: 243, index: 76 });
  // At twice the height each slot is twice as wide.
  assert.equal(frameSlots({ from: 0, to: 80 }, 270, strip, 80, 96).length, 5);
  assert.deepEqual(frameSlots({ from: 0, to: 80 }, 270, null, 80, 48), []);
});

test('sliding the selection keeps its length and stays in the clip', () => {
  assert.deepEqual(slideTrim({ start: 4, end: 11 }, 3, 80), { start: 7, end: 14 });
  assert.deepEqual(slideTrim({ start: 4, end: 11 }, -10, 80), { start: 0, end: 7 });
  assert.deepEqual(slideTrim({ start: 70, end: 77 }, 10, 80), { start: 73, end: 80 });
});

test('a snapped slide lands an edge on a cut or a clip end within reach', () => {
  assert.deepEqual(slideTrim({ start: 4, end: 11 }, 1.9, 80, { snap: true, cuts: [6.1], reach: 0.3 }), { start: 6.1, end: 13.1 });
  assert.deepEqual(slideTrim({ start: 4, end: 11 }, 3.95, 80, { snap: true, cuts: [15.1], reach: 0.3 }), { start: 8.1, end: 15.1 });
  assert.deepEqual(slideTrim({ start: 4, end: 11 }, 1.9, 80, { snap: false, cuts: [6.1], reach: 0.3 }), { start: 5.9, end: 12.9 });
});

test('setting the length keeps the start, or moves it back at the clip\'s end, inside the mode\'s range', () => {
  assert.deepEqual(setLength({ start: 4, end: 11 }, 8, 80, SWAP), { start: 4, end: 12 });
  assert.deepEqual(setLength({ start: 75, end: 79 }, 8, 80, SWAP), { start: 72, end: 80 });
  assert.deepEqual(setLength({ start: 4, end: 11 }, 2, 80, SWAP), { start: 4, end: 8 });
  assert.deepEqual(setLength({ start: 4, end: 11 }, 45, 80, SWAP), { start: 4, end: 34 });
  assert.deepEqual(setLength({ start: 0, end: 6 }, 9, 6.5, SWAP), { start: 0, end: 6.5 });
});

test('the trim panel ruler is five evenly spaced times across the view, ends included', () => {
  const r = rulerFive({ from: 0, to: 80 });
  assert.deepEqual(r.map((m) => m.t), [0, 20, 40, 60, 80]);
  assert.deepEqual(r.map((m) => m.label), ['0:00', '0:20', '0:40', '1:00', '1:20']);
  assert.deepEqual(r.map((m) => m.share), [0, 0.25, 0.5, 0.75, 1]);
  assert.deepEqual(rulerFive({ from: 30, to: 50 }).map((m) => m.t), [30, 35, 40, 45, 50]);
  assert.deepEqual(rulerFive({ from: 0, to: 0 }), []);
});

test('part tags sit inside the selection, one per part wide enough for its tag', () => {
  const view = { from: 0, to: 100 };
  // 1 px per second: the selection 10..70 in three parts of 20 px.
  assert.deepEqual(partTags([10, 30, 50, 70], view, 100, 15), [
    { part: 1, left: 0 }, { part: 2, left: 20 }, { part: 3, left: 40 },
  ]);
  assert.deepEqual(partTags([10, 30, 50, 70], view, 100, 25), []);
  assert.deepEqual(partTags([10, 70], view, 100, 56), [{ part: 1, left: 0 }]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES } from './modes.mjs';
import {
  clampTrim, initialTrim, runSeconds, longestShot, nearestAspect, formatClock, formatMinutes, middleTruncate, partSeconds, formatPlayerTime,
} from './clipMath.mjs';

test('Restyle caps a 20 s trim at 10 s from the same start', () => {
  assert.deepEqual(clampTrim({ start: 3, end: 23 }, 40, MODES.restyle.range), { start: 3, end: 13 });
});
test('Motion takes up to 30 s, like a swap', () => {
  assert.deepEqual(clampTrim({ start: 3, end: 23 }, 40, MODES.motion.range), { start: 3, end: 23 });
  assert.deepEqual(initialTrim(45, MODES.motion.range), { start: 0, end: 30 });
});
test('the trim stays inside the clip and keeps the minimum', () => {
  assert.deepEqual(clampTrim({ start: -2, end: 50 }, 20, MODES.people.range), { start: 0, end: 20 });
  assert.deepEqual(clampTrim({ start: 18, end: 19 }, 20, MODES.people.range), { start: 16, end: 20 });
  assert.deepEqual(clampTrim({ start: 5, end: 6 }, 20, MODES.people.range), { start: 5, end: 9 });
  assert.deepEqual(clampTrim({ start: 0, end: 2 }, 3, MODES.people.range), { start: 0, end: 3 });
});
test('a 45 s clip opens at the first 30 s for a swap and 10 s for a restyle', () => {
  assert.deepEqual(initialTrim(45, MODES.people.range), { start: 0, end: 30 });
  assert.deepEqual(initialTrim(45, MODES.restyle.range), { start: 0, end: 10 });
  assert.deepEqual(initialTrim(6, MODES.restyle.range), { start: 0, end: 6 });
});
test('the run is the selected length to the frame, within the mode\'s range', () => {
  // A 248 frame selection (10.33 s) runs 10.33 s, not 10 s: the planner then makes 243 frames, not 226.
  assert.equal(runSeconds({ start: 0, end: 248 / 24 }, MODES.people.range), 248 / 24);
  assert.equal(runSeconds({ start: 1.2, end: 8.9 }, MODES.people.range), 184 / 24);
  // Restyle's preset steps in whole seconds, so its run does too (the label then says what runs).
  assert.equal(runSeconds({ start: 0.3, end: 7.2 }, MODES.restyle.range), 6);
  assert.equal(runSeconds({ start: 0, end: 4.99999 }, MODES.people.range), 5);
  assert.equal(runSeconds({ start: 0, end: 3.5 }, MODES.people.range), 4);
  assert.equal(runSeconds({ start: 0, end: 40 }, MODES.restyle.range), 10);
});
test('the longest shot between two cuts', () => {
  assert.deepEqual(longestShot([2.1, 9.4], 12), { start: 2.1, end: 9.4 });
  assert.deepEqual(longestShot([], 12), { start: 0, end: 12 });
});
test('a portrait phone clip comes back 9:16, a square one 1:1', () => {
  const keys = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9'];
  assert.equal(nearestAspect(1080, 1920, keys), '9:16');
  assert.equal(nearestAspect(1920, 1080, keys), '16:9');
  assert.equal(nearestAspect(1000, 1000, keys), '1:1');
  assert.equal(nearestAspect(2560, 1080, keys), '21:9');
  assert.equal(nearestAspect(2000, 1000, keys), '16:9');
  assert.equal(nearestAspect(2560, 1080, ['1:1', '16:9']), '16:9');
});
test('file names keep their extension', () => {
  assert.equal(middleTruncate('street-walk-final-v2.mp4', 14), 'street-w….mp4');
  assert.equal(middleTruncate('short.mp4'), 'short.mp4');
});
test('clock shows tenths', () => {
  assert.equal(formatClock(2), '0:02.0');
  assert.equal(formatClock(65.5), '1:05.5');
});
test('minutes come back as an i18n key with params', () => {
  assert.deepEqual(formatMinutes(25), { key: 'time.aboutMinutes', params: { min: 25 } });
  assert.deepEqual(formatMinutes(0.2), { key: 'time.aboutMinutes', params: { min: 1 } });
  assert.deepEqual(formatMinutes(70), { key: 'time.aboutHoursMinutes', params: { h: 1, min: 10 } });
});

test('a part is the run seconds shared by the parts, to one decimal', () => {
  assert.equal(partSeconds(20, 4), 5);
  assert.equal(partSeconds(20, 3), 6.7);
  assert.equal(partSeconds(9, 2), 4.5);
  assert.equal(partSeconds(7, 1), 7);
  assert.equal(partSeconds(7, 0), 7, 'no parts reads as one');
  assert.equal(partSeconds(null, 2), null);
});

test('formatPlayerTime reads current and total as 0:00.0 / 0:24.0', () => {
  assert.equal(formatPlayerTime(0, 24), '0:00.0 / 0:24.0');
  assert.equal(formatPlayerTime(83.04, 83.5), '1:23.0 / 1:23.5');
});
test('formatPlayerTime treats an unknown time or length as zero', () => {
  assert.equal(formatPlayerTime(NaN, Infinity), '0:00.0 / 0:00.0');
  assert.equal(formatPlayerTime(undefined, undefined), '0:00.0 / 0:00.0');
});

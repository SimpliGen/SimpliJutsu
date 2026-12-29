import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES, MODE_ORDER } from './modes.mjs';

test('every mode has copy keys and a required first slot', () => {
  for (const id of MODE_ORDER) {
    assert.ok(MODES[id].slots[0].required);
    for (const k of ['labelKey', 'slotHintKey', 'placeholderKey', 'exampleKey', 'helpKey']) {
      assert.ok(MODES[id][k].startsWith(`modes.${id}.`));
    }
  }
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].compareStart), [37, 74, 50, 37]);
});

test('slots, ranges, sound, who is shown and green screen follow the spec', () => {
  assert.deepEqual(MODES.people.slots.map((s) => s.id), ['character', 'second']);
  assert.deepEqual(MODES.things.slots.map((s) => s.id), ['thing', 'second']);
  assert.deepEqual(MODES.restyle.slots.map((s) => s.id), ['look']);
  assert.deepEqual(MODES.motion.slots.map((s) => s.id), ['character']);
  assert.equal(MODES.motion.slots[0].labelKey, 'modes.motion.slots.character.label');
  assert.deepEqual(MODES.people.slots.map((s) => s.required), [true, false]);
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].range), [{ min: 4, max: 30, perSecond: 24 }, { min: 4, max: 30, perSecond: 24 }, { min: 4, max: 10, perSecond: 1 }, { min: 4, max: 30, perSecond: 24 }]);
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].sound), ['kept', 'kept', 'new', 'kept']);
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].slots[0].showsPerson), [true, false, true, true]);
  // Every picture of a person asks who is in it, the Second view too (spec, constraint 8).
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].slots.map((s) => s.showsPerson)), [[true, true], [false, false], [true], [true]]);
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].greenScreen), [true, false, false, false]);
  // People and things send their pictures cut out; a restyle or motion picture brings its own place.
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].removesBackground), [true, true, false, false]);
  // A restyle or motion sentence describes the new scene, so another clip keeps it.
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].vagueSentences.length > 0), [true, false, false, false]);
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].sentenceNamesClip), [true, true, false, false]);
  assert.equal(MODES.people.slots[0].labelKey, 'modes.people.slots.character.label');
  assert.equal(MODES.people.slotHintKey, 'modes.people.slotHint');
});

test('each mode carries its English fallback label', () => {
  assert.deepEqual(MODE_ORDER.map((m) => MODES[m].fallbackLabel), ['Swap a Person', 'Swap a Thing', 'Restyle a Clip', 'Motion Transfer']);
});

test('restyle reads its strings under its own keys and comes before motion', () => {
  assert.equal(MODES.restyle.labelKey, 'modes.restyle.label');
  assert.equal(MODES.restyle.slots[0].labelKey, 'modes.restyle.slots.look.label');
  assert.equal(MODES.restyle.missingSentenceKey, 'modes.restyle.missingSentence');
  assert.deepEqual(MODE_ORDER, ['people', 'things', 'restyle', 'motion']);
});

test('the table is frozen', () => {
  assert.ok(Object.isFrozen(MODES));
  assert.ok(Object.isFrozen(MODES.people));
  assert.ok(Object.isFrozen(MODES.people.slots));
  assert.ok(Object.isFrozen(MODES.people.range));
});

test('each mode names its step titles and missing messages', () => {
  for (const id of MODE_ORDER) {
    assert.equal(MODES[id].stepPicturesKey, `modes.${id}.stepPictures`);
    assert.equal(MODES[id].stepSentenceKey, `modes.${id}.stepSentence`);
    assert.equal(MODES[id].missingPictureKey, `modes.${id}.missingPicture`);
    assert.equal(MODES[id].missingSentenceKey, `modes.${id}.missingSentence`);
  }
});

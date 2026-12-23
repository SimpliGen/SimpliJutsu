import test from 'node:test';
import assert from 'node:assert/strict';
import { initialStudioState, studioReducer } from './studioReducer.mjs';
import { canRun, missingInputs } from './selectors.mjs';

const clip = (over = {}) => ({ path: 'C:/c.mp4', name: 'c.mp4', seconds: 12, width: 1920, height: 1080, hasAudio: true, cuts: [], ...over });
const go = (...events) => events.reduce(studioReducer, initialStudioState());
const loaded = (over = {}) => go({ type: 'CLIP_LOADED', clip: clip(over) }, { type: 'CONSENT_CONFIRMED' });
const withTake = (id = 'g1') => studioReducer(
  studioReducer(loaded(), { type: 'RUN_STARTED', takeId: id, where: 'local' }),
  { type: 'RUN_FINISHED', takeId: id, path: `C:/${id}.mp4` },
);
const runAgain = (s, id) => [
  { type: 'RUN_STARTED', takeId: id, where: 'cloud' },
  { type: 'RUN_FINISHED', takeId: id, path: `C:/${id}.mp4` },
].reduce(studioReducer, s);

// The brief's cases.

test('a dropped clip asks for consent before anything else', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() });
  assert.equal(s.screen, 'consent');
  assert.deepEqual(s.trim, { start: 0, end: 12 });
});
test('a clip under 4 s is too short and cannot run', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip({ seconds: 3 }) }, { type: 'CONSENT_CONFIRMED' });
  assert.equal(s.problem.kind, 'tooShort');
  assert.equal(canRun(s), false);
});
test('switching mode keeps the clip and each mode its own inputs', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip({ seconds: 25 }) }, { type: 'CONSENT_CONFIRMED' },
    { type: 'SENTENCE_SET', text: 'the man in the green cap' }, { type: 'MODE_CHANGED', mode: 'restyle' });
  assert.equal(s.clip.path, 'C:/c.mp4');
  assert.deepEqual(s.trim, { start: 0, end: 10 });
  assert.equal(s.inputs.restyle.sentence, '');
  const back = studioReducer(s, { type: 'MODE_CHANGED', mode: 'people' });
  assert.equal(back.inputs.people.sentence, 'the man in the green cap');
});
test('running locks the inputs and the mode', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  assert.equal(studioReducer(s, { type: 'MODE_CHANGED', mode: 'things' }).mode, 'people');
  assert.equal(studioReducer(s, { type: 'SENTENCE_SET', text: 'x' }).inputs.people.sentence, '');
});
test('a finished run becomes the selected take with the mode handle position', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'MODE_CHANGED', mode: 'things' },
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' }, { type: 'RUN_FINISHED', takeId: 'g1', path: 'C:/out.mp4' });
  assert.equal(s.screen, 'takes');
  assert.equal(s.selectedTakeId, 'g1');
  assert.equal(s.compare.position, 74);
});
test('out of memory names the pass', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'OOM', message: 'out of memory', pass: 2 });
  assert.deepEqual([s.screen, s.problem.kind, s.problem.pass], ['loaded', 'oom', 2]);
});
test('a lost run leaves running with a quiet lost problem the person can dismiss', () => {
  let s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'SENTENCE_SET', text: 'the man' },
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' }, { type: 'RUN_FAILED', takeId: 'g1', code: 'LOST', message: '', pass: 0 });
  assert.deepEqual([s.screen, s.run, s.problem], ['loaded', null, { kind: 'lost', where: 'local' }]);
  assert.equal(s.inputs.people.sentence, 'the man', 'the inputs are still here');
  s = studioReducer(s, { type: 'PROBLEM_DISMISSED' });
  assert.equal(s.problem, null);
});
test('deleting the last take returns to loaded and undo restores it', () => {
  let s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FINISHED', takeId: 'g1', path: 'C:/o.mp4' }, { type: 'TAKE_DELETED', id: 'g1', at: 1000 });
  assert.equal(s.screen, 'loaded');
  s = studioReducer(s, { type: 'UNDO_DELETE' });
  assert.deepEqual([s.screen, s.takes.length, s.undo], ['takes', 1, null]);
});
test('cuts: trim to the longest shot clears the warning', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip({ cuts: [2, 9] }) }, { type: 'CONSENT_CONFIRMED' }, { type: 'TRIM_TO_LONGEST_SHOT' });
  assert.deepEqual([s.trim, s.problem], [{ start: 2, end: 9 }, null]);
});
test('a picture of a person is all the run needs from step 1', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png', name: 'p.png' } }, { type: 'SENTENCE_SET', text: 'the man' });
  assert.deepEqual(missingInputs(s), []);
  assert.equal(canRun(s), true);
});
test('a Thing picture is all the run needs from step 1', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'MODE_CHANGED', mode: 'things' },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/can.png', name: 'can.png' } }, { type: 'SENTENCE_SET', text: 'Replace the mug' });
  assert.deepEqual(missingInputs(s), []);
});
test('a session from another version is ignored', () => {
  const s = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: { v: 99, screen: 'takes' } });
  assert.equal(s.screen, 'empty');
});

// One per row of the spec's state table.

test('state 1, empty: the studio opens with no clip and a fresh state', () => {
  assert.deepEqual(initialStudioState(), {
    v: 1,
    screen: 'empty',
    mode: 'people',
    clip: null,
    trim: null,
    inputs: {
      people: { pictures: [], sentence: '', greenScreen: false, removeBackground: true },
      things: { pictures: [], sentence: '', greenScreen: false, removeBackground: true },
      restyle: { pictures: [], sentence: '', greenScreen: false, removeBackground: true },
      motion: { pictures: [], sentence: '', greenScreen: false, removeBackground: true },
    },
    settings: { open: false, size: null, quality: null, snap: true },
    attempted: false,
    run: null,
    takes: [],
    selectedTakeId: null,
    compare: { position: 37, view: 'slider' },
    problem: null,
    cutsKept: false,
    undo: null,
  });
});
test('state 1, empty: a mode card preselects the mode before a clip', () => {
  const s = go({ type: 'MODE_CHANGED', mode: 'motion' });
  assert.deepEqual([s.screen, s.mode, s.trim, s.compare.position], ['empty', 'motion', null, 37]);
  const r = go({ type: 'MODE_CHANGED', mode: 'restyle' });
  assert.deepEqual([r.screen, r.mode, r.trim, r.compare.position], ['empty', 'restyle', null, 50]);
});
test('state 1, empty: "Use another clip" clears the clip and keeps the mode', () => {
  const s = studioReducer(studioReducer(withTake(), { type: 'MODE_CHANGED', mode: 'things' }), { type: 'CLIP_CLEARED' });
  assert.deepEqual([s.screen, s.mode, s.clip, s.takes, s.compare.position], ['empty', 'things', null, [], 74]);
});
test('state 2, consent: replacing a clip asks again and clears the takes', () => {
  const s = studioReducer(withTake(), { type: 'CLIP_LOADED', clip: clip({ path: 'C:/d.mp4', seconds: 40 }) });
  assert.deepEqual([s.screen, s.takes, s.selectedTakeId, s.trim], ['consent', [], null, { start: 0, end: 30 }]);
});
test('state 2, consent: the inputs are not yet usable', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'SENTENCE_SET', text: 'the man' },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png' } });
  assert.equal(s.screen, 'consent');
  assert.equal(canRun(s), false);
});
test('state 3, loaded: consent confirmed shows the player and trim', () => {
  const s = loaded();
  assert.deepEqual([s.screen, s.trim, s.problem], ['loaded', { start: 0, end: 12 }, null]);
  assert.equal(canRun(s), false);
});
test('state 3, loaded: consent is only confirmed from the consent screen', () => {
  assert.equal(go({ type: 'CONSENT_CONFIRMED' }).screen, 'empty');
});
test('state 4, ready (derived): picture and sentence enable the run', () => {
  const s = [
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png' } },
    { type: 'SENTENCE_SET', text: 'the man' },
  ].reduce(studioReducer, loaded());
  assert.equal(s.screen, 'loaded');
  assert.equal(canRun(s), true);
});
test('state 7, settings open: the Settings row toggles', () => {
  const s = studioReducer(loaded(), { type: 'SETTINGS_TOGGLED' });
  assert.equal(s.settings.open, true);
  assert.equal(studioReducer(s, { type: 'SETTINGS_TOGGLED' }).settings.open, false);
});
test('state 7, settings: size and quality are set', () => {
  const s = go({ type: 'SIZE_SET', size: 2 }, { type: 'QUALITY_SET', quality: 'full' });
  assert.deepEqual(s.settings, { open: false, size: 2, quality: 'full', snap: true });
});
test('states 8 and 9, install and installing: readiness lives outside the reducer, the screen stays loaded', () => {
  const s = loaded();
  assert.equal(s.screen, 'loaded');
  assert.equal('readiness' in s, false);
});
test('state 10, running: a run starts from loaded or takes, and clears attempted and the problem', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip({ cuts: [5] }) }, { type: 'CONSENT_CONFIRMED' },
    { type: 'RUN_ATTEMPTED' }, { type: 'RUN_STARTED', takeId: 'g1', where: 'cloud' });
  assert.deepEqual([s.screen, s.attempted, s.run, s.problem], ['running', false, { takeId: 'g1', where: 'cloud', clipStart: 0 }, null]);
  assert.equal(runAgain(withTake(), 'g2').takes.length, 2);
});
test('state 10, running: a run cannot start without a confirmed clip', () => {
  assert.equal(go({ type: 'RUN_STARTED', takeId: 'g1', where: 'local' }).screen, 'empty');
  assert.equal(go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' }).screen, 'consent');
});
test('state 10, running: compare and take picks still work', () => {
  let s = runAgain(withTake('g1'), 'g2');
  s = studioReducer(s, { type: 'RUN_STARTED', takeId: 'g3', where: 'local' });
  s = studioReducer(s, { type: 'TAKE_SELECTED', id: 'g1' });
  s = studioReducer(s, { type: 'TAKE_KEPT_TOGGLED', id: 'g1' });
  s = studioReducer(s, { type: 'COMPARE_SET', position: 60 });
  s = studioReducer(s, { type: 'COMPARE_VIEW_SET', view: 'take' });
  assert.deepEqual([s.screen, s.selectedTakeId, s.takes[0].kept, s.compare], ['running', 'g1', true, { position: 60, view: 'take' }]);
});
test('state 10, running: every input is refused', () => {
  const s = studioReducer(withTake(), { type: 'RUN_STARTED', takeId: 'g2', where: 'local' });
  const refused = [
    { type: 'CLIP_LOADED', clip: clip({ path: 'C:/x.mp4' }) },
    { type: 'CLIP_CLEARED' },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png' } },
    { type: 'PICTURE_REMOVED', slot: 0 },
      { type: 'GREEN_SCREEN_SET', on: true },
    { type: 'SETTINGS_TOGGLED' },
    { type: 'SIZE_SET', size: 1 },
    { type: 'QUALITY_SET', quality: 'draft' },
    { type: 'TRIM_SET', trim: { start: 1, end: 6 } },
    { type: 'RUN_ATTEMPTED' },
    { type: 'RUN_STARTED', takeId: 'g3', where: 'local' },
    { type: 'TAKE_DELETED', id: 'g1', at: 5 },
    { type: 'TRIM_TO_LONGEST_SHOT' },
    { type: 'TRIM_TO_SECONDS', seconds: 5 },
  ];
  for (const event of refused) assert.equal(studioReducer(s, event), s, event.type);
});
test('state 11, takes: a run finishes into a take that carries where and the mode', () => {
  const s = withTake();
  assert.deepEqual(s.takes, [{ id: 'g1', path: 'C:/g1.mp4', where: 'local', mode: 'people', kept: false, clipStart: 0, seconds: 12 }]);
  assert.deepEqual([s.screen, s.run, s.compare.position], ['takes', null, 37]);
});
test('state 11, takes: a new run keeps the inputs', () => {
  let s = studioReducer(loaded(), { type: 'SENTENCE_SET', text: 'the man' });
  s = runAgain(s, 'g1');
  assert.equal(s.inputs.people.sentence, 'the man');
});
test('state 11, takes: a stale finish for another run is ignored', () => {
  const s = studioReducer(loaded(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  assert.equal(studioReducer(s, { type: 'RUN_FINISHED', takeId: 'other', path: 'C:/x.mp4' }), s);
});

// Run outcomes.

test('a failed run with takes goes back to takes with a failed problem', () => {
  const s = [
    { type: 'RUN_STARTED', takeId: 'g2', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g2', code: 'COMFY', message: 'node error', pass: 1 },
  ].reduce(studioReducer, withTake());
  assert.deepEqual([s.screen, s.run, s.problem], ['takes', null, { kind: 'failed', pass: 1, code: 'COMFY', message: 'node error', where: 'local' }]);
});
test('a cancelled run goes back with the inputs kept and no problem', () => {
  let s = studioReducer(loaded(), { type: 'SENTENCE_SET', text: 'the man' });
  s = studioReducer(s, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  s = studioReducer(s, { type: 'RUN_CANCELLED', takeId: 'g1' });
  assert.deepEqual([s.screen, s.run, s.problem, s.inputs.people.sentence], ['loaded', null, null, 'the man']);
  assert.equal(runAgain(withTake(), 'g2').screen, 'takes');
});

// Inputs.

test('a picture fills its slot, removing it leaves a hole', () => {
  let s = [
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/a.png' } },
    { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } },
    ].reduce(studioReducer, loaded());
  s = studioReducer(s, { type: 'PICTURE_REMOVED', slot: 0 });
  assert.deepEqual(s.inputs.people.pictures, [null, { path: 'C:/b.png' }]);
  assert.deepEqual(missingInputs(studioReducer(s, { type: 'SENTENCE_SET', text: 'x' })), ['picture']);
});
test('a picture in the second slot alone leaves a hole before it', () => {
  const s = studioReducer(loaded(), { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } });
  assert.deepEqual(s.inputs.people.pictures, [null, { path: 'C:/b.png' }]);
});
test('a slot the mode does not have is refused', () => {
  const s = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'motion' });
  assert.equal(studioReducer(s, { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } }), s);
  const r = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'restyle' });
  assert.equal(studioReducer(r, { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } }), r);
});
test('a new picture in a slot replaces the one before', () => {
  const s = [
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/a.png' } },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/c.png' } },
  ].reduce(studioReducer, loaded());
  assert.deepEqual(s.inputs.people.pictures.map((p) => p.path), ['C:/c.png']);
});
test('there is no per picture likeness answer any more: the consent at the clip covers pictures', () => {
  const s = studioReducer(loaded(), { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/a.png' } });
  assert.equal('likeness' in s.inputs.people, false);
  assert.equal(studioReducer(s, { type: 'LIKENESS_SET', slot: 0, value: 'madeUp' }), s);
});
test('a saved session with an old likeness answer restores without it', () => {
  const saved = { ...savedTakes(), inputs: { people: { pictures: [], likeness: { 0: 'madeUp' }, sentence: 'the man', greenScreen: false } } };
  const s = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved });
  assert.deepEqual(s.inputs.people, { pictures: [], sentence: 'the man', greenScreen: false, removeBackground: true });
});
test('the sentence is cut at 500 characters', () => {
  const s = studioReducer(loaded(), { type: 'SENTENCE_SET', text: 'a'.repeat(620) });
  assert.equal(s.inputs.people.sentence.length, 500);
});
test('green screen is a Person switch only', () => {
  const s = studioReducer(loaded(), { type: 'GREEN_SCREEN_SET', on: true });
  assert.equal(s.inputs.people.greenScreen, true);
  const things = studioReducer(s, { type: 'MODE_CHANGED', mode: 'things' });
  assert.equal(studioReducer(things, { type: 'GREEN_SCREEN_SET', on: true }), things);
});
test('a new people state removes the background', () => {
  assert.equal(initialStudioState().inputs.people.removeBackground, true);
  assert.equal(loaded().inputs.things.removeBackground, true);
});
test('Remove background is a switch of the modes that remove it, kept per mode', () => {
  const off = studioReducer(loaded(), { type: 'REMOVE_BACKGROUND_SET', on: false });
  assert.equal(off.inputs.people.removeBackground, false);
  assert.equal(off.inputs.things.removeBackground, true, 'the other modes keep their own');
  const on = studioReducer(off, { type: 'REMOVE_BACKGROUND_SET', on: true });
  assert.equal(on.inputs.people.removeBackground, true);
  const motion = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'motion' });
  assert.equal(studioReducer(motion, { type: 'REMOVE_BACKGROUND_SET', on: false }), motion);
  const restyle = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'restyle' });
  assert.equal(studioReducer(restyle, { type: 'REMOVE_BACKGROUND_SET', on: false }), restyle);
});
test('Remove background waits while a run goes', () => {
  const running = studioReducer(loaded(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  assert.equal(studioReducer(running, { type: 'REMOVE_BACKGROUND_SET', on: false }), running);
});
test('a saved session keeps Remove background, and one without the field restores it on', () => {
  const kept = restore({ ...savedTakes(), inputs: { people: { pictures: [], sentence: '', greenScreen: false, removeBackground: false } } });
  assert.equal(kept.inputs.people.removeBackground, false);
  const older = restore({ ...savedTakes(), inputs: { people: { pictures: [], sentence: 'the man', greenScreen: true } } });
  assert.equal(older.inputs.people.removeBackground, true);
  assert.equal(older.inputs.restyle.removeBackground, true);
  assert.equal(older.inputs.motion.removeBackground, true);
});
test('an unknown mode is refused', () => {
  const s = loaded();
  assert.equal(studioReducer(s, { type: 'MODE_CHANGED', mode: 'faces' }), s);
});
test('an unknown event leaves the state as it is', () => {
  const s = loaded();
  assert.equal(studioReducer(s, { type: 'NOPE' }), s);
});

// Trim.

test('the trim is clamped to the mode range', () => {
  const s = studioReducer(loaded({ seconds: 40 }), { type: 'TRIM_SET', trim: { start: 5, end: 39 } });
  assert.deepEqual(s.trim, { start: 5, end: 35 });
});
test('trim to 10 s keeps the start and clears an out of memory problem', () => {
  let s = studioReducer(loaded({ seconds: 40 }), { type: 'TRIM_SET', trim: { start: 3, end: 33 } });
  s = [
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'OOM', message: 'oom', pass: 3 },
    { type: 'TRIM_TO_SECONDS', seconds: 10 },
  ].reduce(studioReducer, s);
  assert.deepEqual([s.trim, s.problem], [{ start: 3, end: 13 }, null]);
});
test('trim to the longest shot leaves a too short problem alone', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip({ seconds: 3, cuts: [1] }) }, { type: 'CONSENT_CONFIRMED' }, { type: 'TRIM_TO_LONGEST_SHOT' });
  assert.equal(s.problem.kind, 'tooShort');
});
test('a clip with cuts stores no problem: the cuts banner is derived from the trim', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip({ cuts: [2, 9] }) });
  assert.equal(s.problem, null);
  assert.equal(s.cutsKept, false);
});
test('keeping the cuts is remembered until the next clip', () => {
  let s = go({ type: 'CLIP_LOADED', clip: clip({ cuts: [2, 9] }) }, { type: 'CONSENT_CONFIRMED' }, { type: 'KEEP_CUTS' });
  assert.equal(s.cutsKept, true);
  s = go({ type: 'CLIP_LOADED', clip: clip({ cuts: [2, 9] }) });
  assert.equal(s.cutsKept, false);
});
test('a restored session drops a stored cuts problem', () => {
  const saved = { ...go({ type: 'CLIP_LOADED', clip: clip({ cuts: [2] }) }, { type: 'CONSENT_CONFIRMED' }), problem: { kind: 'cuts', cuts: [2] } };
  assert.equal(studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved }).problem, null);
});

// Problems.

test('a problem is dismissed, except too short', () => {
  const failed = [
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'COMFY', message: '', pass: 1 },
    { type: 'PROBLEM_DISMISSED' },
  ].reduce(studioReducer, loaded());
  assert.equal(failed.problem, null);
  const short = go({ type: 'CLIP_LOADED', clip: clip({ seconds: 3 }) }, { type: 'CONSENT_CONFIRMED' });
  assert.equal(studioReducer(short, { type: 'PROBLEM_DISMISSED' }), short);
});

// Takes.

test('deleting the selected take selects the last remaining, undo puts it back at its place', () => {
  let s = runAgain(runAgain(withTake('g1'), 'g2'), 'g3');
  s = studioReducer(s, { type: 'TAKE_SELECTED', id: 'g2' });
  s = studioReducer(s, { type: 'TAKE_DELETED', id: 'g2', at: 500 });
  assert.deepEqual([s.screen, s.takes.map((t) => t.id), s.selectedTakeId], ['takes', ['g1', 'g3'], 'g3']);
  assert.deepEqual([s.undo.index, s.undo.at, s.undo.take.id], [1, 500, 'g2']);
  s = studioReducer(s, { type: 'UNDO_DELETE' });
  assert.deepEqual([s.takes.map((t) => t.id), s.selectedTakeId, s.undo], [['g1', 'g2', 'g3'], 'g2', null]);
});
test('deleting a take that is not selected keeps the selection', () => {
  let s = runAgain(withTake('g1'), 'g2');
  s = studioReducer(s, { type: 'TAKE_DELETED', id: 'g1', at: 1 });
  assert.equal(s.selectedTakeId, 'g2');
});
test('a missing take id changes nothing', () => {
  const s = withTake();
  assert.equal(studioReducer(s, { type: 'TAKE_DELETED', id: 'nope', at: 1 }), s);
  assert.equal(studioReducer(s, { type: 'TAKE_SELECTED', id: 'nope' }), s);
  assert.equal(studioReducer(s, { type: 'TAKE_KEPT_TOGGLED', id: 'nope' }), s);
});
test('keep toggles', () => {
  const s = studioReducer(withTake(), { type: 'TAKE_KEPT_TOGGLED', id: 'g1' });
  assert.equal(s.takes[0].kept, true);
  assert.equal(studioReducer(s, { type: 'TAKE_KEPT_TOGGLED', id: 'g1' }).takes[0].kept, false);
});
test('undo expires, and a timer from an older delete does not clear a newer undo', () => {
  let s = runAgain(withTake('g1'), 'g2');
  s = studioReducer(s, { type: 'TAKE_DELETED', id: 'g1', at: 100 });
  s = studioReducer(s, { type: 'TAKE_DELETED', id: 'g2', at: 200 });
  assert.equal(studioReducer(s, { type: 'UNDO_EXPIRED', at: 100 }), s);
  assert.equal(studioReducer(s, { type: 'UNDO_EXPIRED', at: 200 }).undo, null);
  assert.equal(studioReducer(s, { type: 'UNDO_EXPIRED' }).undo, null);
});
test('undo without a deleted take changes nothing', () => {
  const s = withTake();
  assert.equal(studioReducer(s, { type: 'UNDO_DELETE' }), s);
});
test('undo during a run puts the take back and keeps running', () => {
  let s = studioReducer(withTake(), { type: 'TAKE_DELETED', id: 'g1', at: 1 });
  s = studioReducer(s, { type: 'RUN_STARTED', takeId: 'g2', where: 'local' });
  s = studioReducer(s, { type: 'UNDO_DELETE' });
  assert.deepEqual([s.screen, s.takes.length], ['running', 1]);
});

// Compare.

test('compare position stays in 0..100 and the view is slider or take', () => {
  const s = withTake();
  assert.equal(studioReducer(s, { type: 'COMPARE_SET', position: 140 }).compare.position, 100);
  assert.equal(studioReducer(s, { type: 'COMPARE_SET', position: -3 }).compare.position, 0);
  assert.equal(studioReducer(s, { type: 'COMPARE_VIEW_SET', view: 'grid' }), s);
});

// Session.

test('a version 1 session is restored, without undo and attempted', () => {
  const saved = { ...withTake(), undo: { take: {}, index: 0, at: 1 }, attempted: true };
  const s = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved });
  assert.deepEqual([s.screen, s.takes.length, s.undo, s.attempted], ['takes', 1, null, false]);
});
test('a session with an unknown mode or no object is ignored', () => {
  const init = initialStudioState();
  assert.equal(studioReducer(init, { type: 'SESSION_RESTORED', state: { v: 1, mode: 'faces' } }), init);
  assert.equal(studioReducer(init, { type: 'SESSION_RESTORED', state: null }), init);
});

// Fix round 1.

test('a too short clip never starts a run', () => {
  const s = loaded({ seconds: 3 });
  assert.equal(studioReducer(s, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' }), s);
  const noProblem = { ...s, problem: null };
  assert.equal(studioReducer(noProblem, { type: 'RUN_STARTED', takeId: 'g1', where: 'local' }), noProblem);
});
test('trim to 10 s near the clip end moves the start back to keep 10 s', () => {
  let s = studioReducer(loaded({ seconds: 30 }), { type: 'TRIM_SET', trim: { start: 25, end: 30 } });
  assert.deepEqual(s.trim, { start: 25, end: 30 });
  s = studioReducer(s, { type: 'TRIM_TO_SECONDS', seconds: 10 });
  assert.deepEqual(s.trim, { start: 20, end: 30 });
});
test('trim to 10 s on a clip shorter than that keeps the whole clip', () => {
  const s = studioReducer(loaded({ seconds: 8 }), { type: 'TRIM_TO_SECONDS', seconds: 10 });
  assert.deepEqual(s.trim, { start: 0, end: 8 });
});

const restore = (saved, from = initialStudioState()) => studioReducer(from, { type: 'SESSION_RESTORED', state: saved });
const savedTakes = () => ({ ...withTake(), undo: null, attempted: false });

test('a restored running session stays running and can be cancelled', () => {
  const saved = { ...loaded(), screen: 'running', run: { takeId: 'g1', where: 'local' } };
  let s = restore(saved);
  assert.deepEqual([s.screen, s.run], ['running', { takeId: 'g1', where: 'local', clipStart: 0 }]);
  s = studioReducer(s, { type: 'RUN_CANCELLED', takeId: 'g1' });
  assert.deepEqual([s.screen, s.run], ['loaded', null]);
});
test('a restore with inputs for one mode fills the other modes, and switching mode still works', () => {
  const saved = { ...savedTakes(), inputs: { people: { pictures: [], sentence: 'the man', greenScreen: false } } };
  let s = restore(saved);
  assert.deepEqual(s.inputs.things, { pictures: [], sentence: '', greenScreen: false, removeBackground: true });
  assert.equal(s.inputs.people.sentence, 'the man');
  s = studioReducer(s, { type: 'MODE_CHANGED', mode: 'things' });
  assert.deepEqual(missingInputs(s), ['picture', 'sentence']);
  assert.equal(studioReducer(s, { type: 'SENTENCE_SET', text: 'x' }).inputs.things.sentence, 'x');
});
test('a restore with a mode missing fields fills them from the empty mode', () => {
  const saved = { ...savedTakes(), inputs: { people: { sentence: 'the man' } } };
  const s = restore(saved);
  assert.deepEqual(s.inputs.people, { pictures: [], sentence: 'the man', greenScreen: false, removeBackground: true });
  assert.deepEqual(missingInputs(s), ['picture']);
});
test('a restore with fields of the wrong type takes the empty values for them', () => {
  const saved = { ...savedTakes(), inputs: { people: { pictures: 'x', sentence: 5, greenScreen: 'yes', removeBackground: 'no' } } };
  const s = restore(saved);
  assert.deepEqual(s.inputs.people, { pictures: [], sentence: '', greenScreen: false, removeBackground: true });
});
test('a restore drops takes that are not { id, path }', () => {
  const saved = { ...savedTakes(), takes: [{ id: 'g1', path: 'C:/g1.mp4', where: 'local', mode: 'people', kept: true }, null, { id: 'g2' }, 'g3'] };
  const s = restore(saved);
  assert.deepEqual(s.takes.map((t) => t.id), ['g1']);
  assert.doesNotThrow(() => studioReducer(s, { type: 'TAKE_DELETED', id: 'g1', at: 1 }));
});
test('a restore whose takes are not a list is refused', () => {
  const init = initialStudioState();
  assert.equal(restore({ ...savedTakes(), takes: null }, init), init);
});
test('a restore with an unknown screen is refused', () => {
  const init = initialStudioState();
  assert.equal(restore({ ...savedTakes(), screen: 'settings' }, init), init);
});
test('a restore needs the clip and the trim together', () => {
  const init = initialStudioState();
  assert.equal(restore({ ...savedTakes(), trim: null }, init), init);
  assert.equal(restore({ ...savedTakes(), clip: null }, init), init);
  const empty = restore({ ...initialStudioState(), mode: 'things' }, init);
  assert.deepEqual([empty.screen, empty.mode, empty.clip, empty.trim], ['empty', 'things', null, null]);
});
test('a restored running session without its run is refused, since nothing could end it', () => {
  const init = initialStudioState();
  assert.equal(restore({ ...loaded(), screen: 'running', run: null }, init), init);
  assert.equal(restore({ ...loaded(), screen: 'running', run: { where: 'local' } }, init), init);
});

// Where the take starts in the source clip (Task 11 fix round 1): the compare view
// plays the before side from there.

test('a run started at a trim start keeps that start, and its take carries it', () => {
  let s = studioReducer(loaded(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local', clipStart: 3.5 });
  assert.equal(s.run.clipStart, 3.5);
  s = studioReducer(s, { type: 'RUN_FINISHED', takeId: 'g1', path: 'C:/g1.mp4' });
  assert.equal(s.takes[0].clipStart, 3.5);
});
test('a run started without a start begins at 0', () => {
  const s = studioReducer(loaded(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local', clipStart: 'x' });
  assert.equal(s.run.clipStart, 0);
});
test('a restored session keeps each take start, and gives 0 where none was saved', () => {
  const saved = withTake();
  saved.takes = [{ ...saved.takes[0], clipStart: 2 }, { id: 'g2', path: 'C:/g2.mp4', where: 'local', mode: 'people', kept: false }];
  const s = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved });
  assert.deepEqual(s.takes.map((t) => t.clipStart), [2, 0]);
});
test('a restored running session keeps the run start, 0 when missing', () => {
  const running = studioReducer(loaded(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local', clipStart: 4 });
  assert.equal(studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: running }).run.clipStart, 4);
  const old = { ...running, run: { takeId: 'g1', where: 'local' } };
  assert.equal(studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: old }).run.clipStart, 0);
});

test('a session saved before snapping existed restores with snapping on', () => {
  const saved = { ...loaded(), settings: { open: false, size: null, quality: null } };
  const s = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved });
  assert.equal(s.settings.snap, true);
});

test('choosing a size clears an out of memory problem and leaves other problems alone', () => {
  const oom = [
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'OOM', message: '', pass: 1 },
  ].reduce(studioReducer, loaded());
  assert.equal(studioReducer(oom, { type: 'SIZE_SET', size: 0 }).problem, null);
  const failed = [
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'COMFY', message: '', pass: 1 },
  ].reduce(studioReducer, loaded());
  assert.equal(studioReducer(failed, { type: 'SIZE_SET', size: 0 }).problem.kind, 'failed');
});

test('a failed run stores the run part count, so a later trim edit cannot change it', () => {
  let s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'RUN_STARTED', takeId: 'g1', where: 'local', passes: 3 },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'FAILED', message: 'x', pass: 2 });
  assert.equal(s.problem.passes, 3);
  s = studioReducer(s, { type: 'TRIM_SET', trim: { start: 0, end: 4 } });
  assert.equal(s.problem?.passes ?? 3, 3);
});
test('snapping starts on and the snap switch turns it off and on again', () => {
  assert.equal(loaded().settings.snap, true);
  const off = studioReducer(loaded(), { type: 'SNAP_TOGGLED' });
  assert.equal(off.settings.snap, false);
  assert.equal(studioReducer(off, { type: 'SNAP_TOGGLED' }).settings.snap, true);
});
test('a session saved with snapping off restores with it off', () => {
  const saved = { ...loaded(), settings: { open: false, size: null, quality: null, snap: false } };
  assert.equal(studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved }).settings.snap, false);
});
test('a session saved with a snap value that is not true or false restores with snapping on', () => {
  const saved = { ...loaded(), settings: { open: false, size: null, quality: null, snap: 'yes' } };
  assert.equal(studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved }).settings.snap, true);
});
test('the snap switch waits while a run goes', () => {
  const running = studioReducer(loaded(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  assert.equal(studioReducer(running, { type: 'SNAP_TOGGLED' }).settings.snap, true);
});
test('a different clip clears the sentences that name something in the clip, and keeps the pictures', () => {
  const pic = { path: 'C:/kade.png' };
  let s = go({ type: 'CLIP_LOADED', clip: clip({ seconds: 25 }) }, { type: 'CONSENT_CONFIRMED' },
    { type: 'PICTURE_SET', slot: 0, picture: pic }, { type: 'SENTENCE_SET', text: 'woman running' },
    { type: 'MODE_CHANGED', mode: 'things' }, { type: 'SENTENCE_SET', text: 'the white mug becomes this can' },
    { type: 'MODE_CHANGED', mode: 'motion' }, { type: 'SENTENCE_SET', text: 'walks through a snowy forest' },
    { type: 'MODE_CHANGED', mode: 'restyle' }, { type: 'SENTENCE_SET', text: 'anime style' },
    { type: 'MODE_CHANGED', mode: 'people' });
  s = studioReducer(s, { type: 'CLIP_LOADED', clip: clip({ path: 'C:/other.mp4' }) });
  assert.equal(s.inputs.people.sentence, '');
  assert.equal(s.inputs.things.sentence, '');
  assert.equal(s.inputs.motion.sentence, 'walks through a snowy forest', 'where they are does not name the clip');
  assert.equal(s.inputs.restyle.sentence, 'anime style', 'nor does the restyled scene');
  assert.deepEqual(s.inputs.people.pictures, [pic]);
});
test('the same clip loaded again keeps the sentences', () => {
  let s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' }, { type: 'SENTENCE_SET', text: 'woman running' });
  s = studioReducer(s, { type: 'CLIP_LOADED', clip: clip() });
  assert.equal(s.inputs.people.sentence, 'woman running');
});

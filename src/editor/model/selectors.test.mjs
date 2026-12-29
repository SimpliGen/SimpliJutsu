import test from 'node:test';
import assert from 'node:assert/strict';
import { initialStudioState, studioReducer } from './studioReducer.mjs';
import { cutsInSelection, stageProblem, attentionKeys, canRun, missingInputs, reasonLine, stepStates, runInputFor, sessionToSave, offersCloud, runAgainPlan, recipeWait } from './selectors.mjs';

const clip = (over = {}) => ({ path: 'C:/c.mp4', name: 'c.mp4', seconds: 12, width: 1920, height: 1080, hasAudio: true, cuts: [], ...over });
const go = (...events) => events.reduce(studioReducer, initialStudioState());
const loaded = (over = {}) => go({ type: 'CLIP_LOADED', clip: clip(over) }, { type: 'CONSENT_CONFIRMED' });
const ready = (s = loaded()) => [
  { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png', name: 'p.png' } },
  { type: 'SENTENCE_SET', text: '  the man in the green cap  ' },
].reduce(studioReducer, s);

const recipe = (over = {}) => ({
  mode: 'people',
  id: 'simplijutsu:swap-person',
  name: 'Swap a Person',
  range: { min: 4, max: 30 },
  slots: [],
  sizes: [{ index: 0, label: '720p' }, { index: 1, label: '1080p' }],
  defaultSize: 0,
  qualities: [{ id: 'draft' }, { id: 'full', default: true }],
  credit: 'Made with MiniMax H3',
  sound: 'kept',
  passesFor: (seconds) => Math.ceil(seconds / 5),
  ...over,
});

// missingInputs

test('missing: an empty loaded mode misses the picture and the sentence', () => {
  assert.deepEqual(missingInputs(loaded()), ['picture', 'sentence']);
});
test('missing: a sentence of spaces is still missing', () => {
  const s = studioReducer(loaded(), { type: 'SENTENCE_SET', text: '   ' });
  assert.deepEqual(missingInputs(s), ['picture', 'sentence']);
});
test('missing: the optional second view alone does not fill the required slot', () => {
  const s = [
    { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } },
    { type: 'SENTENCE_SET', text: 'the man' },
  ].reduce(studioReducer, loaded());
  assert.deepEqual(missingInputs(s), ['picture']);
});
test('missing: a picture of a person asks nothing more, the consent at the clip covers it', () => {
  const s = studioReducer(ready(), { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } });
  assert.deepEqual(missingInputs(s), []);
  assert.equal(canRun(s), true);
});
test('missing: Motion needs only its character picture and where they are', () => {
  const s = [
    { type: 'MODE_CHANGED', mode: 'motion' },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/r.png' } },
    { type: 'SENTENCE_SET', text: 'in a basement with graffiti walls' },
  ].reduce(studioReducer, loaded());
  assert.deepEqual(missingInputs(s), []);
});

// canRun

test('canRun: only on loaded or takes with nothing missing', () => {
  assert.equal(canRun(initialStudioState()), false);
  assert.equal(canRun(ready()), true);
  const consent = ready(go({ type: 'CLIP_LOADED', clip: clip() }));
  assert.equal(canRun(consent), false);
  const running = studioReducer(ready(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  assert.equal(canRun(running), false);
  const takes = studioReducer(running, { type: 'RUN_FINISHED', takeId: 'g1', path: 'C:/o.mp4' });
  assert.equal(canRun(takes), true);
});
test('canRun: a cuts problem does not block the run', () => {
  assert.equal(canRun(ready(loaded({ cuts: [3] }))), true);
});
test('canRun: a too short clip never runs, even with everything filled', () => {
  assert.equal(canRun(ready(loaded({ seconds: 3 }))), false);
});

// reasonLine

test('reason: none when the run can start', () => {
  assert.equal(reasonLine(ready()), null);
});
test('reason: each reason in order, quiet until a run was attempted', () => {
  assert.deepEqual(reasonLine(initialStudioState()), { tone: 'quiet', key: 'reason.addClip' });
  assert.deepEqual(reasonLine(go({ type: 'CLIP_LOADED', clip: clip() })), { tone: 'quiet', key: 'reason.consent' });
  assert.deepEqual(reasonLine(ready(loaded({ seconds: 3 }))), { tone: 'quiet', key: 'reason.tooShort' });
  assert.deepEqual(reasonLine(loaded()), { tone: 'quiet', key: 'modes.people.missingPicture' });
  const pictured = studioReducer(loaded(), { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png' } });
  assert.deepEqual(reasonLine(pictured), { tone: 'quiet', key: 'modes.people.missingSentence' });
  const running = studioReducer(ready(), { type: 'RUN_STARTED', takeId: 'g1', where: 'local' });
  assert.deepEqual(reasonLine(running), { tone: 'quiet', key: 'reason.running' });
});
test('reason: an attempted run turns the line amber', () => {
  const s = studioReducer(loaded(), { type: 'RUN_ATTEMPTED' });
  assert.deepEqual(reasonLine(s), { tone: 'warn', key: 'modes.people.missingPicture' });
});

// runInputFor

test('run input: the people run carries the clip, filled pictures, trimmed sentence and green screen', () => {
  let s = ready(loaded({ seconds: 25.6 }));
  s = [
    { type: 'TRIM_SET', trim: { start: 1.5, end: 13.9 } },
    { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/back.png', name: 'back.png', characterId: 'ch-7' } },
    { type: 'GREEN_SCREEN_SET', on: true },
  ].reduce(studioReducer, s);
  assert.deepEqual(runInputFor(s, recipe()), {
    mode: 'people',
    recipeId: 'simplijutsu:swap-person',
    clip: { path: 'C:/c.mp4', start: 1.5, seconds: 297 / 24, width: 1920, height: 1080, hasAudio: true },
    pictures: [{ path: 'C:/p.png' }, { path: 'C:/back.png', characterId: 'ch-7' }],
    sentence: 'the man in the green cap',
    switches: { greenScreen: true },
    removeBackground: true,
    size: 0,
    quality: 'full',
    seed: null,
  });
});
test('run input: a hole in the slots is skipped, so pictures are only the filled ones', () => {
  const s = [
    { type: 'PICTURE_SET', slot: 1, picture: { path: 'C:/b.png' } },
    { type: 'PICTURE_REMOVED', slot: 0 },
  ].reduce(studioReducer, ready());
  assert.deepEqual(runInputFor(s, recipe()).pictures, [{ path: 'C:/b.png' }]);
});
test('run input: a mode without green screen carries no switches', () => {
  const s = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'things' });
  assert.deepEqual(runInputFor(s, recipe({ mode: 'things', id: 'simplijutsu:swap-thing' })).switches, {});
});
test('run input: people and things remove the background by default, and not once it is switched off', () => {
  assert.equal(runInputFor(ready(), recipe()).removeBackground, true);
  const off = studioReducer(ready(), { type: 'REMOVE_BACKGROUND_SET', on: false });
  assert.equal(runInputFor(off, recipe()).removeBackground, false);
  const things = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'things' });
  assert.equal(runInputFor(things, recipe({ mode: 'things', id: 'simplijutsu:swap-thing' })).removeBackground, true);
});
test('run input: motion never removes the background', () => {
  const motion = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'motion' });
  const input = runInputFor(motion, recipe({ mode: 'motion', id: 'simplijutsu:motion' }));
  assert.equal(input.removeBackground, false);
  const restored = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: { ...motion, inputs: { motion: { removeBackground: true } } } });
  assert.equal(runInputFor(restored, recipe({ mode: 'motion', id: 'simplijutsu:motion' })).removeBackground, false);
});
test('run input: Remove background is never a preset switch', () => {
  for (const mode of ['people', 'things', 'restyle', 'motion']) {
    const s = studioReducer(loaded(), { type: 'MODE_CHANGED', mode });
    assert.equal('removeBackground' in runInputFor(s, recipe({ mode })).switches, false, mode);
  }
});
test('run input: chosen size and quality win, and fall back when the recipe does not offer them', () => {
  const s = go({ type: 'CLIP_LOADED', clip: clip() }, { type: 'CONSENT_CONFIRMED' },
    { type: 'SIZE_SET', size: 1 }, { type: 'QUALITY_SET', quality: 'draft' });
  assert.deepEqual([runInputFor(s, recipe()).size, runInputFor(s, recipe()).quality], [1, 'draft']);
  const odd = [{ type: 'SIZE_SET', size: 5 }, { type: 'QUALITY_SET', quality: 'ultra' }].reduce(studioReducer, s);
  assert.deepEqual([runInputFor(odd, recipe()).size, runInputFor(odd, recipe()).quality], [0, 'full']);
});
test('run input: no qualities means quality null; no default quality takes none', () => {
  const s = loaded();
  assert.equal(runInputFor(s, recipe({ qualities: null })).quality, null);
  assert.equal(runInputFor(s, recipe({ qualities: [{ id: 'a' }, { id: 'b' }] })).quality, null);
});
test('run input: Motion runs the selection to the frame inside its range', () => {
  const s = [
    { type: 'MODE_CHANGED', mode: 'motion' },
    { type: 'TRIM_SET', trim: { start: 0.3, end: 7.2 } },
  ].reduce(studioReducer, loaded());
  assert.deepEqual(runInputFor(s, recipe({ mode: 'motion', id: 'simplijutsu:motion', range: { min: 4, max: 30 } })).clip,
    { path: 'C:/c.mp4', start: 0.3, seconds: 165 / 24, width: 1920, height: 1080, hasAudio: true });
});

// sessionToSave

test('session: drops undo and attempted and keeps the rest', () => {
  let s = ready();
  s = [
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FINISHED', takeId: 'g1', path: 'C:/o.mp4' },
    { type: 'RUN_ATTEMPTED' },
    { type: 'TAKE_DELETED', id: 'g1', at: 9 },
  ].reduce(studioReducer, s);
  const saved = sessionToSave(s);
  assert.equal('undo' in saved, false);
  assert.equal('attempted' in saved, false);
  assert.equal(saved.v, 1);
  assert.equal(saved.inputs.people.sentence, s.inputs.people.sentence);
  const back = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: saved });
  assert.deepEqual([back.screen, back.undo, back.attempted], ['loaded', null, false]);
});

test('cloud way out: only when the recipe offers Cloud and the host has a cloud slot', () => {
  assert.equal(offersCloud({ cloud: true }, true), true);
  assert.equal(offersCloud({ cloud: false }, true), false);
  assert.equal(offersCloud({ cloud: true }, false), false);
  assert.equal(offersCloud(null, true), false);
});

test('run again: a local take starts at once when the models are ready, else goes to the local button', () => {
  assert.deepEqual(runAgainPlan({ where: 'local' }, { ready: true, cloud: true }, true), { start: true, where: 'local' });
  assert.deepEqual(runAgainPlan({ where: 'local' }, { ready: false, cloud: true }, true), { start: false, where: 'local' });
});

test('run again: a cloud take always goes to the cloud button, where the price is seen', () => {
  assert.deepEqual(runAgainPlan({ where: 'cloud' }, { ready: true, cloud: true }, true), { start: false, where: 'cloud' });
  // No cloud way: it runs here like a local take.
  assert.deepEqual(runAgainPlan({ where: 'cloud' }, { ready: true, cloud: false }, true), { start: true, where: 'local' });
  assert.deepEqual(runAgainPlan({ where: 'cloud' }, { ready: false, cloud: true }, false), { start: false, where: 'local' });
});

// A who that names nobody (Raynold's run, 2026-12-11: "people" swapped nobody,
// "the woman with the headphones" swapped her).

const withSentence = (text, s = loaded()) => [
  { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png', name: 'p.png' } },
  { type: 'SENTENCE_SET', text },
].reduce(studioReducer, s);

test('missing: a person swap whose who names nobody still misses the sentence', () => {
  for (const text of ['people', 'People.', ' the person ', 'someone', 'them', 'a person', 'everyone', 'the people']) {
    assert.deepEqual(missingInputs(withSentence(text)), ['sentence'], text);
  }
});
test('missing: a who that points at one person is enough, short or long', () => {
  for (const text of ['the man', 'the woman with the headphones', 'the person on the left', 'Anna']) {
    assert.deepEqual(missingInputs(withSentence(text)), [], text);
  }
});
test('reason: a who that names nobody asks to describe the person', () => {
  assert.deepEqual(reasonLine(withSentence('people')), { tone: 'quiet', key: 'reason.describeWho' });
});
test('missing: the vague words only count in Swap a Person', () => {
  const things = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'things' });
  const s = [
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png', name: 'p.png' } },
    { type: 'SENTENCE_SET', text: 'someone' },
  ].reduce(studioReducer, things);
  assert.deepEqual(missingInputs(s), []);
});

test('reason: the missing picture and sentence are named per mode', () => {
  for (const mode of ['people', 'things', 'restyle', 'motion']) {
    const s = studioReducer(loaded(), { type: 'MODE_CHANGED', mode });
    assert.equal(reasonLine(s).key, `modes.${mode}.missingPicture`);
    const withPic = studioReducer(s, { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png' } });
    assert.equal(reasonLine(withPic).key, `modes.${mode}.missingSentence`);
  }
});

// stepStates

const pic = { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/p.png' } };
test('steps: no clip means both to do', () => {
  assert.deepEqual(stepStates(initialStudioState()), { pictures: 'todo', sentence: 'todo' });
});
test('steps: a loaded clip makes pictures next, sentence to do', () => {
  assert.deepEqual(stepStates(loaded()), { pictures: 'next', sentence: 'todo' });
});
test('steps: a picture alone makes pictures done, sentence next', () => {
  const s = studioReducer(loaded(), pic);
  assert.deepEqual(stepStates(s), { pictures: 'done', sentence: 'next' });
  assert.deepEqual(stepStates(studioReducer(s, { type: 'RUN_ATTEMPTED' })), { pictures: 'done', sentence: 'attention' });
});
test('steps: tried with nothing makes both attention', () => {
  assert.deepEqual(stepStates(studioReducer(loaded(), { type: 'RUN_ATTEMPTED' })), { pictures: 'attention', sentence: 'attention' });
});
test('steps: a vague sentence is not done', () => {
  const s = [pic, { type: 'SENTENCE_SET', text: 'people' }].reduce(studioReducer, loaded());
  assert.deepEqual(stepStates(s), { pictures: 'done', sentence: 'next' });
});
test('steps: all done', () => {
  assert.deepEqual(stepStates(ready()), { pictures: 'done', sentence: 'done' });
});
test('steps: sentence first leaves pictures next and the sentence done', () => {
  const s = studioReducer(loaded(), { type: 'SENTENCE_SET', text: 'the man in green' });
  assert.deepEqual(stepStates(s), { pictures: 'next', sentence: 'done' });
});

test('attentionKeys names the message of each step that is missing something', () => {
  assert.deepEqual(attentionKeys(loaded()), { picture: 'modes.people.missingPicture', sentence: 'modes.people.missingSentence' });
  assert.deepEqual(attentionKeys(ready()), { picture: null, sentence: null });
  const vague = [pic, { type: 'SENTENCE_SET', text: 'people' }].reduce(studioReducer, loaded());
  assert.deepEqual(attentionKeys(vague), { picture: null, sentence: 'reason.describeWho' });
  assert.equal(reasonLine(studioReducer(vague, { type: 'RUN_ATTEMPTED' })).key, 'reason.describeWho');
});

// cutsInSelection and stageProblem: one count for the clip bar and the cuts banner.

const withTrim = (cuts, start, end) => studioReducer(loaded({ cuts, seconds: 40 }), { type: 'TRIM_SET', trim: { start, end } });

test('cutsInSelection counts only the cuts inside the trim', () => {
  assert.equal(cutsInSelection(withTrim([20], 0, 10)), 0);
  assert.equal(cutsInSelection(withTrim([5, 20], 0, 10)), 1);
  assert.equal(cutsInSelection(withTrim([5, 8], 0, 10)), 2);
  assert.equal(cutsInSelection(initialStudioState()), 0);
});

test('stageProblem: a cut outside the trim gives no banner, moving the trim over it shows one with the same count', () => {
  const outside = withTrim([20], 0, 10);
  assert.equal(stageProblem(outside), null);
  const over = studioReducer(outside, { type: 'TRIM_SET', trim: { start: 15, end: 25 } });
  assert.deepEqual(stageProblem(over), { kind: 'cuts', count: cutsInSelection(over) });
  assert.equal(cutsInSelection(over), 1);
  assert.equal(stageProblem(studioReducer(over, { type: 'TRIM_SET', trim: { start: 0, end: 10 } })), null);
});

test('stageProblem: Keep the cuts hides the banner, a run problem comes first, and only the loaded screen shows it', () => {
  const over = withTrim([5], 0, 10);
  assert.equal(stageProblem(studioReducer(over, { type: 'KEEP_CUTS' })), null);
  const failed = [
    { type: 'RUN_STARTED', takeId: 'g1', where: 'local' },
    { type: 'RUN_FAILED', takeId: 'g1', code: 'COMFY', message: '', pass: 1 },
  ].reduce(studioReducer, over);
  assert.equal(stageProblem(failed).kind, 'failed');
  assert.equal(stageProblem(studioReducer(over, { type: 'RUN_STARTED', takeId: 'g2', where: 'local' })), null);
});

test('canRun: a cut in the selection does not block the run', () => {
  assert.equal(canRun(ready(withTrim([5], 0, 10))), true);
});

// recipeWait
test('recipeWait: no recipe yet is the studio getting ready, a recipe still checking its models says so', () => {
  assert.equal(recipeWait(null, 'loading'), 'reason.loadingRecipes');
  assert.equal(recipeWait(null, 'ready'), 'reason.loadingRecipes');
  assert.equal(recipeWait(null, 'error'), 'reason.noRecipe');
  assert.equal(recipeWait(null, 'missing'), 'reason.noRecipe');
  assert.equal(recipeWait({ id: 'p', ready: false, checking: true }, 'ready'), 'reason.checkingModels');
  assert.equal(recipeWait({ id: 'p', ready: false, checking: false }, 'ready'), null, 'not installed is the install button, not a wait');
  assert.equal(recipeWait({ id: 'p', ready: true, checking: false }, 'ready'), null);
  assert.equal(recipeWait({ id: 'p', ready: true }, 'ready'), null, 'a host that never says checking is never waited on');
});

// Restyle a Clip: one look picture and the finished scene.
test('missing: Restyle needs only its look picture and the scene', () => {
  const s = [
    { type: 'MODE_CHANGED', mode: 'restyle' },
    { type: 'PICTURE_SET', slot: 0, picture: { path: 'C:/r.png' } },
    { type: 'SENTENCE_SET', text: 'anime style' },
  ].reduce(studioReducer, loaded());
  assert.deepEqual(missingInputs(s), []);
});
test('run input: restyle never removes the background', () => {
  const restyle = studioReducer(loaded(), { type: 'MODE_CHANGED', mode: 'restyle' });
  assert.equal(runInputFor(restyle, recipe({ mode: 'restyle', id: 'simplijutsu:restyle' })).removeBackground, false);
  const restored = studioReducer(initialStudioState(), { type: 'SESSION_RESTORED', state: { ...restyle, inputs: { restyle: { removeBackground: true } } } });
  assert.equal(runInputFor(restored, recipe({ mode: 'restyle', id: 'simplijutsu:restyle' })).removeBackground, false);
});
test('run input: Restyle runs whole seconds inside its 10 s range', () => {
  const s = [
    { type: 'MODE_CHANGED', mode: 'restyle' },
    { type: 'TRIM_SET', trim: { start: 0.3, end: 7.2 } },
  ].reduce(studioReducer, loaded());
  assert.deepEqual(runInputFor(s, recipe({ mode: 'restyle', id: 'simplijutsu:restyle', range: { min: 4, max: 10 } })).clip,
    { path: 'C:/c.mp4', start: 0.3, seconds: 6, width: 1920, height: 1080, hasAudio: true });
});

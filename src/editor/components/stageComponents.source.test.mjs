import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const src = (name) => readFileSync(join(dir, name), 'utf8');

test('PassProgress has a lost state and an optional time left, no cancel when lost', () => {
  const s = src('PassProgress.jsx');
  assert.match(s, /status === 'lost'/);
  assert.match(s, /progress\.lost/);
  assert.match(s, /SimpliJutsu lost track of this run/);
  assert.match(s, /leftMs/);
  assert.match(s, /progress\.left/);
  assert.match(s, /formatMinutes/);
});

test('ConsentDialog restores focus and pulls stray focus back to the checkbox', () => {
  const s = src('ConsentDialog.jsx');
  assert.match(s, /document\.activeElement/);
  assert.match(s, /focusin/);
  assert.match(s, /previous\??\.focus|opener\??\.focus/);
});

test('ClipBar joins its meta with a comma and no space before it', () => {
  const s = src('ClipBar.jsx');
  assert.doesNotMatch(s, / , /);
});

test('ClipDropZone ignores dragleave into children', () => {
  assert.match(src('ClipDropZone.jsx'), /currentTarget\.contains\(e\.relatedTarget\)/);
});

test('UndoToast pauses on hover and focus', () => {
  const s = src('UndoToast.jsx');
  assert.match(s, /onMouseEnter/);
  assert.match(s, /onFocus/);
  assert.match(s, /onMouseLeave/);
  assert.match(s, /onBlur/);
});

test('TakeCard kept star is an image with a label', () => {
  assert.match(src('TakeCard.jsx'), /role="img"/);
});

test('CompareView plays the before side from the take start in the source clip', () => {
  const s = src('CompareView.jsx');
  assert.match(s, /beforeStart/);
  assert.match(s, /const offset = .*beforeStart/);
  assert.match(s, /beforeTarget\(a\.currentTime, offset, b\.duration\)/);
  assert.match(s, /onLoadedMetadata/);
});

test('TakeCard shows the take itself when there is no thumbnail', () => {
  const s = src('TakeCard.jsx');
  assert.match(s, /<video/);
  assert.match(s, /preload="metadata"/);
  assert.match(s, /videoUrl/);
});

test('PassProgress copy has no "pass", not even in a placeholder', () => {
  const s = src('PassProgress.jsx');
  assert.doesNotMatch(s, /\{\{pass/);
  assert.match(s, /Part \{\{part\}\} of \{\{parts\}\}/);
});

test('TrimTimeline snaps a drag unless snapping is off or Alt is held, and has a snap switch', () => {
  const s = src('TrimTimeline.jsx');
  assert.match(s, /const snapping = snap && !e\.altKey;/);
  assert.match(s, /snapping\s*\? snapDrag\(/);
  assert.match(s, /aria-pressed=\{snap\}/);
  assert.match(s, /onClick=\{onSnapToggle\}/);
  const stage = readFileSync(join(dir, '..', 'screen', 'Stage.jsx'), 'utf8');
  assert.match(stage, /snap=\{state\.settings\.snap\}/);
  assert.match(stage, /onSnapToggle=\{\(\) => dispatch\(\{ type: 'SNAP_TOGGLED' \}\)\}/);
  assert.match(s, /Hold Alt to drag freely/);
});

test('TrimTimeline moves the whole selection, shows the frame under a dragged edge and scrubs from the ruler', () => {
  const s = src('TrimTimeline.jsx');
  assert.match(s, /slideTrim\(drag\.trim0, delta, length/);
  assert.match(s, /seek\(drag\.kind === 'start' \? next\.start : next\.end\)/);
  assert.match(s, /className="sj-trim__track"[^>]*onPointerDown=\{begin\('scrub'\)\}/);
  assert.match(s, /addEventListener\('wheel', onWheel, \{ passive: false \}\)/);
  assert.match(s, /if \(time >= trim\.end - 0\.04/);
  const stage = readFileSync(join(dir, '..', 'screen', 'Stage.jsx'), 'utf8');
  assert.match(stage, /ref=\{videoRef\}/);
  assert.match(stage, /host\.clipStrip\(path/);
});

test('the trim panel says part, never pass, and the locked note shows only while a run goes', () => {
  const s = src('TrimTimeline.jsx');
  assert.match(s, /Part {{part}}/);
  assert.doesNotMatch(s, /t\('trim\.[a-zA-Z]+', '[^']*\bpass/i);
  assert.match(s, /\{running \? \(\s*<span className="sj-trim__locknote"/);
  const stage = readFileSync(join(dir, '..', 'screen', 'Stage.jsx'), 'utf8');
  assert.match(stage, /running={running}/);
});

test('the clip player has no native controls, and Stage hands the switch to the player', () => {
  const stage = readFileSync(join(dir, '..', 'screen', 'Stage.jsx'), 'utf8');
  assert.doesNotMatch(stage, /controls=\{/);
  assert.match(stage, /<PlayerControls /);
  assert.match(stage, /toolbar=\{<CompareToggle/);
  const takebar = stage.slice(stage.indexOf('sj-stage__takebar'));
  assert.doesNotMatch(takebar.slice(0, takebar.indexOf('<TakesStrip')), /CompareToggle/);
  assert.equal((stage.match(/progress\.cancel|Cancel run/g) || []).length, 0, 'Cancel lives on the running card only');
});

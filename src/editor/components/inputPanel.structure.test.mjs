import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const css = read('../editor.css');
const fold = read('./SettingsFold.jsx');
const slot = read('./PictureSlot.jsx');
const sentence = read('./SentenceField.jsx');
const modeSwitch = read('./ModeSwitch.jsx');
const modeCards = read('./ModeCards.jsx');
const stepHeader = read('./StepHeader.jsx');
const panelSource = read('../screen/InputPanel.jsx');

test('the cleanup design tokens are declared once, in the token block', () => {
  const expected = {
    '--gj-overlay-button': '#2a2d35',
    '--gj-accent-fill': '#8b5cf6',
    '--gj-segment-hover': '#16181d',
    '--gj-main-gradient': 'linear-gradient(90deg, #7c3aed, #0e7490)',
    '--gj-main-hover': 'linear-gradient(90deg, #8b5cf6, #0891b2)',
    '--gj-main-pressed': 'linear-gradient(90deg, #6d28d9, #155e75)',
    '--gj-focus-ring': '0 0 0 2px #0d0e11, 0 0 0 4px #b39dfb',
    '--gj-done-tint': 'rgba(52, 211, 153, 0.14)',
    '--gj-warning-marker-tint': 'rgba(245, 177, 76, 0.16)',
    '--gj-warning-tint': 'rgba(245, 177, 76, 0.1)',
    '--gj-error-tint': 'rgba(239, 106, 90, 0.12)',
  };
  const block = css.match(/:root\s*\{[^}]*\}/)[0];
  for (const [name, value] of Object.entries(expected)) {
    assert.ok(block.includes(`${name}: ${value};`), `${name} should be ${value}`);
  }
});

test('buttons come in the four weights with no old kinds left in the css', () => {
  for (const kind of ["main", "secondary", "quiet", "icon"]) assert.ok(css.includes(`.gj-btn--${kind} {`), kind);
  assert.doesNotMatch(css, /\.gj-btn--(primary|link|h\d+)/);
  assert.match(css, /\.gj-btn--main \{[^}]*min-height: 44px/);
  assert.match(css, /\.gj-btn--icon \{[^}]*width: 34px; height: 34px/);
});

test('a closed settings fold hides its body from tab order and screen readers', () => {
  const closed = css.match(/\.gj-fold__body\s*\{[^}]*\}/)[0];
  assert.match(closed, /visibility:\s*hidden/);
  assert.match(css, /\.gj-fold\.is-open \.gj-fold__body\s*\{[^}]*visibility:\s*visible/);
  assert.match(fold, /role="region"/);
  assert.match(fold, /aria-labelledby=/);
  assert.match(fold, /aria-expanded=\{open\}/);
  assert.match(fold, /aria-controls=\{bodyId\}/);
});

test('every literal colour is declared once as a local custom property', () => {
  const body = css.replace(/:root\s*\{[^}]*\}/, '');
  assert.match(css, /--gj-hover-fill:\s*#23262d/);
  assert.doesNotMatch(body, /#22d3ee/i);
  assert.doesNotMatch(body, /#22252c|#23262d/i);
  assert.doesNotMatch(body, /#6a2bd6|#0b5f77|#8b4df7|#1288a8/i);
  assert.doesNotMatch(body, /rgba\(/);
});

test('the picture slot add button names its slot, and drag leave ignores children', () => {
  assert.match(slot, /aria-label=\{t\('slot\.addNamed'/);
  assert.match(slot, /currentTarget\.contains\(e\.relatedTarget\)/);
});

test('the sentence counter is not live per keystroke and is tied to the field', () => {
  assert.doesNotMatch(sentence, /aria-live/);
  assert.match(sentence, /role="status"/);
  assert.match(sentence, /480/);
  assert.match(sentence, /aria-describedby=\{`\$\{uid\}-m \$\{uid\}-c`\}/);
});

test('mode fallback titles come from the model, not the components', () => {
  assert.match(modeSwitch, /fallbackLabel/);
  assert.match(modeCards, /fallbackLabel/);
  assert.doesNotMatch(modeSwitch, /Swap a Person/);
  assert.doesNotMatch(modeCards, /Swap a Person/);
});

test('editor.css has no hex or rgb literal outside the --gj-* declarations block', () => {
  const outside = css.replace(/:root\s*\{[^}]*\}/, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(outside, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(outside, /\brgba?\(/);
});

test('the estimate is told the real length of a part, never the 5 s default', () => {
  const panel = read('../screen/InputPanel.jsx');
  assert.match(panel, /<RunEstimate[^>]*partSeconds=\{partSeconds\(input\.clip\.seconds, passes\)\}/);
  assert.doesNotMatch(read('./RunEstimate.jsx'), /partSeconds = 5/);
});

// A host styles bare elements (SimpliGen: every button gets 12px 20px padding and
// `transition: all`, every input `width: 100%`). That padding turned the 22 px
// remove button into an empty oval and the transition made the trim handles lag.
// The editor takes those rules back one element heavier than a bare rule (the host's
// stylesheet may load after the editor's: SimpliGen's main.jsx imports App before
// index.css), and lighter than any class, so its own class rules still win.
test('the editor resets a host\'s bare button, checkbox and label rules', () => {
  const rule = (sel) => {
    const at = css.indexOf(`${sel} {`);
    const m = at >= 0 ? css.slice(at).match(/\{([^}]*)\}/) : null;
    assert.ok(m, `missing rule ${sel}`);
    return m[1];
  };
  const button = rule('html :where(.gj-studio) button');
  assert.match(button, /padding:\s*0/);
  assert.match(button, /transition:\s*none/);
  const boxes = rule('html :where(.gj-studio) input:where([type="checkbox"], [type="radio"])');
  assert.match(boxes, /width:\s*auto/);
  assert.match(boxes, /padding:\s*0/);
  assert.match(rule('html :where(.gj-studio) label'), /margin:\s*0/);
});

test('a trim handle is easier to grab than it is wide', () => {
  assert.match(css, /\.gj-trim__handle::before\s*\{[^}]*inset:\s*-?\d+(px)? -\d+px/);
});

// "Add a picture" is the host's choice (SimpliGen: this PC or the Gallery; the free
// app: a file dialog), never a file input of the slot's own.
test('the empty picture slot asks the host for a picture', () => {
  assert.match(slot, /className="gj-slot__empty"[^>]*onClick=\{onChoose\}/);
  assert.doesNotMatch(slot, /type="file"/);
  const panel = read('../screen/InputPanel.jsx');
  assert.match(panel, /onChoose=\{\(\) => onChoosePicture\(index\)\}/);
  const editor = read('../SimJutsuEditor.jsx');
  assert.match(editor, /await host\.pickPicture\(\)/);
});

test('every --gj-* custom property the css reads is declared in the token block', () => {
  const block = css.match(/:root\s*\{[^}]*\}/)[0];
  const declared = new Set([...block.matchAll(/(--gj-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\((--gj-[a-z0-9-]+)/g)].map((m) => m[1]));
  used.delete('--gj-ratio'); // set inline on the player
  for (const name of used) assert.ok(declared.has(name), `${name} is used but not declared`);
});

test('a loading button keeps its loading look and every state keeps the focus ring', () => {
  assert.doesNotMatch(css, /\.gj-btn[^{,]*:disabled\s*[,{]/);
  assert.match(css, /\.gj-btn--main:disabled:not\(\.is-loading\)/);
  assert.match(css, /\.gj-btn--secondary:disabled:not\(\.is-loading\)/);
  assert.match(css, /\.gj-btn\.gj-btn\.gj-btn:focus-visible\s*\{[^}]*--gj-focus-ring/);
  assert.match(css, /\.gj-btn--main\.is-loading \{[^}]*opacity: 0\.85/);
  assert.match(css, /\.gj-btn--secondary\.is-loading \{[^}]*--sg2-text-secondary/);
});

test('the panel is two numbered steps under a header, with no spaced capital labels', () => {
  assert.doesNotMatch(panelSource, /gj-micro/);
  assert.doesNotMatch(panelSource, /panel\.mode|panel\.pictures/);
  assert.equal((panelSource.match(/slotHintKey/g) || []).length, 1, 'one hint line under the slots');
  assert.match(panelSource, /<section className="gj-step" aria-labelledby=\{picturesTitleId\}/);
  assert.match(panelSource, /<section className="gj-step" aria-labelledby=\{sentenceTitleId\}/);
  assert.match(stepHeader, /className=\{`gj-marker is-\$\{state\}`\} aria-hidden="true"/);
  assert.match(sentence, /aria-labelledby=\{titleId\}/);
});

test('the panel is 344 wide, 400 from 1700, and the inputs dim to 45% when locked', () => {
  assert.match(css, /\.gj-panel \{ width: 344px;/);
  assert.match(css, /@media \(min-width: 1700px\) \{ \.gj-panel \{ width: 400px; \}/);
  assert.match(css, /\.gj-panel__header \{ height: 52px;/);
  assert.match(css, /\.gj-panel__inputs\.is-locked \{ opacity: 0\.45; pointer-events: none; \}/);
  assert.match(css, /--gj-slot-h: 104px;/);
  assert.match(css, /--gj-field-h: 72px;/);
  assert.match(css, /@media \(min-width: 1900px\) \{ \.gj-panel \{[^}]*--gj-slot-h: 150px;[^}]*--gj-field-h: 96px;/);
  assert.match(css, /\.gj-slot__tile \{[^}]*height: var\(--gj-slot-h\)/);
  assert.match(css, /\.gj-sentence__input \{[^}]*height: var\(--gj-field-h\)/);
});

test('the slots grid is declared once, with an 8 px gap', () => {
  const rules = css.match(/^\.gj-slots \{[^}]*\}/gm) || [];
  assert.equal(rules.length, 1);
  assert.match(rules[0], /gap: 8px/);
});

test('the scrollbar is hidden and an overlay thumb is drawn instead; the uploading overlay is 60%', () => {
  assert.match(css, /\.gj-panel__body \{[^}]*scrollbar-width: none/);
  assert.match(css, /\.gj-panel__body::-webkit-scrollbar \{ display: none; \}/);
  assert.match(css, /\.gj-panel__thumb \{[^}]*pointer-events: none/);
  assert.match(css, /--gj-overlay-60: color-mix\(in srgb, var\(--sg2-bg-rail\) 60%, transparent\)/);
  assert.match(css, /\.gj-slot__state \{[^}]*var\(--gj-overlay-60\)/);
});

test('the player outline and shadow are the spec values, declared once in the token block', () => {
  const block = css.match(/:root\s*\{[^}]*\}/)[0];
  assert.match(block, /--gj-player-shadow: 0 0 0 1px #1e2025, 0 18px 48px rgba\(0, 0, 0, 0\.35\);/);
  assert.match(css, /\.gj-player \{[^}]*box-shadow: var\(--gj-player-shadow\)/);
  assert.doesNotMatch(css, /\.gj-player \{[^}]*outline/);
  assert.match(block, /--gj-compare-line: rgba\(241, 242, 244, 0\.9\);/);
  assert.equal((css.match(/^\.gj-compare__line \{/gm) || []).length, 1);
  assert.match(css, /.gj-pcontrols__btn { transition: none; }/);
});

test('the empty state: drop zone 720 by 250 (880 by 300 from 1900), dashed on the surface; the old page header is gone', () => {
  assert.match(css, /\.gj-dropzone \{[^}]*height: 250px/);
  assert.match(css, /\.gj-empty > \.gj-dropzone, \.gj-empty__modes \{[^}]*width: min\(100%, 720px\)/);
  assert.match(css, /@media \(min-width: 1900px\) \{[^@]*\.gj-dropzone \{ height: 300px; \}/);
  assert.match(css, /\.gj-dropzone \{[^}]*dashed var\(--sg2-border-strong\)[^}]*background: var\(--sg2-bg-surface\)/);
  assert.doesNotMatch(css, /\.gj-header/);
  const editor = read('../SimJutsuEditor.jsx');
  assert.doesNotMatch(editor, /gj-header/);
});

test('the consent dialog is 460 wide on the scrim token, with the checkbox in a canvas box', () => {
  assert.match(css, /--gj-scrim: rgba\(5, 6, 8, 0\.74\);/);
  assert.match(css, /\.gj-scrim \{[^}]*background: var\(--gj-scrim\)/);
  assert.match(css, /\.gj-dialog \{[^}]*width: min\(460px[^}]*background: var\(--sg2-bg-raised\)/);
  assert.match(css, /\.gj-dialog__check \{[^}]*background: var\(--sg2-bg-canvas\)/);
});

test('checkboxes are drawn by the studio: a native input without its own look, a tick that shows when checked', () => {
  assert.match(css, /\.gj-check__input \{[^}]*appearance: none;[^}]*border-radius: 5px;/);
  assert.match(css, /\.gj-check__input:checked \{[^}]*background: var\(--sg2-accent\)/);
  assert.match(css, /\.gj-check__input:checked \+ \.gj-check__mark \{[^}]*opacity: 1/);
  assert.match(css, /\.gj-check__input:focus-visible \{[^}]*box-shadow: var\(--gj-focus-ring\)/);
});

test('the clip name in the consent dialog stays on one line', () => {
  assert.match(css, /\.gj-dialog__clip > span \{[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
});

test('panel segments size to their text so English mode names fit on one line', () => {
  assert.match(css, /\.gj-segmented__btn \{[^}]*flex: 1 1 auto;[^}]*padding: 4px 4px;[^}]*font-size: 12\.5px/);
});

test('panel switches never move a segment to a second row; the player switch may', () => {
  assert.match(css, /\.gj-segmented \{[^}]*flex-wrap: nowrap/);
  assert.match(css, /\.gj-segmented--video \{[^}]*flex-wrap: wrap/);
});

test('the settings fold clips for its collapse but leaves room for the first row focus ring', () => {
  const inner = css.match(/\.gj-fold__inner \{([^}]*)\}/)[1];
  assert.match(inner, /overflow: hidden/);
  assert.match(inner, /padding: 4px 10px 0/, 'the 4 px ring above the first row is inside the clip');
  assert.match(inner, /margin-top: -4px/, 'and the fold does not move');
});

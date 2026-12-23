import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES } from './modes.mjs';
import { downloadSizeText, removeBackgroundLabel, showsRemoveBackground } from './backgroundRemoval.mjs';

const state = (over = {}) => ({ offered: true, installed: false, bytes: 972666916, progress: null, ...over });

test('the download size reads in whole MB below a GB, else in GB with one decimal', () => {
  assert.equal(downloadSizeText(972666916), '973 MB');
  assert.equal(downloadSizeText(45_200_000), '45 MB');
  assert.equal(downloadSizeText(1_000_000_000), '1.0 GB');
  assert.equal(downloadSizeText(2_345_000_000), '2.3 GB');
  assert.equal(downloadSizeText(null), null);
  assert.equal(downloadSizeText(0), null);
});

test('installed: the plain label', () => {
  assert.deepEqual(removeBackgroundLabel(state({ installed: true })), {
    key: 'panel.removeBackground', fallback: 'Remove background', vars: undefined,
  });
});

test('not installed: the label names the one-time download and its size', () => {
  assert.deepEqual(removeBackgroundLabel(state()), {
    key: 'panel.removeBackgroundSize', fallback: 'Remove background, {{size}} one-time download', vars: { size: '973 MB' },
  });
});

test('not installed with no known size: the plain label', () => {
  assert.equal(removeBackgroundLabel(state({ bytes: null })).key, 'panel.removeBackground');
});

test('downloading: the label says how far, in whole percent', () => {
  assert.deepEqual(removeBackgroundLabel(state({ progress: 0.426 })), {
    key: 'panel.removeBackgroundDownloading', fallback: 'Remove background, downloading {{percent}}%', vars: { percent: 42 },
  });
  assert.deepEqual(removeBackgroundLabel(state({ progress: 0 })).vars, { percent: 0 });
  assert.deepEqual(removeBackgroundLabel(state({ progress: 0.999 })).vars, { percent: 99 }, 'never 100 before it is installed');
  assert.deepEqual(removeBackgroundLabel(state({ progress: 1.4 })).vars, { percent: 100 });
  assert.equal(removeBackgroundLabel(state({ installed: true, progress: 0.5 })).key, 'panel.removeBackground');
});

test('the switch shows only in a mode that removes the background, on a SimpliGen that offers it', () => {
  assert.equal(showsRemoveBackground(MODES.people, state()), true);
  assert.equal(showsRemoveBackground(MODES.things, state({ installed: true })), true);
  assert.equal(showsRemoveBackground(MODES.restyle, state()), false);
  assert.equal(showsRemoveBackground(MODES.motion, state()), false);
  assert.equal(showsRemoveBackground(MODES.people, state({ offered: false })), false);
  assert.equal(showsRemoveBackground(MODES.people, null), false, 'an older host has no such member');
});

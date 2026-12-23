import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import server from 'react-dom/server';
import { guideBlocks, inlineParts } from './guideBlocks.mjs';
import { importJsx } from '../../../tests/support/importJsx.mjs';

const { default: GuidePanel } = await importJsx('src/shared/page/GuidePanel.jsx');

test('inline code is its own part', () => {
  assert.deepEqual(inlineParts('Call it `<Picture 1>` here'), [
    { code: false, text: 'Call it ' },
    { code: true, text: '<Picture 1>' },
    { code: false, text: ' here' },
  ]);
  assert.deepEqual(inlineParts('plain'), [{ code: false, text: 'plain' }]);
});

test('front matter goes; headings, paragraphs and lists stay', () => {
  const md = ['---', 'family: x', '---', '', '# Title', '', 'One line', 'and its next line.', '', '## In short', '', '- first `a`', '- second', '', 'Last.'].join('\n');
  assert.deepEqual(guideBlocks(md), [
    { type: 'h1', parts: [{ code: false, text: 'Title' }] },
    { type: 'p', parts: [{ code: false, text: 'One line and its next line.' }] },
    { type: 'h2', parts: [{ code: false, text: 'In short' }] },
    { type: 'ul', items: [[{ code: false, text: 'first ' }, { code: true, text: 'a' }], [{ code: false, text: 'second' }]] },
    { type: 'p', parts: [{ code: false, text: 'Last.' }] },
  ]);
});

test('the shipped guides read without front matter', () => {
  for (const name of ['things', 'restyle', 'motion']) {
    const blocks = guideBlocks(readFileSync(new URL(`../../../guides/${name}.md`, import.meta.url), 'utf8'));
    assert.equal(blocks[0].type, 'h1', name);
    assert.ok(!JSON.stringify(blocks).includes('family:'), name);
  }
});

test('the panel shows the guide with a close button', () => {
  const t = (key, fallback) => fallback;
  const out = server.renderToStaticMarkup(React.createElement(GuidePanel, { text: '# Swap a thing\n\nUse `<Picture 1>`.', onClose: () => {}, t }));
  assert.match(out, /<h1[^>]*>Swap a thing<\/h1>/);
  assert.match(out, /<code[^>]*>&lt;Picture 1&gt;<\/code>/);
  assert.match(out, /aria-label="Close"/);
  assert.match(out, /role="dialog"/);
});

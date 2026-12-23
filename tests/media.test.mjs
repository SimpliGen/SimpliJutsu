import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loopArgs, pairArgs, tileArgs, cardArgs } from '../scripts/media.mjs';

const after = (args, flag) => args[args.indexOf(flag) + 1];

test('loopArgs cuts, scales and loops', () => {
  const { tool, args } = loopArgs({ input: 'a.mp4', output: 'a.gif', start: 1.5, seconds: 3, width: 640 });
  assert.equal(tool, 'ffmpeg');
  assert.equal(after(args, '-ss'), '1.5');
  assert.equal(after(args, '-t'), '3');
  const filter = after(args, '-filter_complex');
  for (const part of ['fps=12', 'scale=640:-2', 'palettegen', 'paletteuse']) assert.ok(filter.includes(part), part);
  assert.equal(after(args, '-loop'), '0');
  assert.equal(args.at(-1), 'a.gif');
});

test('pairArgs puts two clips side by side', () => {
  const { tool, args } = pairArgs({ left: 'l.mp4', right: 'r.mp4', output: 'p.gif', start: 0, seconds: 4, width: 960 });
  assert.equal(tool, 'ffmpeg');
  const filter = after(args, '-filter_complex');
  assert.ok(filter.includes('hstack=inputs=2'));
  // Both sides get one height, so a take whose shape differs a little from its source
  // (960x544 in, 864x480 out) still stacks; each keeps its own shape.
  assert.equal(filter.match(/scale=-2:270:/g)?.length, 2);
  assert.equal(after(args, '-loop'), '0');
});

test('pairArgs takes a height for clips that are not 16:9', () => {
  const { args } = pairArgs({ left: 'l.mp4', right: 'r.mp4', output: 'p.gif', start: 0, seconds: 4, width: 640, height: 568 });
  assert.equal(after(args, '-filter_complex').match(/scale=-2:568:/g)?.length, 2);
});

test('pairArgs puts an optional middle picture between the two clips', () => {
  const { args } = pairArgs({ left: 'l.mp4', middle: 'm.png', right: 'r.mp4', output: 'p.gif', start: 0, seconds: 4, width: 960, height: 180 });
  const filter = after(args, '-filter_complex');
  assert.ok(filter.includes('hstack=inputs=3'));
  assert.equal(filter.match(/scale=-2:180:/g)?.length, 3);
  assert.ok(args.includes('m.png'));
  assert.ok(args.indexOf('l.mp4') < args.indexOf('m.png') && args.indexOf('m.png') < args.indexOf('r.mp4'));
});

test('tileArgs and cardArgs size their output', () => {
  const tile = tileArgs({ icon: 'icon.png', output: 'logo.png' });
  assert.equal(tile.tool, 'magick');
  assert.ok(tile.args.includes('128x128'));
  const card = cardArgs({ tile: 'logo.png', frame: 'f.png', output: 's.png' });
  assert.equal(card.tool, 'magick');
  assert.ok(card.args.includes('1280x640'));
});

test('the logo tile keeps its rounded corners see-through', () => {
  const { args } = tileArgs({ icon: 'icon.png', output: 'logo.png' });
  // Without an alpha channel the corners cut away by the rounded mask come out black.
  assert.ok(args.indexOf('-alpha') > -1 && args[args.indexOf('-alpha') + 1] === 'set');
  assert.equal(args.at(-1), 'PNG32:logo.png');
});

test('the social card is 8 bit and names all four cards', () => {
  const { args } = cardArgs({ tile: 'logo.png', frame: 'f.png', output: 's.png' });
  // GitHub takes a social preview of at most 1 MB; 16 bit doubles the file.
  assert.equal(args[args.indexOf('-depth') + 1], '8');
  const text = args.join(' ');
  assert.match(text, /restyle/i);
  assert.match(text, /to life/);
});

test('every builder refuses a missing input', () => {
  assert.throws(() => loopArgs({ input: '', output: 'a.gif', start: 0, seconds: 1, width: 10 }));
  assert.throws(() => pairArgs({ left: '', right: 'r', output: 'p.gif', start: 0, seconds: 1, width: 10 }));
  assert.throws(() => tileArgs({ icon: '', output: 'x.png' }));
  assert.throws(() => cardArgs({ tile: 't.png', frame: '', output: 'x.png' }));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFileCache, createClipActions, pictureOfCharacter } from './clips.mjs';
import { fakeSg } from './fakeSg.fixture.mjs';

const held = (handle, name, kind = 'video') => ({ handle, name, kind, url: `sg-plugin://simplijutsu/@file/${handle}` });

const setup = (answers = {}, extra = {}) => {
  const sg = fakeSg(answers);
  const files = createFileCache({ baseHref: null });
  let refused = 0;
  const clips = createClipActions({ sg, files, onDropRefused: () => { refused += 1; }, ...extra });
  return { sg, files, clips, refused: () => refused };
};

test('pickClip asks SimpliGen for a video from this PC or the Gallery and gives its handle', async () => {
  const { sg, clips } = setup({ 'files.pick': held('h1', 'dance.mp4') });
  assert.equal(await clips.pickClip(), 'h1');
  assert.deepEqual(sg.callsOf('files.pick'), [{ from: ['computer', 'gallery'], kinds: ['video'] }]);
});

test('pickClip resolves null when the user cancels', async () => {
  const { clips } = setup({ 'files.pick': null });
  assert.equal(await clips.pickClip(), null);
});

test('probeClip reads the shape and the cuts of a held clip', async () => {
  const { sg, clips } = setup({
    'files.pick': held('h1', 'dance.mp4'),
    'media.probe': { seconds: 12.5, width: 1920, height: 1080, hasAudio: true, fps: 25 },
    'media.cuts': [3.2, 8],
  });
  await clips.pickClip();
  assert.deepEqual(await clips.probeClip('h1'), {
    path: 'h1', name: 'dance.mp4', seconds: 12.5, width: 1920, height: 1080, hasAudio: true, cuts: [3.2, 8],
  });
  assert.deepEqual(sg.callsOf('media.probe'), [{ handle: 'h1' }]);
  assert.deepEqual(sg.callsOf('media.cuts'), [{ handle: 'h1' }]);
});

test('probeClip finds the name of a handle it has not seen, and cuts that fail read as none', async () => {
  const { sg, clips } = setup({
    'media.probe': { seconds: 5, width: 640, height: 480, hasAudio: false, fps: 30 },
    'media.cuts': () => { throw new Error('ffmpeg'); },
    'files.info': { name: 'old.mp4', kind: 'video', bytes: 10, url: 'sg-plugin://simplijutsu/@file/h9' },
  });
  const clip = await clips.probeClip('h9');
  assert.equal(clip.name, 'old.mp4');
  assert.deepEqual(clip.cuts, []);
  assert.deepEqual(sg.callsOf('files.info'), [{ handle: 'h9' }]);
});

test('a dropped file is refused: probeClip says so once and rejects drop_unsupported', async () => {
  const { sg, clips, refused } = setup();
  const file = { name: 'dropped.mp4', size: 10 };
  await assert.rejects(clips.probeClip(file), (err) => err.code === 'drop_unsupported');
  assert.equal(refused(), 1);
  assert.equal(sg.calls.length, 0);
});

test('a dropped picture is refused the same way', async () => {
  const { sg, clips, refused } = setup();
  await assert.rejects(clips.attachPicture({ name: 'me.png' }), (err) => err.code === 'drop_unsupported');
  assert.equal(refused(), 1);
  assert.equal(sg.calls.length, 0);
});

test('pickPicture asks for an image and gives its handle and name, or null on cancel', async () => {
  const { sg, clips } = setup({ 'files.pick': held('p1', 'me.png', 'image') });
  assert.deepEqual(await clips.pickPicture(), { path: 'p1', name: 'me.png' });
  assert.deepEqual(sg.callsOf('files.pick'), [{ from: ['computer', 'gallery'], kinds: ['image'] }]);
  const cancelled = setup({ 'files.pick': null });
  assert.equal(await cancelled.clips.pickPicture(), null);
});

test('a picked character gives its sheet as the picture, with the character id', async () => {
  const picked = { id: 'c1', name: 'Mara', sheet: held('s1', 'mara-sheet.png', 'image') };
  assert.deepEqual(pictureOfCharacter(picked), { path: 's1', name: 'Mara', characterId: 'c1' });
  assert.equal(pictureOfCharacter({ id: 'c2', name: 'No sheet', sheet: null }), null);
  assert.equal(pictureOfCharacter(null), null);
  const { sg, clips } = setup({ 'characters.pick': picked });
  assert.deepEqual(await clips.pickCharacterPicture(), { path: 's1', name: 'Mara', characterId: 'c1' });
  assert.equal(sg.callsOf('characters.pick').length, 1);
  assert.equal(clips.mediaUrl('s1'), 'sg-plugin://simplijutsu/@file/s1');
});

test('mediaUrl is the held file\'s url', async () => {
  const { clips } = setup({ 'files.pick': held('h1', 'dance.mp4') });
  await clips.pickClip();
  assert.equal(clips.mediaUrl('h1'), 'sg-plugin://simplijutsu/@file/h1');
});

test('mediaUrl builds the address of a handle it has not seen from one it has', async () => {
  const { clips } = setup({ 'files.pick': held('h1', 'dance.mp4') });
  await clips.pickClip();
  assert.equal(clips.mediaUrl('h2'), 'sg-plugin://simplijutsu/@file/h2');
});

test('mediaUrl falls back to the page\'s own address before any file is seen', () => {
  const files = createFileCache({ baseHref: 'sg-plugin://simplijutsu/index.html' });
  assert.equal(files.urlOf('h7'), 'sg-plugin://simplijutsu/@file/h7');
  assert.equal(createFileCache({ baseHref: null }).urlOf('h7'), '');
});

test('clipStrip makes the filmstrip and sizes its tiles by the clip', async () => {
  const { sg, clips } = setup({
    'media.probe': { seconds: 12, width: 1920, height: 1080, hasAudio: true, fps: 25 },
    'media.cuts': [],
    'files.info': { name: 'c.mp4', kind: 'video', bytes: 1, url: 'sg-plugin://simplijutsu/@file/h1' },
    'media.filmstrip': { url: 'sg-plugin://simplijutsu/@file/strip1', frames: 38 },
  });
  await clips.probeClip('h1');
  assert.deepEqual(await clips.clipStrip('h1', { count: 40, height: 48 }), {
    url: 'sg-plugin://simplijutsu/@file/strip1', count: 38, tileWidth: 85, tileHeight: 48,
  });
  assert.deepEqual(sg.callsOf('media.filmstrip'), [{ handle: 'h1', count: 40, height: 48 }]);
  assert.equal(sg.callsOf('media.probe').length, 1, 'the probed shape is reused');
});

test('clipStrip is null when the clip has no frames or the strip fails', async () => {
  const shape = { seconds: 5, width: 640, height: 480, hasAudio: false, fps: 30 };
  const none = setup({ 'media.probe': shape, 'media.filmstrip': null });
  assert.equal(await none.clips.clipStrip('h1', { count: 40, height: 48 }), null);
  const broken = setup({ 'media.probe': shape, 'media.filmstrip': () => { throw new Error('x'); } });
  assert.equal(await broken.clips.clipStrip('h1', { count: 40, height: 48 }), null);
});

test('a strip for another clip deletes the strip it replaces', async () => {
  let n = 0;
  const { sg, clips } = setup({
    'media.probe': { seconds: 5, width: 640, height: 480, hasAudio: false, fps: 30 },
    'media.filmstrip': () => { n += 1; return { url: `sg-plugin://simplijutsu/@file/strip${n}`, frames: 40 }; },
    'media.delete': () => { throw new Error('ignored'); },
  });
  await clips.clipStrip('h1', { count: 40, height: 48 });
  assert.equal(sg.callsOf('media.delete').length, 0);
  await clips.clipStrip('h2', { count: 40, height: 48 });
  assert.deepEqual(sg.callsOf('media.delete'), [{ handle: 'strip1' }]);
  await clips.clipStrip('h2', { count: 40, height: 48 });
  assert.equal(sg.callsOf('media.delete').length, 1, 'the strip of the clip on screen is kept');
  await clips.clipStrip('h3', { count: 40, height: 48 });
  assert.deepEqual(sg.callsOf('media.delete'), [{ handle: 'strip1' }, { handle: 'strip3' }], 'a failed delete is not tried again');
});

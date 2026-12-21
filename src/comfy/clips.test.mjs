import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComfyApi } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';
import { createComfyClips } from './clips.mjs';

/** A document whose file inputs are clicked by the test: `picker.choose(file)` or `picker.cancel()`. */
function fakeDocument() {
  const made = [];
  const doc = {
    made,
    body: { appendChild: (el) => { el.attached = true; } },
    createElement(tag) {
      const listeners = {};
      const el = {
        tag, style: {}, files: [], attached: false, removed: false, clicked: 0,
        addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
        click() { el.clicked += 1; },
        remove() { el.removed = true; },
        fire: (type) => { for (const fn of listeners[type] ?? []) fn(); },
      };
      made.push(el);
      return el;
    },
  };
  return doc;
}

function make() {
  const comfy = fakeComfy();
  comfy.script('POST /simplijutsu/api/clip/probe', { seconds: 12.5, width: 1080, height: 1920, hasAudio: true, fps: 30, frameCount: 375, cuts: [] });
  comfy.script('POST /simplijutsu/api/clip/strip', { handle: 'input/simplijutsu/cache/strip 1.jpg', count: 24, tileWidth: 63, tileHeight: 112 });
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  const document = fakeDocument();
  return { comfy, api, document, clips: createComfyClips({ api, document }) };
}

const paths = (comfy) => comfy.requests.map((r) => `${r.method} ${r.path.split('?')[0]}`);

test('probeClip of a File uploads it, then probes the upload, and answers the probe as a ClipInfo', async () => {
  const { comfy, clips } = make();
  const file = new File(['v'], 'phone clip.mp4', { type: 'video/mp4' });
  const info = await clips.probeClip(file);
  assert.deepEqual(paths(comfy), ['POST /simplijutsu/api/upload', 'POST /simplijutsu/api/clip/probe']);
  assert.equal(comfy.uploads[0].body, file);
  assert.deepEqual(comfy.requests[1].body, { handle: 'input/simplijutsu/uploads/phone clip.mp4' });
  assert.deepEqual(info, {
    path: 'input/simplijutsu/uploads/phone clip.mp4', name: 'phone clip.mp4',
    seconds: 12.5, width: 1080, height: 1920, hasAudio: true, cuts: [],
  });
});

test('probeClip of a handle probes it without an upload, named by its last part', async () => {
  const { comfy, clips } = make();
  const info = await clips.probeClip('input/simplijutsu/uploads/a b.mp4');
  assert.deepEqual(paths(comfy), ['POST /simplijutsu/api/clip/probe']);
  assert.equal(info.name, 'a b.mp4');
  assert.equal(info.seconds, 12.5);
});

test('a clip is probed once: shapeOf answers the same shape for the run', async () => {
  const { comfy, clips } = make();
  await clips.probeClip('input/simplijutsu/uploads/a.mp4');
  assert.equal((await clips.shapeOf('input/simplijutsu/uploads/a.mp4')).seconds, 12.5);
  assert.equal(comfy.requests.length, 1);
});

test('a failed upload rejects with its code and nothing is probed', async () => {
  const { comfy, clips } = make();
  comfy.script('POST /simplijutsu/api/upload', { status: 413, body: { code: 'too_large', message: 'too large' } });
  await assert.rejects(clips.probeClip(new File(['v'], 'a.mp4')), (e) => e.code === 'too_large');
  assert.deepEqual(paths(comfy), ['POST /simplijutsu/api/upload']);
});

test('a dropped picture is taken: attachPicture uploads it and answers its handle and name', async () => {
  const { comfy, clips } = make();
  const picture = await clips.attachPicture(new File(['p'], 'face.png', { type: 'image/png' }));
  assert.deepEqual(picture, { path: 'input/simplijutsu/uploads/face.png', name: 'face.png' });
  assert.equal(comfy.uploads.length, 1);
});

test('pickClip opens a hidden video file input from the click and answers the chosen File', async () => {
  const { document, clips } = make();
  const file = new File(['v'], 'a.mp4');
  const picked = clips.pickClip();
  const input = document.made[0];
  assert.equal(input.type, 'file');
  assert.equal(input.accept, 'video/*');
  assert.equal(input.style.display, 'none');
  assert.equal(input.clicked, 1, 'clicked at once, inside the user\'s click');
  input.files = [file];
  input.fire('change');
  assert.equal(await picked, file);
  assert.equal(input.removed, true);
});

test('pickClip answers null when the chooser is cancelled', async () => {
  const { document, clips } = make();
  const picked = clips.pickClip();
  document.made[0].fire('cancel');
  assert.equal(await picked, null);
  assert.equal(document.made[0].removed, true);
});

test('pickPicture uploads the chosen picture; a cancel answers null with no upload', async () => {
  const { comfy, document, clips } = make();
  const first = clips.pickPicture();
  assert.equal(document.made[0].accept, 'image/*');
  document.made[0].files = [new File(['p'], 'me.jpg')];
  document.made[0].fire('change');
  assert.deepEqual(await first, { path: 'input/simplijutsu/uploads/me.jpg', name: 'me.jpg' });
  const second = clips.pickPicture();
  document.made[1].fire('cancel');
  assert.equal(await second, null);
  assert.equal(comfy.uploads.length, 1);
});

test('mediaUrl is ComfyUI\'s /view of the handle, and empty for what is not a handle', () => {
  const { clips } = make();
  assert.equal(clips.mediaUrl('output/simplijutsu/take-1/scene_0_00001.mp4'), '/view?filename=scene_0_00001.mp4&subfolder=simplijutsu%2Ftake-1&type=output');
  assert.equal(clips.mediaUrl('C:/x.mp4'), '');
  assert.equal(clips.mediaUrl(null), '');
});

test('clipStrip asks our strip route and answers the strip\'s /view address and tiles', async () => {
  const { comfy, clips } = make();
  const strip = await clips.clipStrip('input/simplijutsu/uploads/a.mp4', { count: 24, height: 112 });
  assert.deepEqual(comfy.requests.at(-1).body, { handle: 'input/simplijutsu/uploads/a.mp4', count: 24, height: 112 });
  assert.deepEqual(strip, {
    url: '/view?filename=strip%201.jpg&subfolder=simplijutsu%2Fcache&type=input', count: 24, tileWidth: 63, tileHeight: 112,
  });
});

test('clipStrip answers null when the strip cannot be made', async () => {
  const { comfy, clips } = make();
  comfy.script('POST /simplijutsu/api/clip/strip', { status: 400, body: { code: 'bad_clip', message: 'no' } });
  assert.equal(await clips.clipStrip('input/simplijutsu/uploads/a.mp4', { count: 24, height: 112 }), null);
});

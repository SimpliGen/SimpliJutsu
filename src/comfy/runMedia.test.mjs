import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComfyApi } from './comfyApi.mjs';
import { createComfyRunMedia } from './runMedia.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';

const setup = () => {
  const comfy = fakeComfy();
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  return { comfy, media: createComfyRunMedia({ api: api.api, takeId: 'take-1' }) };
};

test('cutWindow posts its args and the run\'s working dir, and answers the returned handle', async () => {
  const { comfy, media } = setup();
  comfy.script('POST /simplijutsu/api/media/cutWindow', { result: 'input/simplijutsu/runs/take-1/ref0.mp4' });
  const window = { startSeconds: 0, durationSeconds: 5, fps: 24 };
  const handle = await media.cutWindow('input/simplijutsu/uploads/a.mp4', window, 'ref0');
  assert.equal(handle, 'input/simplijutsu/runs/take-1/ref0.mp4');
  const sent = comfy.requests.at(-1);
  assert.equal(sent.path, '/simplijutsu/api/media/cutWindow');
  assert.equal(sent.headers['X-SimpliJutsu'], '1');
  assert.deepEqual(sent.body, {
    args: ['input/simplijutsu/uploads/a.mp4', window, 'ref0'], dir: 'input/simplijutsu/runs/take-1',
  });
});

test('join posts the take\'s output dir and a copy of the scene list', async () => {
  const { comfy, media } = setup();
  comfy.script('POST /simplijutsu/api/media/join', { result: 'output/simplijutsu/take-1/chained.mp4' });
  const plan = { fps: 24, parts: [], withSound: false };
  const scenes = ['output/simplijutsu/take-1/scene_0_00001_.mp4'];
  assert.equal(await media.join(scenes, plan, 'chained'), 'output/simplijutsu/take-1/chained.mp4');
  assert.deepEqual(comfy.requests.at(-1).body, { args: [scenes, plan, 'chained'], dir: 'output/simplijutsu/take-1' });
});

test('probe, cutSound, lastFrames and lastPicture use their own step names and argument lists', async () => {
  const { comfy, media } = setup();
  comfy.script('POST /simplijutsu/api/media/probe', { result: { fps: 24, frameCount: 120, hasAudio: true } });
  comfy.script('POST /simplijutsu/api/media/cutSound', { result: null });
  comfy.script('POST /simplijutsu/api/media/lastFrames', { result: 'input/simplijutsu/runs/take-1/tail_0.mp4' });
  comfy.script('POST /simplijutsu/api/media/lastPicture', { result: 'input/simplijutsu/runs/take-1/anchor_1.png' });
  assert.deepEqual(await media.probe('input/a.mp4'), { fps: 24, frameCount: 120, hasAudio: true });
  assert.equal(await media.cutSound('input/a.mp4', { startSeconds: 0, durationSeconds: 1, sampleRate: 32000, channels: 2 }, 'ref0'), null);
  assert.ok(await media.lastFrames('input/a.mp4', { frames: 9, fps: 24 }, 'tail_0'));
  assert.ok(await media.lastPicture('input/a.mp4', 'anchor_1'));
  assert.deepEqual(comfy.requests.map((r) => r.path.split('/').pop()), ['probe', 'cutSound', 'lastFrames', 'lastPicture']);
  assert.deepEqual(comfy.requests[0].body.args, ['input/a.mp4']);
  assert.deepEqual(comfy.requests[3].body.args, ['input/a.mp4', 'anchor_1']);
});

test('a refused step rejects with the route\'s code', async () => {
  const { comfy, media } = setup();
  comfy.script('POST /simplijutsu/api/media/lastPicture', { status: 400, body: { code: 'bad_handle', message: 'nope' } });
  await assert.rejects(media.lastPicture('../x', 'a'), { code: 'bad_handle' });
});

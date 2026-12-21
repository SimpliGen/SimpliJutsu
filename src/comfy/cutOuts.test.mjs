import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createComfyApi } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';
import { createPromptWatcher } from './promptWatcher.mjs';
import { createInstalls } from './installs.mjs';
import { createComfyCutOuts, cutOutGraph } from './cutOuts.mjs';

const idle = { active: false, file: null, done: 0, count: 0, received: 0, total: 0, error: null };
const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };
const removeBackground = (extra = {}) => ({ input: { required: { bg_removal_model: [], image: [] }, optional: extra } });

function setup({ resolution = true, offered = true, present = true } = {}) {
  const comfy = fakeComfy();
  if (offered) {
    comfy.objects = {
      LoadBackgroundRemovalModel: {},
      RemoveBackground: removeBackground(resolution ? { resolution: [] } : {}),
    };
  }
  const models = { files: [{ folder: 'background_removal', filename: 'birefnet.safetensors', present }], ready: present };
  comfy.script('GET /simplijutsu/api/models/background-removal', () => models);
  comfy.script('POST /simplijutsu/api/models/background-removal/install', { ...idle, active: true });
  comfy.script('GET /simplijutsu/api/install', () => ({ ...idle }));
  let copies = 0;
  comfy.script('POST /simplijutsu/api/file/to-input', (body) => {
    copies += 1;
    return { handle: `input/simplijutsu/cutouts/cut_${copies}.png`, from: body.handle };
  });
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  const watcher = createPromptWatcher({ api, clientId: 'c1', wait: async () => {} });
  const installs = createInstalls({ api, wait: async () => {} });
  const cutOuts = createComfyCutOuts({ api, watcher, objectInfo: () => api.objectInfo(), installs, clientId: 'c1' });
  /** Finish each queued prompt as it arrives, with the one SaveImage output. */
  comfy.autoFinish = (status = 'success', subfolder = 'simplijutsu/cutouts') => {
    const seen = new Set();
    const timer = setInterval(() => {
      for (const q of comfy.queued) {
        if (seen.has(q.promptId)) continue;
        seen.add(q.promptId);
        const save = Object.keys(q.prompt).find((id) => q.prompt[id].class_type === 'SaveImage');
        comfy.finish(q.promptId, status, {
          outputs: { [save]: { images: [{ filename: `cut_${q.promptId}_00001_.png`, subfolder, type: 'output' }] } },
        });
      }
    }, 5);
    return () => clearInterval(timer);
  };
  return { comfy, cutOuts, installs, models };
}

test('cutOutGraph links the seven classes, grey 0xEBEBEB and the composite', () => {
  const g = cutOutGraph('simplijutsu/uploads/a b.png', 'simplijutsu/cutouts/cut', { resolution: true });
  const byClass = Object.fromEntries(Object.entries(g).map(([id, n]) => [n.class_type, [id, n]]));
  assert.deepEqual(Object.keys(byClass).sort(), [
    'EmptyImage', 'GetImageSize', 'ImageCompositeMasked', 'LoadBackgroundRemovalModel', 'LoadImage', 'RemoveBackground', 'SaveImage',
  ]);
  const id = (c) => byClass[c][0];
  const inputs = (c) => byClass[c][1].inputs;
  assert.equal(inputs('LoadImage').image, 'simplijutsu/uploads/a b.png');
  assert.deepEqual(inputs('GetImageSize').image, [id('LoadImage'), 0]);
  assert.equal(inputs('EmptyImage').color, 15461355);
  assert.equal(inputs('EmptyImage').batch_size, 1);
  assert.deepEqual(inputs('EmptyImage').width, [id('GetImageSize'), 0]);
  assert.deepEqual(inputs('EmptyImage').height, [id('GetImageSize'), 1]);
  assert.equal(inputs('LoadBackgroundRemovalModel').bg_removal_name, 'birefnet.safetensors');
  assert.deepEqual(inputs('RemoveBackground'), {
    bg_removal_model: [id('LoadBackgroundRemovalModel'), 0], image: [id('LoadImage'), 0], resolution: 1024,
  });
  assert.deepEqual(inputs('ImageCompositeMasked'), {
    destination: [id('EmptyImage'), 0], source: [id('LoadImage'), 0], x: 0, y: 0, resize_source: false,
    mask: [id('RemoveBackground'), 0],
  });
  assert.deepEqual(inputs('SaveImage'), { images: [id('ImageCompositeMasked'), 0], filename_prefix: 'simplijutsu/cutouts/cut' });
});

test('cutOutGraph leaves resolution out for a ComfyUI whose RemoveBackground has none', () => {
  const g = cutOutGraph('x.png', 'p', { resolution: false });
  const node = Object.values(g).find((n) => n.class_type === 'RemoveBackground');
  assert.deepEqual(Object.keys(node.inputs).sort(), ['bg_removal_model', 'image']);
});

test('offered needs both core nodes; installed and bytes come from the model route', async () => {
  const none = setup({ offered: false });
  none.cutOuts.getState();
  await flush();
  assert.equal(none.cutOuts.getState().offered, false);

  const { cutOuts } = setup({ present: false });
  const seen = [];
  cutOuts.subscribe(() => seen.push(cutOuts.getState()));
  assert.equal(cutOuts.getState().offered, false);
  await flush();
  assert.deepEqual(cutOuts.getState(), { offered: true, installed: false, bytes: 444473596, progress: null });
  assert.ok(seen.length >= 1);
});

test('progress follows the install store while the background model downloads', async () => {
  const { comfy, cutOuts } = setup({ present: false });
  cutOuts.getState();
  await flush();
  let n = 0;
  comfy.script('GET /simplijutsu/api/install', () => {
    n += 1;
    return n < 2
      ? { ...idle, active: true, file: { folder: 'background_removal', filename: 'birefnet.safetensors' }, received: 100, total: 400 }
      : { ...idle };
  });
  const seen = [];
  cutOuts.subscribe(() => seen.push(cutOuts.getState().progress));
  const run = cutOuts.startInstallIfNeeded().catch((e) => e);
  await flush();
  assert.ok(seen.includes(0.25), `progress seen: ${seen}`);
  assert.equal(cutOuts.getState().progress, null);
  const err = await run;
  assert.equal(err.code, 'bg_download_failed'); // still not present after the install ended
});

test('startInstallIfNeeded resolves once the file is present, and does nothing when it already is', async () => {
  const { comfy, cutOuts, models } = setup({ present: false });
  cutOuts.getState();
  await flush();
  comfy.script('POST /simplijutsu/api/models/background-removal/install', () => {
    models.files[0].present = true;
    models.ready = true;
    return { ...idle };
  });
  await cutOuts.startInstallIfNeeded();
  assert.equal(cutOuts.getState().installed, true);
  const before = comfy.requests.length;
  await cutOuts.startInstallIfNeeded();
  assert.equal(comfy.requests.length, before);
});

test('a failed install rejects startInstallIfNeeded with bg_download_failed', async () => {
  const { comfy, cutOuts } = setup({ present: false });
  cutOuts.getState();
  await flush();
  comfy.script('POST /simplijutsu/api/models/background-removal/install', { status: 500, body: { code: 'download_failed', message: 'network' } });
  await assert.rejects(cutOuts.startInstallIfNeeded(), { code: 'bg_download_failed' });
});

test('prepare cuts two pictures with two prompts and answers cut-out input handles in order', async () => {
  const { comfy, cutOuts } = setup();
  const stop = comfy.autoFinish();
  try {
    const out = await cutOuts.prepare(['input/simplijutsu/uploads/a b.png', 'input/simplijutsu/uploads/c.png']);
    assert.deepEqual(out, ['input/simplijutsu/cutouts/cut_1.png', 'input/simplijutsu/cutouts/cut_2.png']);
    assert.equal(comfy.queued.length, 2);
    const load = (q) => Object.values(q.prompt).find((n) => n.class_type === 'LoadImage').inputs.image;
    assert.deepEqual(comfy.queued.map(load), ['simplijutsu/uploads/a b.png', 'simplijutsu/uploads/c.png']);
    assert.equal(comfy.queued[0].clientId, 'c1');
    const copies = comfy.requests.filter((r) => r.path === '/simplijutsu/api/file/to-input');
    assert.equal(copies[0].body.handle, 'output/simplijutsu/cutouts/cut_prompt-1_00001_.png');
    assert.equal(copies[0].body.dir, 'input/simplijutsu/cutouts');
    assert.equal(copies[0].headers['X-SimpliJutsu'], '1');
    // The same picture again is kept by its handle: nothing queues.
    assert.deepEqual(await cutOuts.prepare(['input/simplijutsu/uploads/c.png']), ['input/simplijutsu/cutouts/cut_2.png']);
    assert.equal(comfy.queued.length, 2);
  } finally { stop(); }
});

test('a cut-out ComfyUI on Windows saved under a backslashed subfolder is kept by its forward-slash handle', async () => {
  const { comfy, cutOuts } = setup();
  const stop = comfy.autoFinish('success', 'simplijutsu\\cutouts');
  try {
    assert.deepEqual(await cutOuts.prepare(['input/simplijutsu/uploads/a.png']), ['input/simplijutsu/cutouts/cut_1.png']);
    const copies = comfy.requests.filter((r) => r.path === '/simplijutsu/api/file/to-input');
    assert.equal(copies[0].body.handle, 'output/simplijutsu/cutouts/cut_prompt-1_00001_.png');
  } finally { stop(); }
});

test('the graph carries resolution only when RemoveBackground accepts it', async () => {
  for (const resolution of [true, false]) {
    const { comfy, cutOuts } = setup({ resolution });
    const stop = comfy.autoFinish();
    try {
      await cutOuts.prepare(['input/simplijutsu/uploads/a.png']);
      const node = Object.values(comfy.queued[0].prompt).find((n) => n.class_type === 'RemoveBackground');
      assert.equal('resolution' in node.inputs, resolution);
    } finally { stop(); }
  }
});

test('an execution_error rejects prepare with bg_failed and keeps what was cut before it', async () => {
  const { comfy, cutOuts } = setup();
  let stop = comfy.autoFinish();
  await cutOuts.prepare(['input/simplijutsu/uploads/a.png']);
  stop();
  stop = comfy.autoFinish('error');
  try {
    await assert.rejects(cutOuts.prepare(['input/simplijutsu/uploads/a.png', 'input/simplijutsu/uploads/b.png']), { code: 'bg_failed' });
  } finally { stop(); }
  assert.equal(comfy.queued.length, 2); // a was kept, only b queued
});

test('a refused prompt and a failed copy are bg_failed too', async () => {
  const { comfy, cutOuts } = setup();
  comfy.refusePrompt = { error: { message: 'no' }, node_errors: {} };
  await assert.rejects(cutOuts.prepare(['input/simplijutsu/uploads/a.png']), { code: 'bg_failed' });
  comfy.script('POST /simplijutsu/api/file/to-input', { status: 400, body: { code: 'refused', message: 'no' } });
  const stop = comfy.autoFinish();
  try {
    await assert.rejects(cutOuts.prepare(['input/simplijutsu/uploads/b.png']), { code: 'bg_failed' });
  } finally { stop(); }
});

for (const otherFails of [false, true]) {
  test(`an install of another preset running first is waited for, then the model is installed (other ${otherFails ? 'fails' : 'succeeds'})`, async () => {
    const { comfy, cutOuts, installs, models } = setup({ present: false });
    cutOuts.getState();
    await flush();
    comfy.script('POST /simplijutsu/api/models/other/install', otherFails
      ? { status: 500, body: { code: 'download_failed', message: 'network' } } : { ...idle });
    comfy.script('POST /simplijutsu/api/models/background-removal/install', () => {
      models.files[0].present = true;
      models.ready = true;
      return { ...idle };
    });
    const other = installs.start('other');
    await cutOuts.startInstallIfNeeded();
    await other;
    const posts = comfy.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/install')).map((r) => r.path);
    assert.deepEqual(posts, ['/simplijutsu/api/models/other/install', '/simplijutsu/api/models/background-removal/install']);
    assert.equal(cutOuts.getState().installed, true);
  });
}

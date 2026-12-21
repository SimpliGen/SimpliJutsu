import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createComfyApi, MAX_UPLOAD_BYTES } from './comfyApi.mjs';
import { fakeComfy } from './fakeComfy.fixture.mjs';

const make = (base = '') => {
  const comfy = fakeComfy();
  return { comfy, api: createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket, base }) };
};

test('queuePrompt posts {prompt, client_id} and answers the prompt id', async () => {
  const { comfy, api } = make();
  const id = await api.queuePrompt({ 1: { class_type: 'X', inputs: {} } }, 'client-a');
  assert.equal(id, 'prompt-1');
  const sent = comfy.requests.at(-1);
  assert.equal(sent.path, '/prompt');
  assert.deepEqual(sent.body, { prompt: { 1: { class_type: 'X', inputs: {} } }, client_id: 'client-a' });
  assert.equal(sent.headers['X-SimpliJutsu'], undefined, 'ComfyUI\'s own routes do not carry the guard header');
});

test('a refused prompt becomes prompt_refused with the node errors readable', async () => {
  const { comfy, api } = make();
  comfy.refusePrompt = {
    error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', details: '' },
    node_errors: { 7: { class_type: 'LoadImage', errors: [{ message: 'Value not in list', details: 'image: x.png' }] } },
  };
  await assert.rejects(api.queuePrompt({}, 'c'), (error) => {
    assert.equal(error.code, 'prompt_refused');
    assert.match(error.message, /Prompt outputs failed validation/);
    assert.match(error.message, /node 7 \(LoadImage\): Value not in list: image: x\.png/);
    assert.ok(error.nodeErrors[7]);
    return true;
  });
});

test('upload sends image, subfolder and type, and builds the handle from the answer', async () => {
  const { comfy, api } = make();
  const handle = await api.upload(new File(['x'], 'a b.mp4', { type: 'video/mp4' }));
  assert.equal(handle, 'input/simplijutsu/uploads/a b.mp4');
  const form = comfy.requests.at(-1).body;
  assert.equal(form.get('subfolder'), 'simplijutsu/uploads');
  assert.equal(form.get('type'), 'input');
  assert.equal(form.get('image').name, 'a b.mp4');
});

test('upload trusts the answer, not the name it sent, when ComfyUI renames on a collision', async () => {
  const { comfy, api } = make();
  comfy.renameUploads = true;
  assert.equal(await api.upload(new File(['x'], 'a.mp4'), 'simplijutsu/x'), 'input/simplijutsu/x/a (1).mp4');
});

test('uploadFile streams the File as the raw body to our upload route, with its name and the guard header', async () => {
  const { comfy, api } = make();
  const file = new File(['clip'], 'My clip #1.mp4', { type: 'video/mp4' });
  assert.equal(await api.uploadFile(file), 'input/simplijutsu/uploads/My clip #1.mp4');
  const sent = comfy.requests.at(-1);
  assert.equal(sent.method, 'POST');
  assert.equal(sent.path, `/simplijutsu/api/upload?name=${encodeURIComponent('My clip #1.mp4')}`);
  assert.equal(sent.body, file, 'the File itself, not a form');
  assert.equal(sent.headers['X-SimpliJutsu'], '1');
  assert.equal(sent.headers['Content-Type'], 'application/octet-stream');
});

test('uploadFile rejects with the route\'s own code when it refuses', async () => {
  const { comfy, api } = make();
  comfy.script('POST /simplijutsu/api/upload', { status: 413, body: { code: 'too_large', message: 'the file is larger than 8 GB' } });
  await assert.rejects(api.uploadFile(new File(['x'], 'a.mp4')), (e) => e.code === 'too_large' && /larger/.test(e.message));
});

test('api posts JSON with the guard header and answers the body', async () => {
  const { comfy, api } = make();
  comfy.script('POST /simplijutsu/api/thing', (body) => ({ echoed: body }));
  assert.deepEqual(await api.api('/simplijutsu/api/thing', { a: 1 }), { echoed: { a: 1 } });
  const sent = comfy.requests.at(-1);
  assert.equal(sent.method, 'POST');
  assert.equal(sent.headers['X-SimpliJutsu'], '1');
  assert.equal(sent.headers['Content-Type'], 'application/json');
});

test('api rejects with the body\'s code on a 400, and a status code when the body has none', async () => {
  const { comfy, api } = make();
  comfy.script('POST /simplijutsu/api/a', { status: 400, body: { code: 'bad_handle', message: 'no such handle' } });
  await assert.rejects(api.api('/simplijutsu/api/a'), { code: 'bad_handle', message: 'no such handle' });
  const plain = createComfyApi({
    fetch: async () => new Response('missing X-SimpliJutsu header', { status: 403 }),
  });
  await assert.rejects(plain.api('/simplijutsu/api/b'), { code: 'http_403', message: 'missing X-SimpliJutsu header' });
});

test('systemStats, objectInfo, queue, history, interrupt and deleteQueued use ComfyUI\'s routes', async () => {
  const { comfy, api } = make();
  comfy.objects = { LoadImage: {}, 'Power Lora Loader (rgthree)': {} };
  assert.equal((await api.systemStats()).system.comfyui_version, '0.42.0');
  assert.deepEqual([...await api.objectInfo()].sort(), ['LoadImage', 'Power Lora Loader (rgthree)']);
  assert.deepEqual(await api.queue(), comfy.queueState);
  assert.equal(await api.history('nope'), null);
  comfy.finishQuietly('p9');
  assert.equal((await api.history('p9')).status.status_str, 'success');
  await api.interrupt('p9');
  await api.deleteQueued(['p1', 'p2']);
  assert.deepEqual(comfy.interrupted, ['p9']);
  assert.deepEqual(comfy.deleted, ['p1', 'p2']);
});

test('base is prefixed to every path', async () => {
  const { comfy, api } = make('http://127.0.0.1:8188');
  await api.systemStats();
  assert.equal(comfy.requests.at(-1).path, '/system_stats');
});

test('openSocket builds the ws url from base, or from location, and ignores binary frames', async () => {
  const { comfy, api } = make('https://comfy.example');
  const seen = [];
  const close = api.openSocket('c 1', (m) => seen.push(m));
  await Promise.resolve();
  assert.equal(comfy.sockets[0].url, 'wss://comfy.example/ws?clientId=c%201');
  comfy.emit({ type: 'progress', data: { value: 1, max: 4, prompt_id: 'p' } });
  comfy.emitBinary();
  assert.deepEqual(seen, [{ type: 'progress', data: { value: 1, max: 4, prompt_id: 'p' } }]);
  close();
  assert.equal(comfy.socket, null);

  globalThis.location = { origin: 'http://localhost:8188' };
  try {
    const local = fakeComfy();
    createComfyApi({ fetch: local.fetch, WebSocket: local.WebSocket }).openSocket('c', () => {});
    assert.equal(local.sockets[0].url, 'ws://localhost:8188/ws?clientId=c');
  } finally {
    delete globalThis.location;
  }
});

test('api reads {code, message} from a JSON error body of our own routes', async () => {
  const api = createComfyApi({
    fetch: async () => new Response(JSON.stringify({ code: 'refused', message: 'bad handle' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    }),
  });
  await assert.rejects(api.api('/simplijutsu/api/clip/probe', {}), { code: 'refused', message: 'bad handle' });
});

test('get answers JSON from one of our routes and getText answers its text', async () => {
  const comfy = fakeComfy();
  comfy.script('GET /simplijutsu/api/pack', { presets: [] });
  comfy.texts['/simplijutsu/api/workflow/a.json'] = '{"a": "{{x}}"}';
  const api = createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket });
  assert.deepEqual(await api.get('/simplijutsu/api/pack'), { presets: [] });
  assert.equal(await api.getText('/simplijutsu/api/workflow/a.json'), '{"a": "{{x}}"}');
});

test('getText reads {code, message} from a refused route', async () => {
  const api = createComfyApi({
    fetch: async () => new Response(JSON.stringify({ code: 'refused', message: 'unknown workflow' }), { status: 400 }),
  });
  await assert.rejects(api.getText('/simplijutsu/api/workflow/x'), { code: 'refused', message: 'unknown workflow' });
});

test('nodeInputs lists a node\'s required and optional inputs, or null for a node ComfyUI lacks', async () => {
  const { comfy, api } = make();
  comfy.objects = { RemoveBackground: { input: { required: { image: [] }, optional: { resolution: [] } } }, LoadImage: {} };
  assert.deepEqual([...await api.nodeInputs('RemoveBackground')].sort(), ['image', 'resolution']);
  assert.deepEqual([...await api.nodeInputs('LoadImage')], []);
  assert.equal(await api.nodeInputs('Nope'), null);
});

test('uploadFile refuses a file past the upload cap before sending anything', async () => {
  const { comfy, api } = make();
  const big = { name: 'huge.mp4', size: MAX_UPLOAD_BYTES + 1 };
  await assert.rejects(api.uploadFile(big), (e) => e.code === 'too_large' && /larger/.test(e.message));
  assert.equal(comfy.requests.length, 0);
  // A file at the cap goes.
  assert.equal(await api.uploadFile(new File(['x'], 'ok.mp4')), 'input/simplijutsu/uploads/ok.mp4');
});

test('the page\'s upload cap is the Python side\'s', () => {
  const py = readFileSync(new URL('../../simplijutsu_comfy/uploads.py', import.meta.url), 'utf8');
  const m = /^MAX_UPLOAD_BYTES = (\d+) \* 1024 \*\* 3$/m.exec(py);
  assert.ok(m, 'uploads.py writes MAX_UPLOAD_BYTES as <n> * 1024 ** 3');
  assert.equal(MAX_UPLOAD_BYTES, Number(m[1]) * 1024 ** 3);
});

// A stand-in for ComfyUI's HTTP and socket, for the tests of the page's client and, later, the host.
//
//   const comfy = fakeComfy();
//   createComfyApi({ fetch: comfy.fetch, WebSocket: comfy.WebSocket, base: 'http://c' })
//
// What it records
//   comfy.requests   every fetch as { method, path, headers, body } (body parsed JSON, or FormData)
//   comfy.queued     every accepted POST /prompt as { promptId, prompt, clientId }
//   comfy.interrupted / comfy.deleted   ids sent to POST /interrupt and POST /queue {delete}
//   comfy.sockets    every WebSocket made, each { url, open } ; comfy.socket is the live one (or null)
//
// What you script
//   comfy.history[promptId] = entry        answers GET /history/<id> ({} while unset)
//   comfy.objects[name] = { input: { required: {...}, optional: {...} } } also answers GET /object_info/<name>
//   comfy.stats / comfy.objects / comfy.queueState   answers for /system_stats, /object_info, /queue
//   comfy.script('POST /simplijutsu/api/media/cutWindow', answer)
//        answer: a body (200), { status, body }, or a function (body, request) returning either
//   comfy.texts['/simplijutsu/api/workflow/x.json'] = 'text'   answers that GET with plain text (a workflow template)
//   comfy.refusePrompt = { error, node_errors }      the next POST /prompt answers 400 with it
//   comfy.renameUploads = true                       /upload/image answers a collision-renamed name
//   comfy.uploads    every POST /simplijutsu/api/upload as { name, body } (answered input/simplijutsu/uploads/<name>)
//
// Like the Python side, every /simplijutsu/api/ POST whose JSON body names a handle with a
// backslash answers 400 refused (Windows hands back backslashed subfolders; a handle never has one).
//
// Socket
//   comfy.emit({ type, data })   a JSON frame to the live socket (lost if none is open, as in life)
//   comfy.emitBinary()           a preview frame the client must ignore
//   comfy.drop()                 the server closes the live socket; a later client call opens a new one
//   comfy.finish(promptId, status = 'success', extra)   writes the history entry AND emits the end message
//   comfy.finishQuietly(...)     writes the history entry only (the end came while the socket was closed)

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

/** Whether a JSON body names a handle with a backslash anywhere inside it. */
const badHandleIn = (value) => {
  if (typeof value === 'string') return /^(input|output)\//.test(value) && value.includes('\\');
  if (Array.isArray(value)) return value.some(badHandleIn);
  if (value && typeof value === 'object' && !(value instanceof FormData)) return Object.values(value).some(badHandleIn);
  return false;
};

export function fakeComfy() {
  const comfy = {
    requests: [], queued: [], interrupted: [], deleted: [], sockets: [],
    history: {}, texts: {}, stats: { system: { comfyui_version: '0.42.0' } }, objects: {}, queueState: { queue_running: [], queue_pending: [] },
    scripted: new Map(), refusePrompt: null, renameUploads: false, socket: null, uploads: [],
  };
  let promptCount = 0;

  comfy.script = (key, answer) => { comfy.scripted.set(key, answer); };

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.open = false;
      comfy.sockets.push(this);
      queueMicrotask(() => {
        if (this.closed) return;
        this.open = true;
        comfy.socket = this;
        this.onopen?.();
      });
    }
    close() {
      if (this.closed) return;
      this.closed = true;
      this.open = false;
      if (comfy.socket === this) comfy.socket = null;
      this.onclose?.();
    }
  }
  comfy.WebSocket = FakeWebSocket;

  comfy.emit = (message) => { comfy.socket?.onmessage?.({ data: JSON.stringify(message) }); };
  comfy.emitBinary = () => { comfy.socket?.onmessage?.({ data: new Uint8Array([0, 0, 0, 1, 255]).buffer }); };
  comfy.drop = () => { comfy.socket?.close(); };
  comfy.finishQuietly = (promptId, status = 'success', extra = {}) => {
    const messages = status === 'error'
      ? [['execution_error', { exception_type: 'RuntimeError', exception_message: 'boom', ...extra }]]
      : [];
    comfy.history[promptId] = {
      outputs: extra.outputs ?? {}, status: { status_str: status, completed: status === 'success', messages },
    };
  };
  comfy.finish = (promptId, status = 'success', extra = {}) => {
    comfy.finishQuietly(promptId, status, extra);
    if (status === 'success') comfy.emit({ type: 'execution_success', data: { prompt_id: promptId } });
    else comfy.emit({ type: 'execution_error', data: { prompt_id: promptId, exception_type: 'RuntimeError', exception_message: 'boom', ...extra } });
  };

  comfy.fetch = async (url, init = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    const method = init.method ?? 'GET';
    let body = init.body;
    if (typeof body === 'string') body = JSON.parse(body);
    const request = { method, path, headers: { ...(init.headers ?? {}) }, body };
    comfy.requests.push(request);
    const route = path.split('?')[0];

    if (method === 'POST' && route.startsWith('/simplijutsu/api/') && badHandleIn(body)) {
      return json({ code: 'refused', message: 'bad handle' }, 400);
    }
    if (method === 'GET' && route in comfy.texts) return new Response(comfy.texts[route], { status: 200, headers: { 'Content-Type': 'text/plain' } });

    const scripted = comfy.scripted.get(`${method} ${route}`);
    if (scripted !== undefined) {
      const answer = typeof scripted === 'function' ? await scripted(body, request) : scripted;
      return answer && typeof answer === 'object' && 'status' in answer
        ? json(answer.body, answer.status) : json(answer);
    }
    if (method === 'POST' && route === '/prompt') {
      if (comfy.refusePrompt) { const b = comfy.refusePrompt; comfy.refusePrompt = null; return json(b, 400); }
      promptCount += 1;
      const promptId = `prompt-${promptCount}`;
      comfy.queued.push({ promptId, prompt: body.prompt, clientId: body.client_id });
      return json({ prompt_id: promptId, number: promptCount, node_errors: {} });
    }
    if (method === 'POST' && route === '/upload/image') {
      const file = body.get('image');
      const name = comfy.renameUploads ? file.name.replace(/(\.[^.]*)?$/, ' (1)$1') : file.name;
      return json({ name, subfolder: body.get('subfolder'), type: body.get('type') });
    }
    if (method === 'POST' && route === '/simplijutsu/api/upload') {
      const name = new URLSearchParams(path.split('?')[1] ?? '').get('name');
      comfy.uploads.push({ name, body });
      return json({ handle: `input/simplijutsu/uploads/${name}` });
    }
    if (method === 'POST' && route === '/interrupt') { comfy.interrupted.push(body.prompt_id); return json({}); }
    if (method === 'POST' && route === '/queue') { comfy.deleted.push(...(body.delete ?? [])); return json({}); }
    if (method === 'GET' && route === '/queue') return json(comfy.queueState);
    if (method === 'GET' && route === '/system_stats') return json(comfy.stats);
    if (method === 'GET' && route === '/object_info') return json(comfy.objects);
    if (method === 'GET' && route.startsWith('/object_info/')) {
      const name = decodeURIComponent(route.slice('/object_info/'.length));
      return json(name in comfy.objects ? { [name]: comfy.objects[name] } : {});
    }
    if (method === 'GET' && route.startsWith('/history/')) {
      const id = decodeURIComponent(route.slice('/history/'.length));
      return json(comfy.history[id] ? { [id]: comfy.history[id] } : {});
    }
    return json({ error: `fake ComfyUI has no ${method} ${route}` }, 404);
  };

  return comfy;
}

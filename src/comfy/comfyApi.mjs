import { handleFromComfy } from './handles.mjs';

// The page's one door to ComfyUI: its own endpoints (/prompt, /upload/image, /history ...)
// and our /simplijutsu/api routes. `fetch` and `WebSocket` are injected so a fake can stand in.

/** An error that carries a machine code next to its message. */
export function comfyError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code }, extra);
}

/** The readable text of a refused prompt: the error, then each node's own errors. */
function describeRefusal(body) {
  const lines = [];
  const top = body?.error;
  if (top) lines.push(typeof top === 'string' ? top : [top.message, top.details].filter(Boolean).join(': '));
  for (const [node, info] of Object.entries(body?.node_errors ?? {})) {
    const errs = (info.errors ?? []).map((e) => [e.message, e.details].filter(Boolean).join(': '));
    lines.push(`node ${node}${info.class_type ? ` (${info.class_type})` : ''}: ${errs.join('; ')}`);
  }
  return lines.join('\n') || 'ComfyUI refused the prompt';
}

/**
 * The largest file our upload route takes (8 GiB). The Python side's cap is
 * uploads.MAX_UPLOAD_BYTES; a test keeps the two the same.
 */
export const MAX_UPLOAD_BYTES = 8 * 1024 ** 3;

const parse = (text) => {
  try { return JSON.parse(text); } catch { return undefined; }
};

export function createComfyApi({ fetch = globalThis.fetch, base = '', WebSocket = globalThis.WebSocket } = {}) {
  const call = (path, init) => fetch(`${base}${path}`, init);

  async function readJson(res, what) {
    const text = await res.text();
    if (!res.ok) {
      const body = parse(text);
      throw comfyError(body?.code ?? `http_${res.status}`, body?.message ?? (text || `${what} failed (${res.status})`));
    }
    return text ? parse(text) : null;
  }

  const getJson = async (path) => readJson(await call(path), path);
  const postJson = async (path, body, headers = {}) => readJson(await call(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }), path);

  return {
    systemStats: () => getJson('/system_stats'),
    queue: () => getJson('/queue'),

    async objectInfo() {
      return new Set(Object.keys(await getJson('/object_info')));
    },

    /**
     * The input names a node class takes (required and optional), or null when ComfyUI has no such node.
     * A node can gain an input between versions, so a caller asks instead of assuming.
     */
    async nodeInputs(className) {
      const node = (await getJson(`/object_info/${encodeURIComponent(className)}`))?.[className];
      if (!node) return null;
      return new Set([...Object.keys(node.input?.required ?? {}), ...Object.keys(node.input?.optional ?? {})]);
    },

    /** Upload a file under input/<subfolder>. The handle comes from ComfyUI's answer: it renames on a collision. */
    async upload(file, subfolder = 'simplijutsu/uploads') {
      const form = new FormData();
      form.append('image', file, file.name);
      form.append('subfolder', subfolder);
      form.append('type', 'input');
      const answer = await readJson(await call('/upload/image', { method: 'POST', body: form }), '/upload/image');
      return handleFromComfy({ filename: answer.name, subfolder: answer.subfolder, type: answer.type });
    },

    /**
     * Upload a clip or picture through our own route, which streams the body to
     * input/simplijutsu/uploads (ComfyUI's /upload/image refuses a body past 100 MB, most
     * phone clips). The File is the raw body; the handle comes from the answer, which
     * names the file anew on a collision.
     */
    async uploadFile(file) {
      // Refused here, before gigabytes go over the wire only for the route to refuse them.
      if (Number(file?.size) > MAX_UPLOAD_BYTES) {
        throw comfyError('too_large', `the file is larger than ${MAX_UPLOAD_BYTES} bytes`);
      }
      const answer = await readJson(await call(`/simplijutsu/api/upload?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-SimpliJutsu': '1' },
        body: file,
      }), '/simplijutsu/api/upload');
      return answer.handle;
    },

    async queuePrompt(graph, clientId) {
      const res = await call('/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: graph, client_id: clientId }),
      });
      const text = await res.text();
      const body = parse(text);
      if (res.status === 400) {
        throw comfyError('prompt_refused', describeRefusal(body), { nodeErrors: body?.node_errors ?? {} });
      }
      if (!res.ok) throw comfyError(`http_${res.status}`, text || 'ComfyUI could not queue the prompt');
      return body.prompt_id;
    },

    interrupt: (promptId) => postJson('/interrupt', { prompt_id: promptId }),
    deleteQueued: (promptIds) => postJson('/queue', { delete: promptIds }),

    /** The history entry of a prompt, or null while ComfyUI has none (queued, running or unknown). */
    async history(promptId) {
      const body = await getJson(`/history/${encodeURIComponent(promptId)}`);
      return body?.[promptId] ?? null;
    },

    /** One of our own GET routes, answered as JSON. */
    get: (path) => getJson(path),

    /** One of our own GET routes, answered as text (a workflow template is not valid JSON yet). */
    async getText(path) {
      const res = await call(path);
      const text = await res.text();
      if (!res.ok) {
        const body = parse(text);
        throw comfyError(body?.code ?? `http_${res.status}`, body?.message ?? (text || `${path} failed (${res.status})`));
      }
      return text;
    },

    /** One of our own routes. It carries the guard header the Python side requires. */
    api: (path, body = {}) => postJson(path, body, { 'X-SimpliJutsu': '1' }),

    /**
     * ComfyUI's event socket. JSON frames reach onMessage as {type, data}; binary frames (previews)
     * are dropped. `onOpen` and `onClose` let a watcher notice a drop. Returns close().
     */
    openSocket(clientId, onMessage, { onOpen, onClose } = {}) {
      const origin = base || globalThis.location?.origin || '';
      const url = `${origin.replace(/^http/, 'ws')}/ws?clientId=${encodeURIComponent(clientId)}`;
      const socket = new WebSocket(url);
      socket.onopen = () => onOpen?.();
      socket.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        const message = parse(event.data);
        if (message && typeof message.type === 'string') onMessage(message);
      };
      socket.onclose = () => onClose?.();
      return () => {
        socket.onclose = null;
        socket.close();
      };
    },
  };
}

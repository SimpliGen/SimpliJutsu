// A stand-in for the toolkit's `simpligen` object, for the host's tests. Every call is
// recorded as { method, args } in `calls`; an answer comes from `answers[method]`
// (a value, or a function of the args; a function may throw or reject). `emit` fires
// what `on` subscribed (`media.backgroundModel` included: `emit` it with the model's state).

const METHODS = {
  app: ['info', 'ready', 'copyText'],
  ui: ['toast', 'openExternal'],
  storage: ['get', 'set', 'delete', 'writeFile', 'readFile', 'listFiles', 'deleteFile'],
  files: ['pick', 'info'],
  gallery: ['save', 'delete'],
  presets: ['list', 'readiness', 'install', 'pause', 'resume', 'estimate', 'watch', 'unwatch'],
  queue: ['submit', 'watch', 'status', 'cancel'],
  media: ['probe', 'trim', 'cuts', 'filmstrip', 'delete', 'removeBackground', 'removeBackgroundModel', 'installRemoveBackgroundModel'],
  characters: ['list', 'pick', 'sheet'],
};

/** An error shaped like the toolkit's ToolkitError. */
export function toolkitError(code, message = code) {
  const err = new Error(message);
  err.name = 'ToolkitError';
  err.code = code;
  return err;
}

export function fakeSg(answers = {}) {
  const calls = [];
  const listeners = new Map();
  const sg = { calls };
  for (const [area, names] of Object.entries(METHODS)) {
    sg[area] = {};
    for (const name of names) {
      const method = `${area}.${name}`;
      sg[area][name] = async (args) => {
        calls.push({ method, args });
        const answer = answers[method];
        return typeof answer === 'function' ? answer(args) : answer ?? null;
      };
    }
  }
  sg.on = (event, fn) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(fn);
    return () => listeners.get(event)?.delete(fn);
  };
  sg.emit = (event, data) => {
    for (const fn of listeners.get(event) ?? []) fn(data);
  };
  sg.listenerCount = (event) => listeners.get(event)?.size ?? 0;
  /** The calls of one method, in order. */
  sg.callsOf = (method) => calls.filter((c) => c.method === method).map((c) => c.args);
  return sg;
}

/** Let pending promise callbacks run. */
export const settle = () => new Promise((resolve) => setImmediate(resolve));

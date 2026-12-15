// A clip SimpliGen hands over: "Open in SimpliJutsu" on a Gallery video or a result
// (the manifest's `sendTo`). The `sendTo` event carries a HeldFile; the latest video is
// the snapshot `{ n, handle }`, `n` counting hand-overs from 1 so the same clip sent
// twice still loads twice. The editor loads it like a picked clip (hostContract.mjs,
// `useIncomingClip`). SimpliGen queues events until the page calls app.ready, so
// listening from the host's creation misses nothing.

/**
 * @param {object} deps
 * @param {object} deps.sg  the toolkit's `simpligen` object
 * @param {{remember: (file: object) => void}} deps.files  clips.mjs createFileCache
 */
export function createIncomingClip({ sg, files }) {
  const listeners = new Set();
  let snapshot = null;
  let n = 0;

  const off = sg.on('sendTo', (event) => {
    const file = event?.file;
    if (!file || file.kind !== 'video' || typeof file.handle !== 'string' || !file.handle) return;
    files.remember(file);
    n += 1;
    snapshot = { n, handle: file.handle };
    for (const fn of [...listeners]) fn();
  });

  return {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      listeners.clear();
      off();
    },
  };
}

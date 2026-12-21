// A file the ComfyUI host holds is named by a handle: `input/simplijutsu/...` or
// `output/simplijutsu/...` (forward slashes, relative to ComfyUI's input or output folder).
// These helpers turn a handle into what ComfyUI's own endpoints take and back.

const split = (handle, root) => {
  if (typeof handle !== 'string' || !handle.startsWith(`${root}/`)) return null;
  const rest = handle.slice(root.length + 1);
  const cut = rest.lastIndexOf('/');
  return { filename: rest.slice(cut + 1), subfolder: cut < 0 ? '' : rest.slice(0, cut) };
};

/** The name ComfyUI's loader nodes take for an input handle (`simplijutsu/uploads/a b.mp4`). */
export function uploadNameOf(handle) {
  if (typeof handle !== 'string' || !handle.startsWith('input/')) {
    throw new Error(`not an input handle: ${handle}`);
  }
  return handle.slice('input/'.length);
}

/** The `/view` URL that streams a handle's file; each part is URI-encoded. */
export function viewUrlOf(handle) {
  const root = typeof handle === 'string' && handle.startsWith('output/') ? 'output' : 'input';
  const parts = split(handle, root);
  if (!parts) throw new Error(`not a handle: ${handle}`);
  return `/view?filename=${encodeURIComponent(parts.filename)}`
    + `&subfolder=${encodeURIComponent(parts.subfolder)}&type=${root}`;
}

/**
 * The handle for a file as ComfyUI names it (`/history` outputs). ComfyUI on Windows
 * answers the subfolder with backslashes (its save path goes through os.path.normpath),
 * and a handle always has forward slashes, so they are turned here.
 */
export function handleFromComfy({ filename, subfolder = '', type }) {
  if (type !== 'input' && type !== 'output') throw new Error(`not a kept file type: ${type}`);
  return [type, String(subfolder).replace(/\\/g, '/'), filename].filter((part) => part !== '').join('/');
}

/** The two folders of a take: where its working files go, and where its results land. */
export function takeDirs(takeId) {
  return { work: `input/simplijutsu/runs/${takeId}`, out: `output/simplijutsu/${takeId}` };
}

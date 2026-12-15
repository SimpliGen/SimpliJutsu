// The SimpliGen host's files: picking and probing a clip, pictures, the address a
// page loads a held file from, and the clip's frame strip. A clip or picture is a
// file SimpliGen holds for the plugin; the editor's `path` is its handle.
//
// A plugin cannot take a file dropped from Explorer (SimpliGen hands a plugin only
// files the user picked), so a dropped File is refused: `onDropRefused` tells the
// user once and the call rejects with code 'drop_unsupported'.

/** The error a dropped file is refused with. */
export function dropUnsupported() {
  const err = new Error('A dropped file cannot be used here. Choose the file instead.');
  err.code = 'drop_unsupported';
  return err;
}

const fileTail = '/@file/';

/**
 * What the host knows about the files it holds: each handle's address and name, from
 * every HeldFile SimpliGen gave it. A handle it has not seen is addressed the way the
 * others are (`<prefix>/@file/<handle>`), learnt from the first one seen, else from
 * the page's own address.
 * @param {{baseHref?: string|null}} [opts]  the page's address (default: location.href)
 */
export function createFileCache({ baseHref = globalThis.location?.href ?? null } = {}) {
  const byHandle = new Map();
  let prefix = null;

  const prefixFrom = (url, handle) => {
    const tail = `${fileTail}${handle}`;
    return typeof url === 'string' && url.endsWith(tail) ? url.slice(0, url.length - handle.length) : null;
  };

  function pagePrefix() {
    if (!baseHref) return null;
    try {
      return new URL(fileTail, baseHref).href;
    } catch {
      return null;
    }
  }

  return {
    /** Keep what a HeldFile (or a job result) says about its handle. */
    remember(file) {
      if (!file || typeof file.handle !== 'string' || !file.handle) return;
      const known = byHandle.get(file.handle) ?? {};
      byHandle.set(file.handle, {
        url: typeof file.url === 'string' && file.url ? file.url : known.url ?? null,
        name: typeof file.name === 'string' && file.name ? file.name : known.name ?? null,
      });
      prefix = prefix ?? prefixFrom(file.url, file.handle);
    },
    urlOf(handle) {
      if (typeof handle !== 'string' || !handle) return '';
      const known = byHandle.get(handle)?.url;
      if (known) return known;
      const base = prefix ?? pagePrefix();
      return base ? `${base}${handle}` : '';
    },
    nameOf(handle) {
      return byHandle.get(handle)?.name ?? null;
    },
  };
}

/**
 * The picture a picked Character Studio character fills a slot with: its sheet,
 * carrying the character's id. Null when cancelled or the character has no sheet.
 * @param {{id: string, name: string, sheet: {handle: string}|null}|null} picked
 */
export function pictureOfCharacter(picked) {
  const handle = picked?.sheet?.handle;
  if (typeof handle !== 'string' || !handle) return null;
  return { path: handle, name: picked.name ?? '', characterId: picked.id };
}

const isHandle = (v) => typeof v === 'string' && v.length > 0;

/**
 * @param {object} deps
 * @param {object} deps.sg            the toolkit's `simpligen` object
 * @param {ReturnType<typeof createFileCache>} deps.files
 * @param {() => void} [deps.onDropRefused]
 */
export function createClipActions({ sg, files, onDropRefused = () => {} }) {
  const shapes = new Map();

  function refuseDrop() {
    try { onDropRefused(); } catch { /* telling the user is best effort */ }
    return Promise.reject(dropUnsupported());
  }

  /** The clip's shape, probed once per handle. */
  async function shapeOf(handle) {
    if (!shapes.has(handle)) shapes.set(handle, await sg.media.probe({ handle }));
    return shapes.get(handle);
  }

  async function nameOf(handle) {
    const known = files.nameOf(handle);
    if (known) return known;
    try {
      const info = await sg.files.info({ handle });
      files.remember({ handle, name: info?.name, url: info?.url });
      return info?.name || handle;
    } catch {
      return handle;
    }
  }

  async function pick(kinds) {
    const held = await sg.files.pick({ from: ['computer', 'gallery'], kinds });
    if (!held) return null;
    files.remember(held);
    return held;
  }

  return {
    shapeOf,

    /** Needs a click. A clip from this PC or the Gallery, or null when cancelled. */
    async pickClip() {
      return (await pick(['video']))?.handle ?? null;
    },

    /** The clip's shape and hard cuts (ClipInfo). */
    probeClip(fileOrHandle) {
      if (!isHandle(fileOrHandle)) return refuseDrop();
      return (async () => {
        const handle = fileOrHandle;
        const shape = await shapeOf(handle);
        const cuts = await sg.media.cuts({ handle }).catch(() => []);
        return {
          path: handle,
          name: await nameOf(handle),
          seconds: Number(shape?.seconds) || 0,
          width: Number(shape?.width) || 0,
          height: Number(shape?.height) || 0,
          hasAudio: Boolean(shape?.hasAudio),
          cuts: Array.isArray(cuts) ? cuts : [],
        };
      })();
    },

    /** Needs a click. A picture from this PC or the Gallery, or null when cancelled. */
    async pickPicture() {
      const held = await pick(['image']);
      return held ? { path: held.handle, name: held.name } : null;
    },

    /** Needs a click. A Character Studio character's sheet, or null. */
    async pickCharacterPicture() {
      const picked = await sg.characters.pick();
      if (picked?.sheet) files.remember(picked.sheet);
      return pictureOfCharacter(picked);
    },

    /** A dropped picture is refused; a held handle is taken as it is. */
    attachPicture(file) {
      if (!isHandle(file)) return refuseDrop();
      return Promise.resolve({ path: file, name: files.nameOf(file) ?? file });
    },

    mediaUrl: (handle) => files.urlOf(handle),

    /**
     * The clip's frames side by side for the timeline, or null when it cannot be made
     * (the timeline then shows no frames). A tile is `height` tall and as wide as the
     * clip's ratio makes it.
     */
    async clipStrip(handle, { count, height }) {
      try {
        const strip = await sg.media.filmstrip({ handle, count, height });
        if (!strip?.url) return null;
        const shape = await shapeOf(handle);
        const ratio = shape?.width > 0 && shape?.height > 0 ? shape.width / shape.height : 16 / 9;
        return { url: strip.url, count: strip.frames, tileWidth: Math.round(height * ratio), tileHeight: height };
      } catch {
        return null;
      }
    },
  };
}

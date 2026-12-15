// The page's wiring to SimpliGen, kept apart from React and the DOM so node --test reads
// it with the fake toolkit: the toast for a dropped file, the theme tokens, following
// SimpliGen's language, the host the editor sees in the language shown now, the guide
// panel's open guide, and telling SimpliGen the page has drawn.

/**
 * What the host's `onDropRefused` does in SimpliGen: a plugin cannot take a file dropped
 * from Explorer, and a drop cannot open SimpliGen's picker (the picker needs a click or a
 * key press), so the user is told to use the button. No picker opens. The text is read
 * when the drop happens, so it is in the language shown then.
 * @param {{sg: object, translator: {t: Function}}} deps
 */
export function dropRefusedToast({ sg, translator }) {
  return () => {
    const text = translator.t('drop.usePicker', 'Use the button to choose the file. SimpliGen cannot take a file dropped from Explorer yet.');
    Promise.resolve()
      .then(() => sg.ui.toast({ text, kind: 'info' }))
      .catch(() => { /* telling the user is best effort */ });
  };
}

/**
 * Writes SimpliGen's design tokens (AppInfo.theme: custom property name to value) on a
 * style declaration, `document.documentElement.style` in the page. Only `--` names with
 * string values are written.
 * @param {Record<string, string>|null|undefined} theme
 * @param {{setProperty: (name: string, value: string) => void}|null|undefined} style
 */
export function applyTheme(theme, style) {
  if (!theme || typeof theme !== 'object' || !style) return;
  for (const [name, value] of Object.entries(theme)) {
    if (name.startsWith('--') && typeof value === 'string') style.setProperty(name, value);
  }
}

/**
 * Follows SimpliGen's language: the translator moves, then `onChange(language)` lets the
 * page draw again. Returns the unsubscribe.
 * @param {{sg: object, translator: {setLanguage: Function}, onChange: (language: string) => void}} deps
 */
export function followLanguage({ sg, translator, onChange }) {
  return sg.on('languageChanged', (event) => {
    const language = event?.language;
    if (typeof language !== 'string' || !language) return;
    translator.setLanguage(language);
    onChange(language);
  });
}

/**
 * The host the editor sees, for the language shown now: a new object (the editor reads a
 * new host as a language change) whose `t` reads the translator, with every other member
 * the host's own, so no store, run or session is made again.
 * @template {object} H
 * @param {H} host
 * @param {{t: Function}} translator
 * @returns {H}
 */
export function hostInLanguage(host, translator) {
  return { ...host, t: (key, fallback, vars) => translator.t(key, fallback, vars) };
}

/** The guide the panel shows (its Markdown), or null when closed. A small external store. */
export function createGuidePanel() {
  const listeners = new Set();
  let text = null;
  const publish = (next) => {
    text = next;
    for (const fn of [...listeners]) fn();
  };
  return {
    open: (guide) => publish(typeof guide === 'string' && guide ? guide : null),
    close: () => publish(null),
    getSnapshot: () => text,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Tells SimpliGen the page has drawn, so it drops its loading veil and sends queued events. */
export function markReady(sg) {
  Promise.resolve()
    .then(() => sg.app.ready())
    .catch((error) => console.error('SimpliJutsu: app.ready failed', error));
}

/**
 * `markReady` at most once, however many places ask (the first render, an error
 * boundary, a start that failed): SimpliGen's veil is lifted once.
 * @returns {() => void}
 */
export function readyOnce(sg) {
  let told = false;
  return () => {
    if (told) return;
    told = true;
    markReady(sg);
  };
}

/**
 * The page is closing: unmount the studio first, so a delete still waiting for its undo
 * is committed by the editor's own cleanup while the host still answers, then let the
 * host go (it stops listening and writes a waiting session save).
 * @param {{root: {unmount: () => void}, host: {dispose: () => void}}} deps
 */
export function closePage({ root, host }) {
  try {
    root.unmount();
  } catch (error) {
    console.error('SimpliJutsu: unmounting the page failed', error);
  }
  host.dispose();
}

/** The one line a page that could not open shows. */
export const FATAL_FALLBACK = 'SimpliJutsu could not open. Close it and open it again.';

/** The fatal line in the translator's language, or English without one. */
export const fatalLine = (translator) => (translator ? translator.t('page.couldNotOpen', FATAL_FALLBACK) : FATAL_FALLBACK);

/**
 * A page that could not start: one plain line in place of the page (no React, which may
 * be what failed), and SimpliGen is told the page is ready so its loading veil lifts.
 * @param {{container: Element|null, translator?: {t: Function}, ready: () => void}} deps
 */
export function showFatal({ container, translator, ready }) {
  try {
    if (container) {
      const line = container.ownerDocument.createElement('p');
      line.className = 'sj-fatal';
      line.setAttribute('role', 'alert');
      line.textContent = fatalLine(translator);
      container.replaceChildren(line);
    }
  } finally {
    ready();
  }
}

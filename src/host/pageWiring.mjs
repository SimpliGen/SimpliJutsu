// The page's wiring to SimpliGen, kept apart from React and the DOM so node --test reads
// it with the fake toolkit: the toast for a dropped file, following SimpliGen's language,
// and telling SimpliGen the page has drawn. The parts that do not touch SimpliGen are in
// src/shared/page/pageParts.mjs.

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

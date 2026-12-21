// Starts SimpliJutsu in a page ComfyUI serves at /simplijutsu: the browser's language,
// the pack and ComfyUI's version from the server, then the host and slots, and mounts
// the page. Nothing here imports the SimpliGen toolkit.

import React from 'react';
import { createRoot } from 'react-dom/client';
import { BUNDLES } from '../copy/locales.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { closePage, createGuidePanel, showFatal } from '../shared/page/pageParts.mjs';
import { createComfyApi } from './comfyApi.mjs';
import { createComfyHost } from './createComfyHost.mjs';
import { pageLanguage } from './pageLanguage.mjs';
import { createComfySlots } from './slots.jsx';
import ComfyPage from './ComfyPage.jsx';

const browserLanguages = (nav) => (Array.isArray(nav?.languages) && nav.languages.length ? nav.languages : [nav?.language]);

/**
 * @param {object} opts
 * @param {Element} opts.container             where the page mounts
 * @param {Record<string, string>} opts.guides  prompting guide text by mode (copy/guides.mjs)
 * @param {ReturnType<typeof createComfyApi>} [opts.api]
 * A start that fails (no pack from the server) shows one plain line, then rejects with the error.
 */
export async function startComfyStudio({ container, guides, api = createComfyApi() }) {
  let translator = null;
  try {
    const language = pageLanguage(browserLanguages(globalThis.navigator), Object.keys(BUNDLES));
    translator = createTranslator({ bundles: BUNDLES, language });
    if (globalThis.document?.documentElement) globalThis.document.documentElement.lang = language;

    // An unreadable version is "unknown", never "too old" (VersionNotice shows nothing).
    const [pack, stats] = await Promise.all([api.get('/simplijutsu/api/pack'), api.systemStats().catch(() => null)]);

    const guidePanel = createGuidePanel();
    const host = createComfyHost({ api, pack, translator, guides, openGuidePanel: guidePanel.open });
    const slots = createComfySlots({ host, recipes: host.stores.recipes, installs: host.stores.installs, translator });

    const root = createRoot(container);
    root.render(<ComfyPage host={host} slots={slots} guidePanel={guidePanel} comfyVersion={stats?.system?.comfyui_version} />);

    // The page is closing: unmount first (a delete waiting for its undo is committed),
    // then the host stops listening and writes a waiting session save. A page the browser
    // brings back from its cache has a closed host, so it loads afresh.
    globalThis.addEventListener?.('pagehide', () => closePage({ root, host }), { once: true });
    globalThis.addEventListener?.('pageshow', (event) => { if (event.persisted) globalThis.location.reload(); });
    return { host, root };
  } catch (error) {
    showFatal({ container, translator, ready: () => {} });
    throw error;
  }
}

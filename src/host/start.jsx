// Starts SimpliJutsu inside SimpliGen: reads what SimpliGen says about itself (language,
// theme), the session it held, builds the host and slots, and mounts the page. The only
// place, beside the host's own modules, that touches the toolkit's `simpligen` object.

import React from 'react';
import { createRoot } from 'react-dom/client';
import { simpligen, defineInstallButton } from '@simpligen/plugin-toolkit';
import pack from '../../packs/simplijutsu-pack.json' with { type: 'json' };
import { BUNDLES } from '../copy/locales.mjs';
import { createTranslator } from '../copy/translator.mjs';
import { createSimpliGenHost } from './createSimpliGenHost.mjs';
import { SESSION_KEY } from '../shared/session.mjs';
import { createSlots } from './slots.jsx';
import { dropRefusedToast, readyOnce } from './pageWiring.mjs';
import { applyTheme, closePage, createGuidePanel, showFatal } from '../shared/page/pageParts.mjs';
import SimpliJutsuPage from './SimpliJutsuPage.jsx';

/**
 * @param {object} opts
 * @param {Element} opts.container             where the page mounts
 * @param {Record<string, string>} opts.guides  prompting guide text by mode (copy/guides.mjs)
 * @param {object} [opts.sg]                    the toolkit's `simpligen` (a fake in tests)
 * A start that fails shows one plain line and still lifts SimpliGen's loading veil, then
 * rejects with the error.
 */
export async function startSimpliJutsu({ container, guides, sg = simpligen }) {
  const ready = readyOnce(sg);
  let translator = null;
  try {
    defineInstallButton();

    const info = await sg.app.info().catch(() => null);
    applyTheme(info?.theme, globalThis.document?.documentElement?.style);
    translator = createTranslator({ bundles: BUNDLES, language: info?.language || 'en' });
    const initial = await sg.storage.get({ key: SESSION_KEY }).catch(() => null);

    const guidePanel = createGuidePanel();
    const host = createSimpliGenHost({
      sg,
      pack,
      translator,
      session: { initial },
      guides,
      onDropRefused: dropRefusedToast({ sg, translator }),
      openGuidePanel: guidePanel.open,
    });
    const slots = createSlots({ sg, host, translator });

    const root = createRoot(container);
    root.render(
      <SimpliJutsuPage sg={sg} host={host} slots={slots} translator={translator} guidePanel={guidePanel} ready={ready} simpligenVersion={info?.simpligenVersion} />,
    );

    // The page is closing: unmount first (a delete waiting for its undo is committed),
    // then the host stops listening and writes a waiting session save.
    globalThis.addEventListener?.('pagehide', () => closePage({ root, host }), { once: true });
    return { host, root };
  } catch (error) {
    showFatal({ container, translator, ready });
    throw error;
  }
}

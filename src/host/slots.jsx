// SimpliGen's slots for the SimpliJutsu editor (editor/hostContract.mjs, "Slots").
// Each component slot is a function of its context that returns a component of this
// file, so the hooks those components need run inside React.
//
// Every slot composes what SimpliGen already has: its install button (the toolkit's
// <simpligen-install-button>, the same state and Downloads queue as SimpliGen's own),
// its character picker (characters.pick, through host.pickCharacterPicture) and the
// editor's own run button. Nothing here decides readiness or install on its own.
//
// No cloud slot: SimpliJutsu runs on the user's PC only. No take destinations: Send to
// the Video Studio is not in version 1.

import React from 'react';
import { Cpu, Users } from 'lucide-react';
import Button from '../editor/components/Button.jsx';
import { MODES } from '../editor/model/modes.mjs';
import { presetIdOf } from '../shared/recipes.mjs';
import { INSTALL_WATCH_START, installAnnouncement } from '../shared/installAnnounce.mjs';
import './slots.css';

/**
 * The click handler of "From your cast". SimpliGen's character picker needs the click,
 * so `pickCharacterPicture` (which calls characters.pick first) runs synchronously in
 * the handler, before any await. The slot is filled with the character's sheet, carrying
 * its id; a cancel, a character without a sheet or a failure fills nothing.
 * @param {{pickCharacterPicture: () => Promise<{path: string, name: string, characterId: string}|null>, onPick: Function}} deps
 */
export function castPickHandler({ pickCharacterPicture, onPick }) {
  return () => {
    let pending;
    try {
      pending = pickCharacterPicture();
    } catch (err) {
      console.error('[simplijutsu] choosing a character failed', err);
      return;
    }
    Promise.resolve(pending)
      .then((picture) => { if (picture) onPick(picture); })
      .catch((err) => console.error('[simplijutsu] choosing a character failed', err));
  };
}

function FromCast({ pickCharacterPicture, onPick, disabled, t }) {
  return (
    <Button
      kind="quiet"
      icon={<Users size={12} aria-hidden="true" />}
      disabled={disabled}
      onClick={castPickHandler({ pickCharacterPicture, onPick })}
    >
      {t('sources.fromCast', 'From your cast')}
    </Button>
  );
}

function PictureSources({ mode, slot, onPick, disabled, pickCharacterPicture, t }) {
  // Characters are people: offered in Swap a Person only, where the slot's picture shows one.
  // The editor asks once, for the first slot that shows a person, and draws it in the
  // step 1 header.
  if (mode !== 'people' || !MODES[mode]?.slots?.[slot]?.showsPerson) return null;
  return <FromCast pickCharacterPicture={pickCharacterPicture} onPick={onPick} disabled={disabled} t={t} />;
}

/**
 * SimpliGen's install button while the recipe's models are not on this PC, the editor's
 * run button once they are, and that run button disabled while SimpliGen is still
 * checking (the editor's reason line says so). Says "install done" in the editor's live region by
 * installAnnounce.mjs's rule: when this preset turns ready after it was not, never on a
 * first read or a mode switch. Mounted per recipe (keyed by its id), so nothing carries
 * over from another mode.
 */
function ModelsArea({ recipe, onRunLocal, runLabel, disabled, announce, t }) {
  const presetId = presetIdOf(recipe.id);
  const watch = React.useRef(INSTALL_WATCH_START);

  React.useEffect(() => {
    const next = installAnnouncement(watch.current, { presetId, known: recipe.checking !== true, ready: recipe.ready === true });
    watch.current = next.watch;
    if (next.announce) announce?.(t('announce.installDone', 'The models are installed. You can run on this PC.'));
  }, [presetId, recipe.ready, recipe.checking, announce, t]);

  if (!recipe.ready && !recipe.checking) {
    return (
      <div className="sj-install">
        <simpligen-install-button preset={presetId} media-type="video" />
      </div>
    );
  }
  return (
    <Button kind="main" icon={<Cpu size={16} aria-hidden="true" />} disabled={disabled || !recipe.ready} onClick={onRunLocal}>
      {runLabel}
    </Button>
  );
}

/**
 * SimpliGen's slots for `<SimpliJutsuEditor host slots />` (contract version 2). The
 * component slots read copy through the translator, so a language change shows in them
 * on the next render.
 * @param {{host: {pickCharacterPicture: Function}, translator: {t: Function}}} deps
 *   (the page also passes `sg`; no slot calls SimpliGen except through the host)
 * @returns {import('../editor/hostContract.mjs').Slots}
 */
export function createSlots({ host, translator }) {
  const t = translator.t;
  return {
    shell: ({ children }) => <div className="sj-page">{children}</div>,
    pictureSources: (ctx) => <PictureSources {...ctx} pickCharacterPicture={host.pickCharacterPicture} t={t} />,
    modelsArea: (ctx) => <ModelsArea key={ctx.recipe.id} {...ctx} t={t} />,
    takeDestinations: () => [],
  };
}

export default createSlots;

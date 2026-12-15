import React from 'react';

const BODY = Object.freeze({
  people: 'Put a new character in place of someone in the clip.',
  things: 'Turn one thing into another, with the same motion.',
  motion: 'Give the whole scene a new look, keep the movement.',
});

// Empty state: pick what to do. `modes` is an array of mode objects (MODES values).
export default function ModeCards({ modes, onPick, preselected = null, t }) {
  return (
    <div className="gj-modecards" role="group" aria-label={t('modeCards.label', 'Choose what to do')}>
      {modes.map((m) => {
        return (
          <button
            key={m.id}
            type="button"
            className={`gj-modecard${m.id === preselected ? ' is-preselected' : ''}`}
            aria-pressed={m.id === preselected}
            onClick={() => onPick(m.id)}
          >
            <span className="gj-modecard__title">{t(m.labelKey, m.fallbackLabel)}</span>
            <span className="gj-modecard__body">{t(`modeCards.${m.id}.body`, BODY[m.id] ?? '')}</span>
          </button>
        );
      })}
    </div>
  );
}

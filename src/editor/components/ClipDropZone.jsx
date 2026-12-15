import React from 'react';
import { Film } from 'lucide-react';
import Button from './Button.jsx';

// The empty-state drop target. `onFile(file)` gets a dropped or chosen File (the host
// decides what to do with it). States: default, drag over, reading (spinner), rejected
// (`error` text). `accept` lists the file types (mp4, mov).
export default function ClipDropZone({ onFile, accept = 'video/mp4,video/quicktime,.mp4,.mov', isReading = false, error = null, t }) {
  const inputRef = React.useRef(null);
  const [over, setOver] = React.useState(false);
  const cls = ['sj-dropzone', over ? 'is-drag-over' : '', isReading ? 'is-reading' : '', error ? 'is-rejected' : ''].filter(Boolean).join(' ');

  const onDrop = (e) => {
    e.preventDefault();
    setOver(false);
    if (isReading) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) onFile?.(file);
  };
  const onPick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onFile?.(file);
  };

  return (
    <div
      className={cls}
      onDragOver={(e) => { e.preventDefault(); if (!isReading) setOver(true); }}
      onDragLeave={(e) => { if (e.currentTarget.contains(e.relatedTarget)) return; setOver(false); }}
      onDrop={onDrop}
    >
      {isReading ? (
        <div className="sj-dropzone__body" role="status">
          <span className="sj-spinner sj-spinner--22" aria-hidden="true" />
          <span className="sj-dropzone__title">{t('dropzone.reading', 'Reading your clip')}</span>
        </div>
      ) : (
        <div className="sj-dropzone__body">
          <Film size={28} aria-hidden="true" />
          <span className="sj-dropzone__title">{t('dropzone.title', 'Drop a clip here')}</span>
          <span className="sj-dropzone__hint">{t('dropzone.hint', 'MP4 or MOV. You choose the part to change after it loads.')}</span>
          <Button kind="secondary" onClick={() => inputRef.current?.click()}>
            {t('dropzone.browse', 'Choose a clip')}
          </Button>
          {error ? <span className="sj-dropzone__error" role="alert">{error}</span> : null}
        </div>
      )}
      <input ref={inputRef} type="file" accept={accept} className="sj-visually-hidden" tabIndex={-1} onChange={onPick} aria-label={t('dropzone.browse', 'Choose a clip')} />
    </div>
  );
}

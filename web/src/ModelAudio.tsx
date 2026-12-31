import { useState } from 'react';
import { fetchModelSpeech } from './api';
import { playBlob } from './audio';
import { Icon } from './Icon';

/** Plays the correct pronunciation with the tutor's voice. */
export function ModelAudio({ text, label = 'Escuchar modelo' }: { text: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <button
        type="button"
        disabled={busy || !text.trim()}
        onClick={() => {
          setBusy(true);
          setError('');
          fetchModelSpeech(text)
            .then((blob) => void playBlob(blob).catch(() => {}), (e: Error) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <Icon name="speaker" /> {label}
      </button>
      {error && <span role="alert" className="error-text"> {error}</span>}
    </>
  );
}

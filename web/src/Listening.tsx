import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { TutorStatus } from '../../shared/tutor';
import { fetchModelSpeech } from './api';
import { playBlob, stopPlayback } from './audio';
import { compareSentence, type Comparison, type Part } from './dictation';
import { Icon } from './Icon';
import { LEVEL_LABELS, nextPhrase, type PhraseLevel } from './phrases';

const LEVELS = Object.keys(LEVEL_LABELS) as PhraseLevel[];

interface Props {
  tutor: TutorStatus | null;
  visible: boolean;
  onModels: () => void;
}

/** Listen to a sentence and write it down. The sentence stays out of the page until it is checked. */
export function Listening({ tutor, visible, onModels }: Props) {
  const [level, setLevel] = useState<PhraseLevel>('facil');
  const [phrase, setPhrase] = useState(() => nextPhrase('facil', []));
  const seen = useRef([phrase]);
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<Comparison | null>(null);
  const [loading, setLoading] = useState(false);
  const [played, setPlayed] = useState(false);
  const [error, setError] = useState('');
  /** Audio of the current phrase, by speed. */
  const cache = useRef(new Map<string, Blob>());
  /** Bumped whenever an answer still on its way must no longer be played. */
  const request = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  function silence() {
    request.current++;
    stopPlayback();
    setLoading(false);
  }

  useEffect(() => {
    if (!visible) return;
    return () => {
      silence();
      // The voice or its speed may be changed in another section.
      cache.current.clear();
    };
  }, [visible]);

  useEffect(() => {
    if (result) heading.current?.focus();
  }, [result]);

  async function listen(text: string, slow: boolean) {
    const turn = ++request.current;
    const key = `${slow}|${text}`;
    setError('');
    let blob = cache.current.get(key);
    if (!blob) {
      setLoading(true);
      try {
        blob = await fetchModelSpeech(text, slow);
      } catch (e) {
        if (turn !== request.current) return;
        setLoading(false);
        const reason = e instanceof TypeError ? 'No puedo conectar con el servidor.' : (e as Error).message;
        setError(`${reason} Pulsa el botón para intentarlo de nuevo.`);
        return;
      }
      cache.current.set(key, blob);
      if (turn !== request.current) return;
    }
    setLoading(false);
    try {
      await playBlob(blob);
      if (turn === request.current) setPlayed(true);
    } catch {
      if (turn !== request.current) return;
      cache.current.delete(key);
      setError('El navegador no pudo reproducir el audio. Pulsa el botón para intentarlo de nuevo.');
    }
  }

  function load(from: PhraseLevel) {
    const next = nextPhrase(from, seen.current);
    seen.current.push(next);
    silence();
    cache.current.clear();
    setPhrase(next);
    setTyped('');
    setResult(null);
    setPlayed(false);
    setError('');
    return next;
  }

  function another() {
    const next = load(level);
    input.current?.focus();
    void listen(next, false);
  }

  function check() {
    if (!result && typed.trim()) setResult(compareSentence(phrase, typed));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    check();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    check();
  }

  const footer = <p className="muted">Todo se procesa en tu ordenador.</p>;

  if (!tutor) return <p className="loading" role="status">Comprobando la voz del tutor…</p>;

  if (!tutor.simulated && tutor.voices.length === 0) {
    return (
      <>
        <section aria-labelledby="voice-title">
          <h2 id="voice-title">Falta instalar la voz</h2>
          <p>Para este ejercicio hace falta la voz del tutor, que lee las frases en voz alta.</p>
          <ol>
            <li>Abre «Modelos».</li>
            <li>En «Voz del tutor», pulsa «Descargar…» en Supertonic 3 (recomendada) y confirma.</li>
            <li>Vuelve a «Escucha» cuando ponga «Instalado».</li>
          </ol>
          <p>Internet solo hace falta para esa descarga, y antes de empezar se te pide confirmación.</p>
          <button type="button" className="primary" onClick={onModels}>Ir a Modelos</button>
        </section>
        {footer}
      </>
    );
  }

  const play = (slow: boolean) => {
    if (!loading) void listen(phrase, slow);
  };

  return (
    <>
      <section aria-labelledby="listen-title">
        <h2 id="listen-title">Escucha y escribe</h2>
        <p>Escucha la frase en inglés, escríbela y comprueba qué has entendido.</p>
        <fieldset className="levels">
          <legend>Nivel</legend>
          {LEVELS.map((id) => (
            <label key={id}>
              <input
                type="radio"
                name="listening-level"
                checked={level === id}
                onChange={() => {
                  setLevel(id);
                  load(id);
                }}
              />
              {LEVEL_LABELS[id]}
            </label>
          ))}
        </fieldset>
        <div className="row" aria-busy={loading}>
          <button type="button" className="primary big" aria-disabled={loading} onClick={() => play(false)}>
            <Icon name="play" /> {played ? 'Volver a escuchar' : 'Escuchar'}
          </button>
          <button type="button" aria-disabled={loading} onClick={() => play(true)}>
            <Icon name="slow" /> Más despacio
          </button>
          <span className={loading ? 'loading' : undefined} role="status">{loading && 'Preparando la voz…'}</span>
        </div>
        {error && <p className="banner error" role="alert">{error}</p>}

        <form onSubmit={submit}>
          <label htmlFor="heard">Escribe lo que has oído</label>
          <textarea
            id="heard"
            ref={input}
            lang="en"
            rows={2}
            maxLength={300}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            autoComplete="off"
            readOnly={!!result}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {!result && (
            <div className="row">
              <button type="submit" className="primary" disabled={!typed.trim()}>Comprobar</button>
              <button type="button" onClick={another}>Otra frase</button>
            </div>
          )}
        </form>
      </section>

      {result && (
        <section aria-labelledby="check-title">
          <h2 id="check-title" ref={heading} tabIndex={-1}>Resultado</h2>
          <p className="verdict">{verdict(result)}</p>
          <ul className="diff">
            {result.parts.map((part, i) => (
              <DiffWord key={i} part={part} />
            ))}
          </ul>
          <h3>Frase correcta</h3>
          <p className="target" lang="en">{phrase}</p>
          <button type="button" className="primary" onClick={another}>Otra frase</button>
        </section>
      )}
      {footer}
    </>
  );
}

function verdict({ perfect, correct, total, extra }: Comparison): string {
  if (perfect) return '¡Todo correcto!';
  const spare = extra === 0 ? '' : extra === 1 ? ' Sobra 1 palabra.' : ` Sobran ${extra} palabras.`;
  return `Has acertado ${correct} de ${total} palabras.${spare}`;
}

/** Symbol and label accompany the colour; screen readers get one plain sentence per word. */
function DiffWord({ part: { kind, expected, typed } }: { part: Part }) {
  const en = (word: string) => <span lang="en">{word}</span>;
  const [symbol, label] = {
    ok: ['✓', 'acertada'],
    missing: ['+', 'falta'],
    extra: ['−', 'sobra'],
    changed: ['✗', 'cambiada'],
  }[kind] as [string, string];
  return (
    <li className={kind}>
      <span aria-hidden="true">
        {symbol}{' '}
        {kind === 'ok' || kind === 'missing' ? en(expected) : <del lang="en">{typed}</del>}
        {kind === 'changed' && <> → {en(expected)}</>}
      </span>
      <small aria-hidden="true">{label}</small>
      <span className="sr-only">
        {en(kind === 'extra' ? typed : expected)}: {kind === 'changed' ? <>escribiste {en(typed)}</> : label}
      </span>
    </li>
  );
}

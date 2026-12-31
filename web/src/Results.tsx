import { useState } from 'react';
import type { AssessmentResult, Correction, WordStatus } from '../../shared/types';
import { play } from './audio';
import { Icon } from './Icon';
import type { PracticeItem } from './practice';
import { isFocus } from './Target';
import { Badge, STATUS, WordDetails, heardText, ipa } from './Words';

export type Scored = Extract<AssessmentResult, { kind: 'scored' }>;

function CorrectionCard({ c, scored, audio, main }: { c: Correction; scored: Scored; audio: Float32Array; main?: boolean }) {
  const phone = scored.words[c.wordIndex]!.phones[c.phoneIndex]!;
  return (
    <article className={main ? 'correction main' : 'correction'}>
      <h3>
        {main ? 'Corrige esto primero: ' : ''}
        {c.title} en «<span lang="en">{c.word}</span>»
      </h3>
      <p>
        Esperado {ipa(c.expected)} · Oído {heardText(phone)}
      </p>
      <p>{c.tip}</p>
      {c.examples.length > 0 && (
        <p className="muted">
          Ejemplos: <span lang="en">{c.examples.join(' · ')}</span>
        </p>
      )}
      <button type="button" onClick={() => play(audio, phone.startMs, phone.endMs)}>
        <Icon name="play" /> Escuchar tu sonido
      </button>
    </article>
  );
}

function compare(now: Scored, before: Scored): string {
  const count = (r: Scored, s: WordStatus) => r.words.filter((w) => w.status === s).length;
  const changes = now.words.flatMap((word, i) => {
    const old = before.words[i];
    return old && old.status !== word.status
      ? [`«${word.text}»: ${STATUS[old.status].label} → ${STATUS[word.status].label}`]
      : [];
  });
  const summary = `Palabras para corregir: antes ${count(before, 'error')}, ahora ${count(now, 'error')}.`;
  return changes.length ? `${summary} ${changes.join('; ')}.` : `${summary} Sin cambios por palabra.`;
}

interface Props {
  scored: Scored;
  previous: Scored | null;
  audio: Float32Array;
  focus: string | undefined;
  phrase: PracticeItem | null;
  onPractise: (item: PracticeItem) => void;
}

export function Results({ scored, previous, audio, focus, phrase, onPractise }: Props) {
  const focusIndex = scored.words.findIndex((w) => isFocus(w.text, focus));
  const firstProblem = scored.main?.wordIndex ?? Math.max(0, focusIndex);
  const [selected, setSelected] = useState(firstProblem);
  const word = scored.words[selected] ?? scored.words[0]!;

  return (
    <section aria-labelledby="results-title">
      <h2 id="results-title">Resultado</h2>
      {!scored.thresholds.reliable && !scored.thresholds.calibrated && (
        <p className="notice">
          Umbrales sin calibrar (versión {scored.thresholds.version}): toma las correcciones como orientación.
        </p>
      )}
      {scored.shortContext && (
        <div className="notice">
          <p>
            Para corregirte con fiabilidad necesito una frase corta (al menos 3 palabras). Con palabras sueltas no
            marco errores, solo dudas.
          </p>
          {phrase && (
            <button type="button" className="primary" onClick={() => onPractise(phrase)}>
              Practicar con «<span lang="en">{phrase.text}</span>»
            </button>
          )}
        </div>
      )}
      <ul className="words">
        {scored.words.map((w, i) => (
          <li key={i}>
            <button type="button" className={`word ${w.status}`} aria-pressed={i === selected} onClick={() => setSelected(i)}>
              <strong lang="en">{isFocus(w.text, focus) ? <mark>{w.text}</mark> : w.text}</strong>
              <Badge status={w.status} />
            </button>
          </li>
        ))}
      </ul>

      {scored.main ? (
        <CorrectionCard c={scored.main} scored={scored} audio={audio} main />
      ) : (
        !scored.shortContext && (
          <p>
            No he detectado ninguno de los errores que puedo reconocer. Eso no significa que la pronunciación sea
            correcta.
          </p>
        )
      )}
      {scored.secondary.length > 0 && (
        <details>
          <summary>Otras correcciones ({scored.secondary.length})</summary>
          {scored.secondary.map((c, i) => (
            <CorrectionCard key={i} c={c} scored={scored} audio={audio} />
          ))}
        </details>
      )}
      {previous && <p className="notice">{compare(scored, previous)}</p>}

      <WordDetails word={word} audio={audio} />
    </section>
  );
}

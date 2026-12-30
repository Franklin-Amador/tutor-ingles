import { useState } from 'react';
import type { AssessmentResult, Correction, PhoneResult, WordStatus } from '../../shared/types';
import { play } from './audio';
import type { PracticeItem } from './practice';
import { isFocus } from './Target';

export type Scored = Extract<AssessmentResult, { kind: 'scored' }>;

/** Symbol and text always accompany the colour. */
const STATUS: Record<WordStatus, { symbol: string; label: string }> = {
  ok: { symbol: '✓', label: 'bien' },
  dudoso: { symbol: '?', label: 'no estoy seguro' },
  error: { symbol: '✗', label: 'para corregir' },
  no_evaluada: { symbol: '–', label: 'no evaluada' },
};

function Badge({ status }: { status: WordStatus }) {
  return (
    <span className={`badge ${status}`}>
      <span aria-hidden="true">{STATUS[status].symbol}</span> {STATUS[status].label}
    </span>
  );
}

const ipa = (text: string) => <span className="ipa">/{text}/</span>;

function heardText(phone: PhoneResult) {
  if (phone.heard === null) return '—';
  return phone.heard === '' ? '(nada)' : ipa(phone.heard);
}

function CorrectionCard({ c, scored, audio, main }: { c: Correction; scored: Scored; audio: Float32Array; main?: boolean }) {
  const phone = scored.words[c.wordIndex]!.phones[c.phoneIndex]!;
  return (
    <article className={main ? 'correction main' : 'correction'}>
      <h3>
        {main ? 'Corrige esto primero: ' : ''}
        {c.title} en «{c.word}»
      </h3>
      <p>
        Esperado {ipa(c.expected)} · Oído {heardText(phone)}
      </p>
      <p>{c.tip}</p>
      {c.examples.length > 0 && <p className="muted">Ejemplos: {c.examples.join(' · ')}</p>}
      <button type="button" onClick={() => play(audio, phone.startMs, phone.endMs)}>
        ▶ Escuchar tu sonido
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
      {!scored.thresholds.calibrated && (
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
              Practicar con «{phrase.text}»
            </button>
          )}
        </div>
      )}
      <ul className="words">
        {scored.words.map((w, i) => (
          <li key={i}>
            <button type="button" className={`word ${w.status}`} aria-pressed={i === selected} onClick={() => setSelected(i)}>
              <strong>{isFocus(w.text, focus) ? <mark>{w.text}</mark> : w.text}</strong>
              <Badge status={w.status} />
            </button>
          </li>
        ))}
      </ul>

      {scored.main ? (
        <CorrectionCard c={scored.main} scored={scored} audio={audio} main />
      ) : (
        !scored.shortContext && (
          <p>No he detectado errores claros. Los sonidos marcados «no estoy seguro» no se consideran errores.</p>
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

      <h3>Sonidos de «{word.text}»</h3>
      {word.phones.length === 0 ? (
        <p>Esta palabra no está en el diccionario de pronunciación y no se evalúa.</p>
      ) : (
        <>
          {word.startMs !== null && (
            <button type="button" onClick={() => play(audio, word.startMs!, word.endMs!)}>
              ▶ Escuchar la palabra
            </button>
          )}
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Esperado</th>
                  <th scope="col">Oído</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Tu audio</th>
                </tr>
              </thead>
              <tbody>
                {word.phones.map((p, i) => (
                  <tr key={i}>
                    <td>{ipa(p.expected)}</td>
                    <td>{heardText(p)}</td>
                    <td>
                      <Badge status={p.status} />
                    </td>
                    <td>
                      <button type="button" aria-label={`Escuchar el sonido ${p.expected}`} onClick={() => play(audio, p.startMs, p.endMs)}>
                        ▶
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

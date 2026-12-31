/**
 * The conversation state machine. All engines are injected. Every asynchronous step carries the
 * `epoch` it started in, so anything that finishes after an interrupt or a disconnect is ignored.
 */
import {
  CONVERSATION,
  type ConversationState,
  type ServerMessage,
  type Settings,
  type SummaryItem,
} from '../../shared/tutor.js';
import type { Correction } from '../../shared/types.js';
import { LIMITS } from '../../shared/types.js';
import type { Assessor } from '../assessor.js';
import type { ChatMessage, GenerationStats, LlmEngine } from '../llm/types.js';
import type { ScoringConfig } from '../pronunciation/config.js';
import { TextError } from '../pronunciation/assess.js';
import { SCENARIOS, buildMessages, trimHistory } from '../prompts/tutor.js';
import type { SttEngine } from '../stt/types.js';
import type { TtsEngine } from '../tts/types.js';
import type { VadEngine } from '../vad/types.js';
import { createTurnDetector } from '../vad/turn.js';
import { extractChunk, type Chunk } from './chunk.js';
import { createQueue, type Queue } from './queue.js';
import { carrier, repeatVerdict, review, strictConfig, targetOf, type Target } from './review.js';
import * as say from './templates.js';
import { MAX_REPLY, createSentenceSplitter, isGarbage } from './text.js';

export interface SessionDeps {
  stt: SttEngine;
  tts: TtsEngine;
  vad: VadEngine;
  llm: LlmEngine;
  assessor: Assessor;
  config: ScoringConfig;
  settings(): Settings;
  send(message: ServerMessage): void;
  sendAudio(samples: Float32Array): void;
  now?(): number;
  tailMs?: number;
  maxAttempts?: number;
  /** Extra time after the expected end of playback before we stop waiting for the client. */
  playbackGraceMs?: number;
  /** Feed the finished reply to the prompt cache while it is being played. */
  prefill?: boolean;
  /** Debug log of per-stage timings. */
  debug?(line: string): void;
}

interface Reply {
  queue: Queue<string>;
  abort: AbortController;
}

interface Repeat {
  chunk: Chunk;
  word: string;
  target: Target;
  /** Its line in the summary, updated with how the repetitions go. */
  item: SummaryItem;
  attempts: number;
  /** The answer prepared while correcting. */
  reply: Reply;
}

const MAX_PENDING_CHUNKS = 60;
const MAX_LOG = 40;

type Kind = 'reply' | 'correction' | 'feedback' | 'system';

export function createSession(deps: SessionDeps) {
  const now = deps.now ?? Date.now;
  const tailMs = deps.tailMs ?? CONVERSATION.tailMs;
  const maxAttempts = deps.maxAttempts ?? 2;
  const debug = deps.debug ?? (() => {});
  /** Timings of the turn in progress, in ms since the user's turn ended; logged at the first voice. */
  let trace: { start: number; stages: string[] } | null = null;
  const mark = (stage: string) => {
    if (trace && !trace.stages.some((s) => s.startsWith(`${stage}=`))) {
      trace.stages.push(`${stage}=${Math.round(performance.now() - trace.start)}ms`);
    }
  };
  const detector = createTurnDetector(() => deps.settings().silenceMs);

  let state: ConversationState | 'idle' = 'idle';
  let epoch = 0;
  let closed = false;
  let turn = 0;
  let bubble = 0;
  let variety = 0;
  let ignoreUntil = 0;
  let history: ChatMessage[] = [];
  let repeat: Repeat | null = null;
  let reply: Reply | null = null;
  let lastConfusion: string | null = null;
  const log: SummaryItem[] = [];

  let listenChain: Promise<void> = Promise.resolve();
  let pendingChunks = 0;
  /** Speech being sent; `timer` is set once it has all been sent. */
  let playback: { next: ConversationState; seconds: number; timer: NodeJS.Timeout | null } | null = null;
  const running = new Set<Promise<void>>();

  const stale = (at: number) => closed || at !== epoch;

  function setState(next: ConversationState): void {
    state = next;
    deps.send({
      type: 'state',
      state: next,
      ...(next === 'repeat' && repeat ? { chunk: repeat.chunk.text, word: repeat.word } : {}),
    });
  }

  /** Opens the microphone again, in normal or repeat mode. */
  function listen(next: ConversationState): void {
    detector.reset();
    void deps.vad.reset().catch(() => {});
    setState(next);
  }

  function fail(at: number, message: string, error: unknown): void {
    if (stale(at)) return;
    console.error(error);
    deps.send({ type: 'error', message });
    dropReplies();
    listen('listening');
  }

  function dropReplies(): void {
    reply?.abort.abort();
    reply = null;
    repeat?.reply.abort.abort();
    repeat = null;
  }

  function track(work: Promise<unknown>): void {
    const task: Promise<void> = work.then(
      () => void running.delete(task),
      (error) => {
        running.delete(task);
        console.error(error);
      },
    );
    running.add(task);
  }

  function run(work: (at: number) => Promise<void>): void {
    const at = epoch;
    track(work(at).catch((error) => fail(at, 'Algo ha fallado al procesar el turno. Inténtalo de nuevo.', error)));
  }

  /** Speaks sentences as they become available. Returns what was actually said. */
  async function speak(at: number, kind: Kind, sentences: Queue<string> | string[]): Promise<string> {
    let spoken = '';
    let id = 0;
    let index = 0;
    for (;;) {
      const text = Array.isArray(sentences) ? (sentences[index++] ?? null) : await sentences.next();
      if (stale(at) || text === null) return spoken;
      const audio = await deps.tts.synthesize(text, deps.settings().voice, deps.settings().speed).catch((error) => {
        console.error(error);
        return null;
      });
      if (stale(at)) return spoken;
      if (!id) {
        id = ++bubble;
        setState('speaking');
        deps.send({ type: 'tutor', id, kind });
      }
      deps.send({ type: 'sentence', id, text, sampleRate: audio?.sampleRate ?? 0 });
      if (audio) {
        deps.sendAudio(audio.samples);
        if (trace) {
          mark(`voz(${kind},${text.length}c)`);
          debug(`[latencia] ${trace.stages.join(' ')}`);
          trace = null;
        }
        if (playback) playback.seconds += audio.samples.length / audio.sampleRate;
      }
      spoken = spoken ? `${spoken} ${text}` : text;
    }
  }

  const beginSpeech = (next: ConversationState) => (playback = { next, seconds: 0, timer: null });

  /** Everything was sent: wait until the browser has played it. */
  function endSpeech(at: number): void {
    if (stale(at) || !playback) return;
    playback.timer = setTimeout(finishPlayback, playback.seconds * 1000 + (deps.playbackGraceMs ?? 5000));
    playback.timer.unref?.();
    if (state !== 'speaking') return finishPlayback();
    deps.send({ type: 'speech_end' });
  }

  function finishPlayback(): void {
    if (!playback?.timer || closed) return;
    const { next, timer } = playback;
    clearTimeout(timer);
    playback = null;
    ignoreUntil = now() + tailMs;
    listen(next);
  }

  function cancelPlayback(): void {
    if (playback?.timer) clearTimeout(playback.timer);
    playback = null;
  }

  /** Starts generating right away; sentences queue up until the voice asks for them. */
  function generate(): Reply {
    const queue = createQueue<string>();
    const abort = new AbortController();
    const { level, topic } = deps.settings();
    const messages = buildMessages(level, topic, history);
    void (async () => {
      const splitter = createSentenceSplitter({ earlyClause: true });
      let length = 0;
      const asked = performance.now();
      try {
        const onStats = (s: GenerationStats) =>
          debug(
            `[latencia] llm: prompt_n=${s.promptTokens} tokens=${s.tokens} ${s.tokensPerSecond.toFixed(1)} tok/s ` +
              `total=${Math.round(performance.now() - asked)}ms`,
          );
        for await (const delta of deps.llm.chat(messages, { signal: abort.signal, onStats })) {
          if (abort.signal.aborted) break;
          mark('llm1');
          for (const sentence of splitter.push(delta)) {
            mark('frase1');
            queue.push(sentence);
            length += sentence.length;
          }
          if (length > MAX_REPLY) break;
        }
        if (length <= MAX_REPLY) splitter.flush().forEach((s) => queue.push(s));
        queue.close();
      } catch (error) {
        queue.close(abort.signal.aborted ? undefined : error);
      }
    })();
    return { queue, abort };
  }

  function remember(role: 'user' | 'assistant', content: string): void {
    if (!content) return;
    history = trimHistory([...history, { role, content }]);
  }

  const closing = new AbortController();

  /**
   * llama-server can only reuse its cache up to the previous reply, so process that reply now,
   * while the voice is playing, and not when the user has just stopped speaking.
   */
  function prefill(): void {
    if (!deps.prefill || closed) return;
    const { level, topic } = deps.settings();
    const messages = buildMessages(level, topic, [...history, { role: 'user', content: 'Ok' }]);
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(30_000)]);
    track(
      (async () => {
        for await (const _ of deps.llm.chat(messages, { maxTokens: 1, signal })) void _;
      })().catch((error) => {
        if (!signal.aborted) console.error(error);
      }),
    );
  }

  /** Speaks the prepared answer and hands the turn back to the user. */
  async function answer(at: number, prepared: Reply, lead: string[] = []): Promise<void> {
    beginSpeech('listening');
    if (lead.length) await speak(at, 'feedback', lead);
    let spoken = '';
    try {
      spoken = await speak(at, 'reply', prepared.queue);
    } catch (error) {
      if (stale(at)) return;
      console.error(error);
      deps.send({
        type: 'error',
        message: 'El modelo de conversación no ha respondido. Revisa la pantalla «Modelos».',
      });
    }
    if (stale(at)) return;
    if (reply === prepared) reply = null;
    remember('assistant', spoken);
    if (spoken) prefill();
    endSpeech(at);
  }

  async function sayOnly(at: number, kind: Kind, text: string, next: ConversationState): Promise<void> {
    beginSpeech(next);
    await speak(at, kind, text.split(/(?<=[.!?])\s+/));
    endSpeech(at);
  }

  function note(correction: Correction, chunk: Chunk): SummaryItem {
    let item = log.find((i) => i.word === correction.word && i.title === correction.title);
    if (!item) {
      item = {
        result: 'por-practicar',
        word: correction.word,
        expected: correction.expected,
        heard: correction.heard,
        title: correction.title,
        tip: correction.tip,
        chunk: chunk.text,
      };
      log.push(item);
      if (log.length > MAX_LOG) log.shift();
    }
    // The same mistake again: it is pending again.
    item.result = 'por-practicar';
    return item;
  }

  /** Assessment of a free turn against its own transcript. At most one correction comes out. */
  async function judge(at: number, id: number, samples: Float32Array, text: string) {
    let result;
    try {
      result = await deps.assessor.assess(samples, text.slice(0, LIMITS.maxTextLength), undefined, strictConfig(deps.config));
    } catch (error) {
      if (!(error instanceof TextError)) console.error(error);
      result = null;
    }
    if (stale(at)) return null;
    mark('pron');
    if (result?.kind !== 'scored') {
      lastConfusion = null;
      return null;
    }
    const { words, candidates, suspicious, unreliable } = review(result, deps.config.conversation.maxBadFraction);
    let chosen: { correction: Correction; chunk: Chunk; target: Target; item?: SummaryItem } | null = null;
    for (const correction of candidates) {
      // Not the same sound two turns in a row.
      if (correction.confusionId === lastConfusion) continue;
      let chunk = extractChunk(text, correction.wordIndex);
      if (!chunk) continue;
      // Never make the user repeat words the recogniser may have invented.
      const start = correction.wordIndex - chunk.wordIndex;
      const end = start + chunk.text.split(' ').length;
      const shaky = [...suspicious].some((i) => i !== correction.wordIndex && i >= start && i < end);
      if (unreliable || shaky) chunk = carrier(correction.word);
      chosen = { correction, chunk, target: targetOf(words[correction.wordIndex]!, correction) };
      break;
    }
    lastConfusion = chosen?.correction.confusionId ?? null;
    deps.send({ type: 'assessment', turn: id, words, main: chosen?.correction ?? null });
    if (chosen) chosen.item = note(chosen.correction, chosen.chunk);
    return chosen;
  }

  async function userTurn(at: number, samples: Float32Array): Promise<void> {
    setState('thinking');
    trace = { start: performance.now(), stages: [] };
    const text = (await deps.stt.transcribe(samples)).slice(0, LIMITS.maxTextLength);
    if (stale(at)) return;
    mark('stt');
    if (isGarbage(text)) return sayOnly(at, 'system', say.didNotCatch(variety++), 'listening');
    const id = ++turn;
    deps.send({ type: 'user', turn: id, text, typed: false });
    deps.send({ type: 'user_audio', turn: id });
    deps.sendAudio(samples);
    remember('user', text);
    if (deps.settings().intensity !== 'al-momento') {
      // Nothing to wait for: answer at once and assess alongside.
      const prepared = (reply = generate());
      track(judge(at, id, samples, text));
      return answer(at, prepared);
    }
    // The answer cannot be spoken before the verdict anyway, and running both models at once on a
    // laptop CPU delays the first words more than doing one after the other.
    const chosen = await judge(at, id, samples, text);
    if (stale(at)) return;
    const prepared = (reply = generate());
    if (!chosen) return answer(at, prepared);
    repeat = {
      chunk: chosen.chunk,
      word: chosen.correction.word,
      target: chosen.target,
      item: chosen.item!,
      attempts: 0,
      reply: prepared,
    };
    reply = null;
    const text_ = say.correction(chosen.correction.word, chosen.correction.confusionId, chosen.chunk.text, variety++);
    await sayOnly(at, 'correction', text_, 'repeat');
  }

  async function repeatTurn(at: number, samples: Float32Array, current: Repeat): Promise<void> {
    setState('thinking');
    const result = await deps.assessor.assess(samples, current.chunk.text, current.word);
    if (stale(at) || repeat !== current) return;
    const id = ++turn;
    deps.send({ type: 'user', turn: id, text: current.chunk.text, typed: false });
    deps.send({ type: 'user_audio', turn: id });
    deps.sendAudio(samples);
    const word = result?.kind === 'scored' ? result.words[current.chunk.wordIndex] : undefined;
    const verdict = repeatVerdict(word, current.target);
    if (result?.kind === 'scored') {
      const main = [result.main, ...result.secondary].find(
        (c) => c?.wordIndex === current.chunk.wordIndex && c.confusionId === current.target.confusionId,
      );
      deps.send({ type: 'assessment', turn: id, words: result.words, main: verdict === 'error' ? (main ?? null) : null });
    }
    current.item.result =
      verdict === 'ok' ? 'conseguido' : verdict === 'error' ? 'por-practicar' : 'sin-confirmar';
    current.attempts++;
    if (verdict === 'error' && current.attempts < maxAttempts) {
      return sayOnly(at, 'feedback', say.retry(current.chunk.text, variety++), 'repeat');
    }
    repeat = null;
    reply = current.reply;
    const lead =
      verdict === 'ok' ? say.praise(variety++)
      : verdict === 'error' ? say.moveOn(variety++)
      : say.unsure(current.chunk.text);
    await answer(at, current.reply, lead.split(/(?<=[.!?])\s+/));
  }

  function takeTurn(samples: Float32Array): void {
    epoch++;
    // Until the turn is done the microphone is closed.
    state = 'thinking';
    const current = repeat;
    run((at) => (current ? repeatTurn(at, samples, current) : userTurn(at, samples)));
  }

  const listening = () => state === 'listening' || state === 'repeat';

  return {
    get state() {
      return state;
    },
    /** Greeting. Loads nothing by itself besides the voice. */
    start(): void {
      if (state !== 'idle') return;
      const opening = SCENARIOS[deps.settings().topic].opening;
      remember('assistant', opening);
      state = 'speaking';
      run((at) => sayOnly(at, 'reply', opening, 'listening'));
    },
    audio(samples: Float32Array): void {
      // Half duplex: nothing is heard while thinking or speaking, plus a short tail.
      if (closed || !listening() || now() < ignoreUntil || pendingChunks >= MAX_PENDING_CHUNKS) return;
      const at = epoch;
      pendingChunks++;
      listenChain = listenChain.then(async () => {
        try {
          if (stale(at) || !listening()) return;
          const flags = await deps.vad.detect(samples);
          if (stale(at) || !listening()) return;
          const utterance = detector.push(samples, flags);
          if (utterance) takeTurn(utterance);
        } catch (error) {
          fail(at, 'No se pudo analizar el audio del micrófono.', error);
        } finally {
          pendingChunks--;
        }
      });
    },
    endTurn(): void {
      if (closed || !listening()) return;
      const at = epoch;
      listenChain = listenChain.then(() => {
        if (stale(at) || !listening()) return;
        const utterance = detector.finish();
        if (utterance) takeTurn(utterance);
      });
    },
    typed(text: string): void {
      if (closed || !listening()) return;
      epoch++;
      // Typing instead of repeating drops the pending correction.
      dropReplies();
      const id = ++turn;
      lastConfusion = null;
      deps.send({ type: 'user', turn: id, text, typed: true });
      remember('user', text);
      state = 'thinking';
      run(async (at) => {
        setState('thinking');
        await answer(at, (reply = generate()));
      });
    },
    skipRepeat(): void {
      if (closed || !repeat || state === 'idle') return;
      epoch++;
      cancelPlayback();
      deps.send({ type: 'stop_audio' });
      const current = repeat;
      repeat = null;
      reply = current.reply;
      state = 'thinking';
      run((at) => answer(at, current.reply));
    },
    interrupt(): void {
      if (closed || (state !== 'speaking' && state !== 'thinking')) return;
      const wasCorrecting = state === 'speaking' && repeat !== null;
      epoch++;
      cancelPlayback();
      deps.send({ type: 'stop_audio' });
      ignoreUntil = now();
      if (wasCorrecting) return listen('repeat');
      dropReplies();
      listen('listening');
    },
    playbackDone: finishPlayback,
    finish(): void {
      if (closed || state === 'idle') return;
      epoch++;
      cancelPlayback();
      dropReplies();
      deps.send({ type: 'stop_audio' });
      deps.send({ type: 'summary', items: log.map((i) => ({ ...i })) });
      if (deps.settings().intensity !== 'al-terminar') return listen('listening');
      state = 'speaking';
      run((at) => sayOnly(at, 'system', say.wrapUp([...new Set(log.filter((i) => i.result !== 'conseguido').map((i) => i.word))].slice(0, 3)), 'listening'));
    },
    close(): void {
      closed = true;
      closing.abort();
      epoch++;
      cancelPlayback();
      dropReplies();
      history = [];
      detector.reset();
    },
    /** Resolves when no work is in flight (tests and shutdown). */
    async idle(): Promise<void> {
      for (;;) {
        const chain = listenChain;
        await chain;
        await Promise.all([...running]);
        if (chain === listenChain && running.size === 0) return;
      }
    },
  };
}
export type Session = ReturnType<typeof createSession>;

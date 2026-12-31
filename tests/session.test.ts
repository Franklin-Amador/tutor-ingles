import type { ScoringConfig } from '../server/pronunciation/config.js';
import { describe, expect, it } from 'vitest';
import { createAssessor } from '../server/assessor.js';
import { repeatVerdict } from '../server/conversation/review.js';
import { createSession, type SessionDeps } from '../server/conversation/session.js';
import { createFakeLlm } from '../server/llm/fake.js';
import type { ChatMessage, LlmEngine } from '../server/llm/types.js';
import { createFakeSpeech } from '../server/speech/fake.js';
import { DEFAULT_SETTINGS } from '../server/store.js';
import type { ServerMessage, Settings } from '../shared/tutor.js';
import type { AssessmentResult, PhoneStatus } from '../shared/types.js';
import { config, shipped, speech } from './helpers.js';

const SENTENCE = 'I saw a ship near the beach';

/** An assessment whose word "ship" has one sound with the given status. */
function assessment(status: PhoneStatus, text = SENTENCE, confusionId = 'ih-iy'): AssessmentResult {
  const words = text.split(' ').map((word) => {
    if (word.includes('1')) return { text: word, status: 'no_evaluada' as const, startMs: null, endMs: null, phones: [] };
    const phoneStatus = word === 'ship' ? status : 'ok';
    return {
      text: word,
      status: phoneStatus,
      startMs: 0,
      endMs: 100,
      phones: [0, 1, 2].map((i) => ({
        expected: 'ɪ', arpabet: ['IH'], heard: 'iː', status: i === 1 ? phoneStatus : ('ok' as const),
        scores: { llr: 9, gop: -3, candidates: [] }, startMs: 0, endMs: 20,
      })),
    };
  });
  const wordIndex = text.split(' ').indexOf('ship');
  const main =
    status === 'error'
      ? { wordIndex, phoneIndex: 1, word: 'ship', expected: 'ɪ', heard: 'iː', confusionId, title: 'T', tip: 'tip', examples: [] }
      : null;
  return { kind: 'scored', words, main, secondary: [], shortContext: false, simulated: false, thresholds: { version: 'x', calibrated: false } };
}

interface Options {
  /** Scoring config of the session; the unrestricted one by default. */
  config?: ScoringConfig;
  settings?: Partial<Settings>;
  /** Result for each call to the assessor, in order. */
  results?: PhoneStatus[];
  transcript?: string;
  llm?: LlmEngine;
  /** Replaces the scripted assessment of the free turn. */
  free?: (text: string) => AssessmentResult;
  /** Replaces the scripted assessment of repetitions. */
  repeated?: (text: string) => AssessmentResult | null;
}

function setup(options: Options = {}) {
  const messages: ServerMessage[] = [];
  const audio: Float32Array[] = [];
  const prompts: ChatMessage[][] = [];
  const assessed: { text: string; focus?: string | undefined }[] = [];
  const overrides: (ScoringConfig | undefined)[] = [];
  const fake = createFakeSpeech();
  const llm = options.llm ?? createFakeLlm(0);
  const results = [...(options.results ?? [])];
  let clock = 1000;
  const deps: SessionDeps = {
    stt: { transcribe: async () => options.transcript ?? SENTENCE },
    tts: fake,
    vad: fake,
    llm: { ...llm, chat: (m, o) => (prompts.push(m), llm.chat(m, o)) },
    assessor: {
      assess: async (_samples, text, focus, override) => {
        overrides.push(override);
        assessed.push({ text, focus });
        if (focus && options.repeated) return options.repeated(text);
        if (!focus && options.free) return options.free(text);
        return assessment(results.shift() ?? 'ok', text);
      },
    },
    config: options.config ?? config,
    settings: () => ({ ...DEFAULT_SETTINGS, ...options.settings }),
    send: (m) => messages.push(m),
    sendAudio: (a) => audio.push(a),
    now: () => clock,
    tailMs: 300,
    playbackGraceMs: 60_000,
  };
  const session = createSession(deps);
  const of = <T extends ServerMessage['type']>(type: T) =>
    messages.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type);
  const said = () => of('sentence').map((m) => m.text).join(' ');
  const played = async () => {
    await session.idle();
    session.playbackDone();
    clock += 1000; // past the echo tail
  };
  const start = async () => {
    session.start();
    await played();
    messages.length = audio.length = 0;
  };
  /** Speak and press "He terminado". */
  const talk = async () => {
    session.audio(speech());
    session.endTurn();
    await session.idle();
  };
  return {
    overrides, session, messages, audio, prompts, assessed, of, said, played, start, talk, tick: (ms: number) => (clock += ms) };
}

describe('session: turns', () => {
  it('greets, hears, replies and listens again', async () => {
    const t = setup();
    await t.start();
    expect(t.session.state).toBe('listening');
    await t.talk();
    expect(t.of('user')[0]).toMatchObject({ text: SENTENCE, typed: false });
    expect(t.of('user_audio')).toHaveLength(1);
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['reply']);
    expect(t.of('speech_end')).toHaveLength(1);
    expect(t.session.state).toBe('speaking');
    await t.played();
    expect(t.session.state).toBe('listening');
    expect(t.prompts[0]!.at(-1)).toEqual({ role: 'user', content: SENTENCE });
    expect(t.prompts[0]!.map((m) => m.role)).toEqual(['system', 'user']);
  });

  it('ends the turn by itself after silence', async () => {
    const t = setup();
    await t.start();
    t.session.audio(speech());
    t.session.audio(new Float32Array(16000));
    await t.session.idle();
    expect(t.of('user')).toHaveLength(1);
  });

  it('ignores the microphone while speaking and during the tail', async () => {
    const t = setup();
    await t.start();
    await t.talk();
    await t.talk();
    expect(t.of('user')).toHaveLength(1);
    t.session.playbackDone();
    await t.talk();
    expect(t.of('user')).toHaveLength(1);
    t.tick(400);
    await t.talk();
    expect(t.of('user')).toHaveLength(2);
  });

  it('only accepts playback_done once everything was sent', async () => {
    const t = setup();
    await t.start();
    t.session.audio(speech());
    t.session.endTurn();
    t.session.playbackDone();
    await t.session.idle();
    expect(t.session.state).toBe('speaking');
  });

  it('says it did not catch garbage, without correcting', async () => {
    const t = setup({ transcript: 'um...' });
    await t.start();
    await t.talk();
    expect(t.of('user')).toHaveLength(0);
    expect(t.assessed).toHaveLength(0);
    expect(t.prompts).toHaveLength(0);
    expect(t.said()).toMatch(/Sorry/);
  });

  it('takes typed text without assessing it', async () => {
    const t = setup();
    await t.start();
    t.session.typed('Hello Maya');
    await t.played();
    expect(t.of('user')[0]).toMatchObject({ text: 'Hello Maya', typed: true });
    expect(t.assessed).toHaveLength(0);
    expect(t.of('tutor')[0]!.kind).toBe('reply');
  });
});

describe('session: correction and repeat', () => {
  it('corrects first, praises a good repeat, then gives the prepared reply', async () => {
    const t = setup({ results: ['error', 'ok'] });
    await t.start();
    await t.talk();
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['correction']);
    expect(t.of('assessment')[0]!.main).toMatchObject({ word: 'ship' });
    await t.played();
    expect(t.session.state).toBe('repeat');
    const state = t.of('state').at(-1)!;
    expect(state.chunk).toContain('ship');
    expect(state.chunk!.split(' ').length).toBeGreaterThanOrEqual(3);

    await t.talk();
    expect(t.assessed[1]).toEqual({ text: state.chunk, focus: 'ship' });
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['correction', 'feedback', 'reply']);
    expect(t.prompts).toHaveLength(1);
    await t.played();
    expect(t.session.state).toBe('listening');
  });

  it('asks for the endings only when the text is known', async () => {
    const t = setup({ results: ['error', 'ok'], config: shipped });
    await t.start();
    await t.talk();
    await t.played();
    await t.talk();
    const [turn, repetition] = t.overrides;
    expect(Object.keys(turn!.calibration!.rules).sort()).toEqual(['th', 'z-s']);
    // No override: the repetition is judged with every rule.
    expect(repetition).toBeUndefined();
  });

  it('tries at most twice, then moves on kindly', async () => {
    const t = setup({ results: ['error', 'error', 'error', 'error'] });
    await t.start();
    await t.talk();
    await t.played();
    await t.talk();
    expect(t.said()).toMatch(/Almost|Good try/);
    await t.played();
    expect(t.session.state).toBe('repeat');
    await t.talk();
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['correction', 'feedback', 'feedback', 'reply']);
    expect(t.said()).toMatch(/practice|tricky/);
    await t.played();
    expect(t.session.state).toBe('listening');
  });

  it('does not correct the same sound in consecutive turns', async () => {
    const t = setup({ results: ['error', 'ok', 'error', 'error'] });
    await t.start();
    await t.talk();
    await t.played();
    await t.talk();
    await t.played();
    await t.talk();
    await t.played();
    expect(t.of('tutor').filter((m) => m.kind === 'correction')).toHaveLength(1);
    await t.talk();
    expect(t.of('tutor').filter((m) => m.kind === 'correction')).toHaveLength(2);
  });

  it.each(['al-terminar', 'solo-resumen'] as const)('does not interrupt with "%s"', async (intensity) => {
    const t = setup({ settings: { intensity }, results: ['error'] });
    await t.start();
    await t.talk();
    await t.played();
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['reply']);
    expect(t.session.state).toBe('listening');
    t.session.finish();
    await t.played();
    expect(t.of('summary')[0]!.items).toMatchObject([{ word: 'ship' }]);
    expect(t.of('tutor').some((m) => m.kind === 'system')).toBe(intensity === 'al-terminar');
  });

  it('can skip the repetition', async () => {
    const t = setup({ results: ['error'] });
    await t.start();
    await t.talk();
    await t.played();
    t.session.skipRepeat();
    await t.played();
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['correction', 'reply']);
    expect(t.session.state).toBe('listening');
  });
});

/** An LLM that answers one word at a time, only when told to. */
function manualLlm() {
  let release: (() => void) | null = null;
  const signals: AbortSignal[] = [];
  const llm: LlmEngine = {
    start: async () => null,
    stop: () => {},
    async *chat(_m, o) {
      signals.push(o!.signal!);
      await new Promise<void>((done) => (release = done));
      yield 'Late answer. ';
    },
  };
  return { llm, signals, release: () => release?.() };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

describe('session: interrupt, disconnect and late events', () => {
  it('interrupts speech and listens', async () => {
    const t = setup();
    await t.start();
    await t.talk();
    t.session.interrupt();
    expect(t.of('stop_audio')).toHaveLength(1);
    expect(t.session.state).toBe('listening');
    await t.talk();
    expect(t.of('user')).toHaveLength(2);
  });

  it('interrupting a correction goes to repeating, keeping the reply', async () => {
    const t = setup({ results: ['error', 'ok'] });
    await t.start();
    await t.talk();
    t.session.interrupt();
    expect(t.session.state).toBe('repeat');
    await t.talk();
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['correction', 'feedback', 'reply']);
  });

  it('aborts generation on interrupt and ignores what arrives later', async () => {
    const manual = manualLlm();
    const t = setup({ llm: manual.llm, settings: { intensity: 'solo-resumen' } });
    await t.start();
    t.session.typed('Hello');
    await flush();
    t.session.interrupt();
    expect(manual.signals[0]!.aborted).toBe(true);
    manual.release();
    await t.session.idle();
    expect(t.of('sentence')).toHaveLength(0);
    expect(t.session.state).toBe('listening');
  });

  it('sends nothing after a disconnect in the middle of generation', async () => {
    const manual = manualLlm();
    const t = setup({ llm: manual.llm });
    await t.start();
    t.session.typed('Hello');
    await flush();
    t.session.close();
    const sent = t.messages.length;
    manual.release();
    await t.session.idle();
    expect(t.messages).toHaveLength(sent);
    expect(manual.signals[0]!.aborted).toBe(true);
    t.session.typed('again');
    expect(t.messages).toHaveLength(sent);
  });

  it('reports a failing language model and keeps working', async () => {
    const broken: LlmEngine = {
      start: async () => null,
      stop: () => {},
      // eslint-disable-next-line require-yield
      async *chat() {
        throw new Error('boom');
      },
    };
    const t = setup({ llm: broken });
    await t.start();
    await t.talk();
    await t.session.idle();
    expect(t.of('error')).toHaveLength(1);
    expect(t.session.state).toBe('listening');
  });

  it('works with the real assessor interface', async () => {
    const assessor = createAssessor({ directory: '', simulated: false, installed: () => false, error: () => null, get: async () => null, unload: async () => {} }, config);
    expect(await assessor.assess(speech(), 'hello there friend')).toBeNull();
  });
});

/** Changes the statuses of some words of a scripted assessment; `bad` phones count from the end. */
function spoil(result: AssessmentResult, words: Record<string, number>): AssessmentResult {
  if (result.kind !== 'scored') return result;
  return {
    ...result,
    words: result.words.map((word) => {
      const bad = words[word.text] ?? 0;
      if (!bad) return word;
      return {
        ...word,
        status: 'dudoso' as const,
        phones: word.phones.map((p, i) => (i >= word.phones.length - bad ? { ...p, status: 'dudoso' as const } : p)),
      };
    }),
  };
}

/** Plays a correction and one repetition, then returns the summary. */
async function repeatOnce(options: Options) {
  const t = setup(options);
  await t.start();
  await t.talk();
  await t.played();
  await t.talk();
  const feedback = t.of('tutor').map((m) => m.kind);
  t.session.finish();
  return { t, feedback, item: t.of('summary')[0]!.items[0]! };
}

describe('session: no false praise', () => {
  it('praises and marks as achieved only a sound that is ok', async () => {
    const { t, item } = await repeatOnce({ results: ['error', 'ok'] });
    expect(t.said()).toMatch(/didn.t hear that problem|didn.t catch that mistake|didn.t show up/);
    expect(item.result).toBe('conseguido');
  });

  it.each([
    ['dudoso', (text: string) => assessment('dudoso', text)],
    ['not recorded well', (): AssessmentResult => ({ kind: 'rejected', reason: 'noisy', message: '', simulated: false, thresholds: { version: 'x', calibrated: false } })],
    ['not assessed', () => null],
    ['of a word that could not be evaluated', (text: string) => assessment('ok', text.replace(/[a-z]/g, '1'))],
  ])('neither praises nor blames when the repetition is %s', async (_name, repeated) => {
    const { t, feedback, item } = await repeatOnce({ results: ['error'], repeated });
    expect(feedback).toEqual(['correction', 'feedback', 'reply']);
    expect(t.said()).toContain("I couldn't tell for sure.");
    expect(t.said()).not.toMatch(/didn.t hear that problem|didn.t catch that mistake|didn.t show up|Almost|Good try|takes practice|tricky/);
    expect(item.result).toBe('sin-confirmar');
  });

  it('leaves a repeated mistake to practise', async () => {
    const { item } = await repeatOnce({ results: ['error', 'error'] });
    expect(item.result).toBe('por-practicar');
  });
});

describe('session: never teaches a sentence it cannot trust', () => {
  const chunkFor = async (words: Record<string, number>) => {
    const t = setup({ free: (text) => spoil(assessment('error', text), words) });
    await t.start();
    await t.talk();
    await t.played();
    return { state: t.of('state').at(-1)!, t };
  };

  it('uses the user\'s own words when the rest sounds right', async () => {
    const { state } = await chunkFor({});
    expect(SENTENCE).toContain(state.chunk!);
  });

  it('uses a fixed sentence when another word of the chunk is suspicious', async () => {
    const { state } = await chunkFor({ saw: 3 });
    expect(state.chunk).toBe('I can say ship again');
  });

  it('uses a fixed sentence when half of the sentence is not ok', async () => {
    const { state } = await chunkFor({ I: 1, the: 1, beach: 1 });
    expect(state.chunk).toBe('I can say ship again');
  });

  it('does not correct a word that is not trustworthy in a doubtful sentence', async () => {
    const t = setup({
      free: (text) => {
        const result = spoil(assessment('error', text), { I: 1, saw: 1, a: 1, near: 1 });
        if (result.kind === 'scored') result.words[3]!.phones.splice(2, 1); // one of two sounds wrong
        return result;
      },
    });
    await t.start();
    await t.talk();
    expect(t.of('tutor').map((m) => m.kind)).toEqual(['reply']);
    expect(t.of('assessment')[0]!.main).toBeNull();
    expect(t.of('assessment')[0]!.words[3]!.status).toBe('dudoso');
  });
});

describe('finding the repeated sound', () => {
  const phone = (arpabet: string[], status: PhoneStatus, confusionId?: string) => ({
    expected: '', arpabet, heard: null, status, scores: { llr: null, gop: 0, candidates: [] }, startMs: 0, endMs: 0,
    ...(confusionId ? { confusionId } : {}),
  });
  const word = (...phones: ReturnType<typeof phone>[]) => ({ text: 'w', status: 'ok' as const, phones, startMs: 0, endMs: 0 });
  const target = { confusionId: 'ih-iy', sound: ['IH'], position: 0.5 };

  it('finds it in a pronunciation with another number of units', () => {
    expect(repeatVerdict(word(phone(['IH1'], 'ok'), phone(['T'], 'error', 'x')), target)).toBe('ok');
    expect(repeatVerdict(word(phone(['S'], 'ok'), phone(['AH0'], 'ok'), phone(['M'], 'ok'), phone(['IH0'], 'dudoso'), phone(['NG'], 'ok')), target)).toBe('unsure');
    expect(repeatVerdict(word(phone(['B'], 'ok'), phone(['IH1', 'R'], 'ok')), target)).toBe('ok');
  });

  it('is unsure when the sound is not there, and reports the same confusion as an error', () => {
    expect(repeatVerdict(word(phone(['B'], 'ok'), phone(['D'], 'ok')), target)).toBe('unsure');
    expect(repeatVerdict(undefined, target)).toBe('unsure');
    expect(repeatVerdict(word(phone(['EH1'], 'error', 'ih-iy')), target)).toBe('error');
  });
});

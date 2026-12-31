/** Picks, loads and unloads the engines for the current settings. Real or simulated, never mixed. */
import { freemem } from 'node:os';
import { join } from 'node:path';
import type { Measurement, Settings, TutorStatus } from '../shared/tutor.js';
import { llmMemoryBytes, memoryWarning } from './hardware/recommend.js';
import type { LlmEngine } from './llm/types.js';
import { createFakeLlm } from './llm/fake.js';
import { createLlamaServer } from './llm/llama-server.js';
import type { CatalogEntry, Role } from './models/catalog.js';
import { entryDirectory, isEntryInstalled } from './models/install.js';
import type { ModelProvider } from './model-provider.js';
import { TUTOR_NAME } from './prompts/tutor.js';
import { createFakeSpeech } from './speech/fake.js';
import { createSpeechHost, type SpeechHost } from './speech/host.js';
import type { SpeechPaths } from './speech/protocol.js';

const IDLE_MS = 10 * 60_000;
/** After a conversation is closed the memory is needed back soon; a short wait covers a reload. */
export const CLOSED_IDLE_MS = 60_000;
const ROLE_NAMES: Record<Role, string> = {
  pronunciation: 'evaluación de pronunciación',
  llm: 'modelo de conversación',
  runtime: 'llama.cpp',
  stt: 'voz a texto',
  tts: 'voz del tutor',
  vad: 'detector de voz',
};
const KOKORO_VOICES = [
  'Mujer (EE. UU.)', 'Bella (EE. UU.)', 'Nicole (EE. UU.)', 'Sarah (EE. UU.)', 'Sky (EE. UU.)', 'Adam (EE. UU.)',
  'Michael (EE. UU.)', 'Emma (R. Unido)', 'Isabella (R. Unido)', 'George (R. Unido)', 'Lewis (R. Unido)',
];
/** Preference when the user has not chosen; the first installed one wins. */
const DEFAULT_LLMS = ['qwen3.5-2b', 'qwen3.5-0.8b'];
/** CTC recognition rewrites less than an autoregressive decoder, which matters when judging speech. */
const DEFAULT_STTS = ['parakeet-110m-en'];
/** Kokoro int8 synthesises several times slower than real time on a laptop CPU. */
const DEFAULT_TTSS = ['supertonic-3'];

export interface Engines {
  status(): TutorStatus;
  speech(): SpeechHost;
  llm(): LlmEngine;
  /** Releases everything now; engines load again on demand. */
  unload(): Promise<void>;
  /** Restarts the idle countdown. */
  touch(idleMs?: number): void;
}

export interface EngineOptions {
  catalog: CatalogEntry[];
  base: string;
  settings(): Settings;
  provider: ModelProvider;
  simulated: boolean;
  threads: number;
  /** true while a conversation is open, so nothing is unloaded under it. */
  inUse?(): boolean;
  /** Measured sizes, when this PC has them. */
  measurements?(): Record<string, Measurement>;
  freeMemory?(): number;
}

export function selectEntry(
  catalog: CatalogEntry[],
  base: string,
  role: Role,
  wanted: string | null,
  preferred: readonly string[] = [],
): CatalogEntry | null {
  const installed = catalog.filter((e) => e.role === role && isEntryInstalled(base, e));
  const byId = (id: string) => installed.find((e) => e.id === id);
  return (wanted ? byId(wanted) : undefined) ?? preferred.map(byId).find(Boolean) ?? installed[0] ?? null;
}

export function speechPaths(options: {
  base: string;
  stt: CatalogEntry | null;
  tts: CatalogEntry | null;
  vad: CatalogEntry | null;
  threads: number;
}): SpeechPaths {
  const { base, stt, tts, vad } = options;
  return {
    stt: stt && { kind: stt.id.startsWith('moonshine') ? 'moonshine' : 'nemo', directory: entryDirectory(base, stt) },
    tts: tts && { kind: tts.id.startsWith('kokoro') ? 'kokoro' : 'supertonic', directory: entryDirectory(base, tts) },
    vad: vad && join(entryDirectory(base, vad), vad.files[0]!.name),
    threads: options.threads,
  };
}

export function createEngines(options: EngineOptions): Engines {
  const { catalog, base, simulated } = options;
  let speech: { key: string; host: SpeechHost } | null = null;
  let llm: { key: string; engine: LlmEngine } | null = null;
  let idle: NodeJS.Timeout | null = null;

  function chosen() {
    const s = options.settings();
    const runtimes = s.compute === 'gpu' ? ['llama-vulkan'] : ['llama-vulkan', 'llama-cpu'];
    return {
      llm: selectEntry(catalog, base, 'llm', s.llmId, DEFAULT_LLMS),
      stt: selectEntry(catalog, base, 'stt', s.sttId, DEFAULT_STTS),
      tts: selectEntry(catalog, base, 'tts', s.ttsId, DEFAULT_TTSS),
      vad: selectEntry(catalog, base, 'vad', null),
      runtime: selectEntry(catalog, base, 'runtime', null, runtimes),
    };
  }

  const engines: Engines = {
    status() {
      if (simulated) return { simulated, missing: [], memoryWarning: null, tutorName: TUTOR_NAME, voices: ['Simulada'] };
      const parts = chosen();
      const missing = (['llm', 'runtime', 'stt', 'tts', 'vad'] as const).filter((r) => !parts[r]).map((r) => ROLE_NAMES[r]);
      if (!options.provider.installed()) missing.push(ROLE_NAMES.pronunciation);
      const voices =
        parts.tts?.id.startsWith('kokoro') ? KOKORO_VOICES
        : parts.tts ? Array.from({ length: 10 }, (_, i) => `Voz ${i + 1}`)
        : [];
      // Once loaded, the models already occupy their memory: nothing left to warn about.
      const warning =
        parts.llm && !llm
          ? memoryWarning(
              (options.freeMemory ?? freemem)(),
              llmMemoryBytes(parts.llm, options.measurements?.()[parts.llm.id] ?? null),
            )
          : null;
      return { simulated, missing, memoryWarning: warning, tutorName: TUTOR_NAME, voices };
    },
    speech() {
      const { stt, tts, vad } = chosen();
      const key = simulated ? 'fake' : `${stt?.id}|${tts?.id}|${vad?.id}`;
      if (speech?.key !== key) {
        speech?.host.stop();
        const host = simulated
          ? createFakeSpeech()
          : createSpeechHost(speechPaths({ base, stt, tts, vad, threads: options.threads }));
        speech = { key, host };
      }
      return speech.host;
    },
    llm() {
      const { llm: model, runtime } = chosen();
      const compute = options.settings().compute;
      if (!simulated && (!model || !runtime)) throw new Error('Falta el modelo de conversación o llama.cpp.');
      const key = simulated ? 'fake' : `${model!.id}|${runtime!.id}|${compute}`;
      if (llm?.key !== key) {
        llm?.engine.stop();
        const engine = simulated
          ? createFakeLlm()
          : createLlamaServer({
              executable: join(entryDirectory(base, runtime!), 'llama-server.exe'),
              model: join(entryDirectory(base, model!), model!.files[0]!.name),
              compute,
              threads: options.threads,
            });
        llm = { key, engine };
      }
      return llm.engine;
    },
    async unload() {
      if (idle) clearTimeout(idle);
      speech?.host.stop();
      llm?.engine.stop();
      speech = llm = null;
      await options.provider.unload();
    },
    touch(idleMs = IDLE_MS) {
      if (idle) clearTimeout(idle);
      idle = setTimeout(() => {
        if (options.inUse?.()) return engines.touch();
        void engines.unload().catch(console.error);
      }, idleMs);
      idle.unref();
    },
  };
  return engines;
}

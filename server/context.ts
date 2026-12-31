/** Wires the long-lived services together. */
import { join } from 'node:path';
import { createAssessor, type Assessor } from './assessor.js';
import { conversationGate, type ConversationGate } from './conversation/ws.js';
import { CLOSED_IDLE_MS, createEngines, type Engines } from './engines.js';
import { detectHardware } from './hardware/detect.js';
import { loadCatalog, type CatalogEntry } from './models/catalog.js';
import { modelsBase } from './models/install.js';
import { createDownloads, type Downloads } from './models/jobs.js';
import { createModelProvider, type ModelProvider } from './model-provider.js';
import { projectRoot, modelDirectory } from './paths.js';
import { loadScoringConfig, type ScoringConfig } from './pronunciation/config.js';
import { buildMessages } from './prompts/tutor.js';
import { createStore, type Store } from './store.js';
import type { Hardware, Measurement } from '../shared/tutor.js';

export interface Services {
  provider: ModelProvider;
  config: ScoringConfig;
  assessor: Assessor;
  catalog: CatalogEntry[];
  base: string;
  store: Store;
  engines: Engines;
  downloads: Downloads;
  conversation: ConversationGate;
  simulated: boolean;
  hardware(): Promise<Hardware>;
  measure(id: string): Promise<Measurement>;
}

export interface ContextOptions {
  /** Everything simulated (development only). */
  simulated?: boolean;
  /** Only the pronunciation model simulated (development only). */
  simulatedPronunciation?: boolean;
  dataDirectory?: string;
  modelsDirectory?: string;
  provider?: ModelProvider;
}

export function createServices(options: ContextOptions = {}): Services {
  const root = projectRoot();
  const simulated = options.simulated ?? false;
  const base = options.modelsDirectory ?? modelsBase();
  const env = options.modelsDirectory ? { ENGLISH_MODELS_DIR: base } : process.env;
  const provider =
    options.provider ?? createModelProvider(modelDirectory(env), simulated || !!options.simulatedPronunciation);
  const config = loadScoringConfig(join(root, 'config', 'scoring.json'));
  const assessor = createAssessor(provider, config);
  const catalog = loadCatalog(root);
  const store = createStore(options.dataDirectory ?? join(root, 'data'));
  let conversation: ConversationGate | null = null;
  const engines = createEngines({
    catalog,
    base,
    settings: store.settings,
    provider,
    simulated,
    threads: 4,
    inUse: () => conversation!.active(),
    measurements: store.measurements,
  });

  conversation = conversationGate({
    async open() {
      const status = engines.status();
      if (status.missing.length) {
        throw new Error(`Faltan modelos: ${status.missing.join(', ')}. Descárgalos en «Modelos».`);
      }
      const speech = engines.speech();
      const llm = engines.llm();
      const notice = await llm.start();
      // Load everything now so the first turn is not the slow one; a failure here shows up later.
      const { level, topic } = store.settings();
      await Promise.allSettled([provider.get(), speech.transcribe(new Float32Array(8000))]);
      try {
        // One token is enough to put the system prompt in the prompt cache.
        const warmUp = buildMessages(level, topic, [{ role: 'user', content: 'Hi' }]);
        for await (const _ of llm.chat(warmUp, { maxTokens: 1, signal: AbortSignal.timeout(60_000) })) void _;
      } catch (error) {
        console.error(error);
      }
      engines.touch();
      return {
        simulated: simulated || provider.simulated,
        notices: notice ? [notice] : [],
        deps: {
          stt: speech, tts: speech, vad: speech, llm, assessor, config, settings: store.settings,
          prefill: true,
          debug: (line) => console.debug(line),
        },
      };
    },
    closed: () => engines.touch(CLOSED_IDLE_MS),
  });

  return {
    provider,
    config,
    assessor,
    catalog,
    base,
    store,
    engines,
    downloads: createDownloads(base),
    conversation,
    simulated,
    hardware: () => detectHardware(base),
    async measure(id) {
      const { measureLlm } = await import('./bench/llm.js');
      await engines.unload();
      const measurement = await measureLlm({ catalog, base, id, compute: store.settings().compute, simulated });
      // Simulated numbers are never stored: they would pass for real ones.
      if (!simulated) store.saveMeasurement(id, measurement);
      return measurement;
    },
  };
}

/** Loads one language model, asks it two things and records speed and memory. */
import { join } from 'node:path';
import type { Measurement } from '../../shared/tutor.js';
import { selectEntry } from '../engines.js';
import { createFakeLlm } from '../llm/fake.js';
import { createLlamaServer } from '../llm/llama-server.js';
import type { GenerationStats } from '../llm/types.js';
import type { CatalogEntry } from '../models/catalog.js';
import { entryDirectory } from '../models/install.js';
import { buildMessages } from '../prompts/tutor.js';
import { monitorMemory } from './memory.js';

export interface MeasureOptions {
  catalog: CatalogEntry[];
  base: string;
  id: string;
  compute: 'cpu' | 'gpu';
  simulated?: boolean;
}

const PROMPTS = [
  'I went to the market yesterday and bought some strange fruit.',
  'Can you tell me about a film you really like, and why?',
];

export async function measureLlm(options: MeasureOptions): Promise<Measurement> {
  const { catalog, base, id, compute, simulated } = options;
  const model = catalog.find((e) => e.id === id && e.role === 'llm');
  const runtime = selectEntry(catalog, base, 'runtime', null, compute === 'gpu' ? ['llama-vulkan'] : ['llama-vulkan', 'llama-cpu']);
  if (!model) throw new Error('Modelo desconocido.');
  if (!simulated && !runtime) throw new Error('Falta llama.cpp: descárgalo en «Modelos».');
  const server = simulated
    ? null
    : createLlamaServer({
        executable: join(entryDirectory(base, runtime!), 'llama-server.exe'),
        model: join(entryDirectory(base, model), model.files[0]!.name),
        compute,
        threads: 4,
      });
  const engine = server ?? createFakeLlm(5);
  let monitor: ReturnType<typeof monitorMemory> | null = null;
  try {
    const started = performance.now();
    const loading = engine.start();
    // The pid exists shortly after spawning; sample the whole load.
    await new Promise((r) => setTimeout(r, 300));
    monitor = monitorMemory(server?.pid());
    await loading;
    const loadMs = Math.round(performance.now() - started);
    let firstTokenMs = 0;
    let stats: GenerationStats | null = null;
    for (const prompt of PROMPTS) {
      const asked = performance.now();
      let first = true;
      const messages = buildMessages('B1', 'free', [{ role: 'user', content: prompt }]);
      for await (const _ of engine.chat(messages, { onStats: (s) => (stats = s), signal: AbortSignal.timeout(90_000) })) {
        if (first) firstTokenMs = Math.round(performance.now() - asked);
        first = false;
      }
    }
    const measured = stats as GenerationStats | null;
    return {
      date: new Date().toISOString(),
      tokensPerSecond: Math.round((measured?.tokensPerSecond ?? 0) * 10) / 10,
      firstTokenMs,
      loadMs,
      peakMemoryMb: monitor.stop(),
    };
  } finally {
    monitor?.stop();
    engine.stop();
  }
}

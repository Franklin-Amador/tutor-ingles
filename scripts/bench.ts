/**
 * `npm run bench [-- --llm id --stt id --tts id]`: real measurements of the installed models on
 * this PC. Each language model candidate takes about a minute. `TUTOR_FAKE=1` exercises the script only.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createAssessor } from '../server/assessor.js';
import { measureLlm } from '../server/bench/llm.js';
import { monitorMemory } from '../server/bench/memory.js';
import { createSession } from '../server/conversation/session.js';
import { createSentenceSplitter } from '../server/conversation/text.js';
import { createEngines, selectEntry } from '../server/engines.js';
import { detectHardware } from '../server/hardware/detect.js';
import type { ChatMessage, LlmEngine } from '../server/llm/types.js';
import { loadCatalog } from '../server/models/catalog.js';
import { isEntryInstalled, modelsBase } from '../server/models/install.js';
import { createModelProvider } from '../server/model-provider.js';
import { modelDirectory, projectRoot } from '../server/paths.js';
import { loadScoringConfig } from '../server/pronunciation/config.js';
import { buildMessages } from '../server/prompts/tutor.js';
import { createStore } from '../server/store.js';
import type { Measurement, ServerMessage, Settings } from '../shared/tutor.js';
import { resample } from '../shared/resample.js';
import { parseWav } from '../shared/wav.js';
import { PRACTICE_ITEMS } from '../web/src/practice.js';
import { installedVoices, synthesize, wavPath } from './synthesize.js';

const { values } = parseArgs({ options: { llm: { type: 'string' }, stt: { type: 'string' }, tts: { type: 'string' } } });
const root = projectRoot();
const base = modelsBase();
const simulated = process.env.TUTOR_FAKE === '1';
const catalog = loadCatalog(root);
const store = createStore(join(root, 'data'));
const hardware = await detectHardware(base);

const candidates = values.llm
  ? [values.llm]
  : simulated
    ? ['qwen3.5-0.8b']
    : catalog.filter((e) => e.role === 'llm' && isEntryInstalled(base, e)).map((e) => e.id);
if (candidates.some((id) => !catalog.some((e) => e.id === id && e.role === 'llm'))) {
  console.error('Id de modelo desconocido. Mira «npm run models».');
  process.exit(1);
}

const TUTOR_TURNS = [
  'Hello! My name is Ana and I am from Mexico.',
  'Yesterday I go to the cinema with my friends.',
  'What food do you like to cook?',
  'I am nervous because I have a job interview tomorrow.',
  'Are you a real person?',
  'I have to go now. It was nice to talk with you.',
];
const PHRASES = PRACTICE_ITEMS.slice(0, 12).map((i) => i.text);

const words = (text: string) => text.toLowerCase().match(/[a-z']+/g) ?? [];

/** Word-level edit distance. */
function wordErrors(expected: string[], heard: string[]): number {
  let row = heard.map((_, i) => i + 1);
  row.unshift(0);
  for (let i = 1; i <= expected.length; i++) {
    const next = [i];
    for (let j = 1; j <= heard.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (expected[i - 1] === heard[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[heard.length]!;
}

async function reply(llm: LlmEngine, history: ChatMessage[]): Promise<string> {
  const splitter = createSentenceSplitter();
  const out: string[] = [];
  for await (const delta of llm.chat(buildMessages('B1', 'free', history), { signal: AbortSignal.timeout(90_000) })) {
    out.push(...splitter.push(delta));
  }
  return [...out, ...splitter.flush()].join(' ');
}

async function main(): Promise<void> {
  if (candidates.length === 0) {
    console.error('No hay ningún modelo de conversación instalado. Ejecuta «npm run models».');
    process.exit(1);
  }
  const report: Record<string, unknown> = { date: new Date().toISOString(), simulated, hardware, candidates: [] };
  const lines = [`# Medición en esta PC${simulated ? ' (SIMULADA: los números no significan nada)' : ''}`, ''];
  lines.push(`${hardware.cpu}, RAM ${(hardware.totalRam / 1024 ** 3).toFixed(1)} GB, libre ${(hardware.freeRam / 1024 ** 3).toFixed(1)} GB.`, '');

  // Test audio for speech recognition: the offline Windows voices.
  let clips: { text: string; samples: Float32Array }[] = [];
  const voice = installedVoices().find((v) => v.culture.startsWith('en-'));
  if (voice) {
    synthesize(PHRASES.map((text) => ({ voice: voice.name, text })));
    clips = PHRASES.map((text) => {
      const wav = parseWav(readFileSync(wavPath(voice.name, text)));
      return { text, samples: resample(wav.samples, wav.sampleRate, 16000) };
    });
  } else {
    lines.push('No hay voz de Windows en inglés: no se mide el reconocimiento.', '');
  }

  for (const id of candidates) {
    console.log(`\n== ${id}`);
    const stored = store.settings();
    const settings: Settings = {
      ...stored,
      llmId: id,
      sttId: values.stt ?? stored.sttId,
      ttsId: values.tts ?? stored.ttsId,
      intensity: 'al-momento',
    };
    const provider = createModelProvider(modelDirectory(), simulated);
    const config = loadScoringConfig(join(root, 'config', 'scoring.json'));
    const engines = createEngines({ catalog, base, settings: () => settings, provider, simulated, threads: 4 });
    const status = engines.status();
    if (!simulated && selectEntry(catalog, base, 'llm', id)?.id !== id) status.missing.push(id);
    if (status.missing.length) {
      console.error(`Faltan: ${status.missing.join(', ')}. No se mide ${id}.`);
      lines.push(`## ${id}`, `No medido. Faltan: ${status.missing.join(', ')}.`, '');
      continue;
    }
    const memory = monitorMemory(process.pid);
    try {
      const llmNumbers: Measurement = await measureLlm({ catalog, base, id, compute: settings.compute, simulated });
      if (!simulated) store.saveMeasurement(id, llmNumbers);

      const speech = engines.speech();
      const llm = engines.llm();
      let started = performance.now();
      const notice = await llm.start();
      const llmLoadMs = performance.now() - started;

      started = performance.now();
      const spoken = await speech.synthesize('Hello, it is good to talk with you today.', settings.voice, settings.speed);
      const ttsFirstMs = performance.now() - started;
      started = performance.now();
      const again = await speech.synthesize('Tell me what you did last weekend.', settings.voice, settings.speed);
      const ttsRtf = (performance.now() - started) / 1000 / (again.samples.length / again.sampleRate);

      let errors = 0;
      let total = 0;
      let audioSeconds = 0;
      let sttLoadMs = 0;
      let sttMs = 0;
      for (const [i, clip] of clips.entries()) {
        started = performance.now();
        const heard = await speech.transcribe(clip.samples);
        const took = performance.now() - started;
        if (i === 0) sttLoadMs = took;
        else {
          sttMs += took;
          audioSeconds += clip.samples.length / 16000;
        }
        errors += wordErrors(words(clip.text), words(heard));
        total += words(clip.text).length;
      }

      // End of speech to the first sound of the tutor, through the real session.
      const assessor = createAssessor(provider, config);
      async function firstAudio(intensity: Settings['intensity']): Promise<number | null> {
        if (!clips[0]) return null;
        let asked = 0;
        let speaking = false;
        let result: number | null = null;
        // The user's own audio is echoed first: only audio that follows a tutor sentence counts.
        const send = (message: ServerMessage) => {
          if (message.type === 'sentence') speaking = true;
        };
        const session = createSession({
          stt: speech, tts: speech, vad: speech, llm, assessor, config, send,
          settings: () => ({ ...settings, intensity }),
          sendAudio: () => {
            if (asked && speaking && result === null) result = Math.round(performance.now() - asked);
          },
          playbackGraceMs: 0,
          tailMs: 0,
        });
        session.start();
        await session.idle();
        session.playbackDone();
        const clip = clips[0].samples;
        for (let at = 0; at < clip.length; at += 1600) session.audio(clip.subarray(at, at + 1600));
        speaking = false;
        asked = performance.now();
        session.endTurn();
        await session.idle();
        session.close();
        return result;
      }
      // Once to load the pronunciation model, which is not part of a normal turn.
      await firstAudio('al-momento');
      const firstAudioMs = await firstAudio('solo-resumen');
      const firstAudioCheckedMs = await firstAudio('al-momento');

      const history: ChatMessage[] = [];
      const transcript: string[] = [];
      for (const turn of TUTOR_TURNS) {
        history.push({ role: 'user', content: turn });
        const answer = await reply(llm, history);
        history.push({ role: 'assistant', content: answer });
        transcript.push(`- **Tú:** ${turn}`, `  **Tutor:** ${answer}`);
      }

      const peak = memory.stop();
      const result = {
        id,
        notice,
        llm: llmNumbers,
        llmLoadMs: Math.round(llmLoadMs),
        ttsFirstMs: Math.round(ttsFirstMs),
        ttsRtf,
        sttLoadMs: Math.round(sttLoadMs),
        sttRtf: audioSeconds ? sttMs / 1000 / audioSeconds : null,
        sttWordErrorRate: total ? errors / total : null,
        firstAudioMs,
        firstAudioCheckedMs,
        stt: selectEntry(catalog, base, 'stt', settings.sttId, ['parakeet-110m-en'])?.id ?? null,
        tts: selectEntry(catalog, base, 'tts', settings.ttsId, ['supertonic-3'])?.id ?? null,
        peakMemoryMb: peak,
        sampleRate: spoken.sampleRate,
        transcript,
      };
      (report.candidates as unknown[]).push(result);
      const n = (x: number | null, d = 0) => (x === null ? 'sin dato' : x.toFixed(d));
      lines.push(
        `## ${id}`,
        `Voz a texto: ${result.stt ?? 'simulada'}. Voz: ${result.tts ?? 'simulada'}.`,
        ...(notice ? [notice] : []),
        `- Carga del modelo de conversación: ${n(llmNumbers.loadMs)} ms`,
        `- Primer token: ${n(llmNumbers.firstTokenMs)} ms; velocidad: ${n(llmNumbers.tokensPerSecond, 1)} tokens/s`,
        `- Memoria máxima de todo el proceso: ${n(peak)} MB (solo el modelo de conversación: ${n(llmNumbers.peakMemoryMb)} MB)`,
        `- Voz a texto: factor de tiempo real ${n(result.sttRtf, 2)}; errores de palabra ${result.sttWordErrorRate === null ? 'sin dato' : `${(result.sttWordErrorRate * 100).toFixed(0)} %`} (voz sintética de Windows, no es tu voz)`,
        `- Texto a voz: factor de tiempo real ${n(ttsRtf, 2)}`,
        `- Desde que terminas de hablar hasta el primer sonido del tutor: ${n(firstAudioMs)} ms sin esperar la pronunciación; ${n(firstAudioCheckedMs)} ms revisándola antes (modo «al momento»)`,
        '', '### Seis turnos para leer', ...transcript, '',
      );
    } catch (error) {
      console.error(error);
      lines.push(`## ${id}`, `Falló: ${(error as Error).message}`, '');
      process.exitCode = 1;
    } finally {
      memory.stop();
      await engines.unload();
    }
  }

  const directory = join(root, 'data', 'bench');
  mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(join(directory, `${stamp}.json`), JSON.stringify(report, null, 2));
  writeFileSync(join(directory, `${stamp}.md`), lines.join('\n'));
  console.log(`\n${lines.join('\n')}\nInforme: ${join(directory, `${stamp}.md`)}`);
}

await main();
process.exit(process.exitCode ?? 0);

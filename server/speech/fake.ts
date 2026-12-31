/** Simulated speech engines: energy detector, canned transcripts and beeps instead of a voice. */
import { WINDOW } from '../vad/types.js';
import type { SpeechHost } from './host.js';

const TRANSCRIPTS = [
  'I saw a big ship near the beach today.',
  'I think we should visit the old town.',
  'Last weekend I walked around the park.',
];

export function createFakeSpeech(): SpeechHost {
  let turn = 0;
  let rest = 0;
  let energy = 0;
  return {
    transcribe: async () => TRANSCRIPTS[turn++ % TRANSCRIPTS.length]!,
    async synthesize(text) {
      const sampleRate = 16000;
      const seconds = Math.min(6, 0.3 + text.length * 0.025);
      const samples = Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => {
        const beat = (i % 4000) / 4000;
        return 0.08 * Math.sin(i * 0.12) * Math.max(0, Math.sin(beat * Math.PI));
      });
      return { samples, sampleRate };
    },
    async detect(samples) {
      const flags: boolean[] = [];
      for (const s of samples) {
        energy += s * s;
        if (++rest === WINDOW) {
          flags.push(Math.sqrt(energy / WINDOW) > 0.02);
          rest = energy = 0;
        }
      }
      return flags;
    },
    reset: async () => void (rest = energy = 0),
    stop: () => {},
    pid: () => undefined,
  };
}

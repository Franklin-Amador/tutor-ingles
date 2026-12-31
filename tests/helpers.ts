import { fileURLToPath } from 'node:url';
import { fakeVocab, framesForTokens, logitsFromFrames, type Frame } from '../server/pronunciation/acoustic/fake.js';
import type { AcousticModel } from '../server/pronunciation/acoustic/types.js';
import { assess } from '../server/pronunciation/assess.js';
import { loadScoringConfig, type ScoringConfig } from '../server/pronunciation/config.js';
import type { AssessmentResult } from '../shared/types.js';

export const vocab = fakeVocab();
/** The file as shipped: only the calibrated confusions can be errors. */
export const shipped = loadScoringConfig(fileURLToPath(new URL('../config/scoring.json', import.meta.url)));
/** The engine without that restriction, so the scoring of every confusion can be tested. */
export const config: ScoringConfig = { ...shipped, calibration: undefined };
/** Lets the scoring tests use single words to isolate one sound at a time. */
export const anyLength = { ...config, shortContext: { minWords: 0, minPhones: 0 } };

/** Speech-like test signal: a modulated tone with quiet edges. */
export function speech(seconds = 1.5): Float32Array {
  const n = Math.round(seconds * 16000);
  return Float32Array.from({ length: n }, (_, i) => {
    const inside = i > n * 0.15 && i < n * 0.85;
    return inside ? 0.3 * Math.sin(i * 0.2) * (0.6 + 0.4 * Math.sin(i * 0.003)) : 0.0005 * Math.sin(i * 1.3);
  });
}

export function scripted(frames: Frame[]): AcousticModel {
  return { vocab, simulated: false, infer: async () => logitsFromFrames(vocab, frames) };
}

/** Assess `text` against a model that "hears" the space-separated tokens. */
export function hear(
  text: string,
  heard: string | Frame[],
  settings = anyLength,
  focus?: string,
): Promise<AssessmentResult> {
  const frames = typeof heard === 'string' ? framesForTokens(heard.split(' ')) : heard;
  return assess(scripted(frames), settings, speech(), text, focus);
}

export function scored(result: AssessmentResult) {
  if (result.kind !== 'scored') throw new Error(`rejected: ${result.reason}`);
  return result;
}

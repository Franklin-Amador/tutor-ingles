import type { Vocab } from './vocab.js';

export interface Logits {
  frames: number;
  data: Float32Array;
}

export interface AcousticModel {
  readonly vocab: Vocab;
  readonly simulated: boolean;
  release?(): Promise<void>;
  /**
   * @param samples 16 kHz mono, zero mean / unit variance.
   * @param expected canonical tokens of the target text. ONLY the simulated model reads them.
   */
  infer(samples: Float32Array, expected: readonly string[]): Promise<Logits>;
}

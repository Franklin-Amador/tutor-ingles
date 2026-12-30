import type { RejectReason } from '../../../shared/types.js';

export const QUALITY = {
  minSeconds: 0.3,
  /** Shortest plausible duration per expected phone. */
  minSecondsPerPhone: 0.035,
  minPeak: 0.02,
  minRms: 0.004,
  maxClippedFraction: 0.005,
  minSnrDb: 8,
  /** Below this noise floor the recording is quiet enough regardless of the SNR estimate. */
  quietFloorDb: -50,
} as const;

export function checkAudio(samples: Float32Array, sampleRate: number, phoneCount: number): RejectReason | null {
  const seconds = samples.length / sampleRate;
  if (seconds < Math.max(QUALITY.minSeconds, phoneCount * QUALITY.minSecondsPerPhone)) return 'too_short';
  let peak = 0;
  let energy = 0;
  let clipped = 0;
  for (const s of samples) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
    energy += s * s;
  }
  if (peak < QUALITY.minPeak || Math.sqrt(energy / samples.length) < QUALITY.minRms) return 'silent';
  if (clipped / samples.length > QUALITY.maxClippedFraction) return 'clipped';

  const size = Math.round(sampleRate * 0.02);
  const levels: number[] = [];
  for (let start = 0; start + size <= samples.length; start += size) {
    let e = 0;
    for (let i = start; i < start + size; i++) e += samples[i]! * samples[i]!;
    levels.push(10 * Math.log10(e / size + 1e-12));
  }
  levels.sort((a, b) => a - b);
  const at = (q: number) => levels[Math.floor(q * (levels.length - 1))]!;
  const floor = at(0.05);
  if (floor > QUALITY.quietFloorDb && at(0.95) - floor < QUALITY.minSnrDb) return 'noisy';
  return null;
}

/** Zero mean, unit variance, as the acoustic model expects. */
export function normalise(samples: Float32Array): Float32Array {
  let mean = 0;
  for (const s of samples) mean += s;
  mean /= samples.length || 1;
  let variance = 0;
  for (const s of samples) variance += (s - mean) ** 2;
  const std = Math.sqrt(variance / (samples.length || 1) + 1e-7);
  return Float32Array.from(samples, (s) => (s - mean) / std);
}

/**
 * Band-limited resampling with a Hann-windowed sinc low-pass, so that content above the
 * target Nyquist frequency is removed instead of aliasing into the speech band.
 */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input.slice();
  const ratio = fromRate / toRate;
  // Normalised cutoff (cycles per input sample), slightly below the lower Nyquist.
  const cutoff = 0.5 * Math.min(1, toRate / fromRate) * 0.92;
  const halfWidth = Math.ceil(16 / (2 * cutoff));
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const center = i * ratio;
    const first = Math.max(0, Math.ceil(center - halfWidth));
    const last = Math.min(input.length - 1, Math.floor(center + halfWidth));
    let sum = 0;
    let weight = 0;
    for (let j = first; j <= last; j++) {
      const x = j - center;
      const a = 2 * Math.PI * cutoff * x;
      const sinc = x === 0 ? 1 : Math.sin(a) / a;
      const h = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / halfWidth));
      sum += h * input[j]!;
      weight += h;
    }
    out[i] = weight === 0 ? 0 : sum / weight;
  }
  return out;
}

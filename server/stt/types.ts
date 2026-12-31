export interface SttEngine {
  /** 16 kHz mono. */
  transcribe(samples: Float32Array): Promise<string>;
}

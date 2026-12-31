export interface VadEngine {
  /** One flag per consumed window of `WINDOW` samples (16 kHz); partial windows are kept. */
  detect(samples: Float32Array): Promise<boolean[]>;
  reset(): Promise<void>;
}

export const WINDOW = 512;

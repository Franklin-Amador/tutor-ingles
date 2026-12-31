export interface SpeechAudio {
  samples: Float32Array;
  sampleRate: number;
}

export interface TtsEngine {
  synthesize(text: string, voice: number, speed: number): Promise<SpeechAudio>;
}

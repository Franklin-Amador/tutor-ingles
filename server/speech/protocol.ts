/** Messages between the server and the sherpa-onnx child process. */
export interface SpeechPaths {
  stt: { kind: 'moonshine' | 'nemo'; directory: string } | null;
  tts: { kind: 'kokoro' | 'supertonic'; directory: string } | null;
  vad: string | null;
  threads: number;
}

export type SpeechRequest = { id: number } & (
  | { op: 'configure'; paths: SpeechPaths }
  | { op: 'stt'; samples: Float32Array }
  | { op: 'tts'; text: string; voice: number; speed: number }
  | { op: 'vad'; samples: Float32Array }
  | { op: 'vad-reset' }
);

export type SpeechResponse = { id: number; value?: unknown; error?: string };

/** Contract for stage B: models, hardware, settings and the conversation WebSocket. */
import type { AssessmentResult, Correction, WordResult } from './types.js';

export type Level = 'A2' | 'B1' | 'B2' | 'C1';
export type Topic = 'free' | 'job-interview' | 'travel' | 'restaurant' | 'meeting' | 'doctor';
export type Intensity = 'al-momento' | 'al-terminar' | 'solo-resumen';

export interface Settings {
  llmId: string | null;
  sttId: string | null;
  ttsId: string | null;
  level: Level;
  topic: Topic;
  /** Speaker number inside the TTS model. */
  voice: number;
  speed: number;
  intensity: Intensity;
  silenceMs: number;
  compute: 'cpu' | 'gpu';
}

export interface Hardware {
  totalRam: number;
  freeRam: number;
  cpu: string;
  cores: number;
  gpus: { name: string; vram: number }[];
  freeDisk: number;
}

export type Verdict = 'recomendado' | 'posible' | 'no_recomendado';

export interface Recommendation {
  verdict: Verdict;
  reason: string;
  /** Set when the machine is fine but too much memory is in use right now. */
  warning: string | null;
  /** false until the model has been measured on this PC. */
  measured: boolean;
}

export interface Measurement {
  date: string;
  tokensPerSecond: number;
  firstTokenMs: number;
  loadMs: number;
  peakMemoryMb: number | null;
}

export interface DownloadJob {
  id: string;
  state: 'descargando' | 'extrayendo' | 'listo' | 'error' | 'cancelado';
  bytes: number;
  total: number;
  error: string | null;
}

export interface ModelInfo {
  id: string;
  role: 'pronunciation' | 'llm' | 'stt' | 'tts' | 'vad' | 'runtime';
  name: string;
  licence: string;
  notes: string;
  downloadBytes: number;
  diskBytes: number;
  installed: boolean;
  recommendation: Recommendation;
  measurement: Measurement | null;
}

export interface ModelsResponse {
  hardware: Hardware;
  models: ModelInfo[];
  job: DownloadJob | null;
  directory: string;
}

export interface TutorStatus {
  simulated: boolean;
  /** Set when there is probably not enough free memory to load the models now. */
  memoryWarning: string | null;
  /** Spanish names of the pieces still missing for a conversation. */
  missing: string[];
  tutorName: string;
  voices: string[];
}

export type ConversationState = 'listening' | 'thinking' | 'speaking' | 'repeat';

/** How a corrected sound ended up: repeated well, not verifiable, or still to practise. */
export type PracticeState = 'conseguido' | 'sin-confirmar' | 'por-practicar';

export interface SummaryItem {
  result: PracticeState;
  word: string;
  expected: string;
  heard: string;
  title: string;
  tip: string;
  /** The chunk to repeat / listen to. */
  chunk: string;
}

export type ServerMessage =
  | { type: 'ready'; simulated: boolean; notices: string[] }
  | { type: 'state'; state: ConversationState; chunk?: string; word?: string }
  | { type: 'user'; turn: number; text: string; typed: boolean }
  /** Followed by one binary frame: the user's own audio (16 kHz PCM16), kept only in the browser. */
  | { type: 'user_audio'; turn: number }
  | { type: 'assessment'; turn: number; words: WordResult[]; main: Correction | null }
  /** Start of one tutor bubble. */
  | { type: 'tutor'; id: number; kind: 'reply' | 'correction' | 'feedback' | 'system' }
  /** One spoken sentence; when `sampleRate` > 0 one binary PCM16 frame follows. */
  | { type: 'sentence'; id: number; text: string; sampleRate: number }
  /** Nothing else will be spoken for now: answer with playback_done once the queue drains. */
  | { type: 'speech_end' }
  | { type: 'stop_audio' }
  | { type: 'summary'; items: SummaryItem[] }
  | { type: 'error'; message: string };

export type ClientMessage =
  | { type: 'start' }
  | { type: 'end_turn' }
  | { type: 'typed'; text: string }
  | { type: 'interrupt' }
  | { type: 'playback_done' }
  | { type: 'skip_repeat' }
  | { type: 'finish' };

export type ScoredAssessment = Extract<AssessmentResult, { kind: 'scored' }>;

export const CONVERSATION = { maxMessageBytes: 64 * 1024, maxTypedLength: 300, tailMs: 350 } as const;

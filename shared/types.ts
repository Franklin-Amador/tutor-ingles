/** Contract between the server, the web UI and the scripts. */
export type PhoneStatus = 'ok' | 'dudoso' | 'error';
export type WordStatus = PhoneStatus | 'no_evaluada';

export interface CandidateScore {
  confusionId: string;
  /** ln P(confusion) - ln P(expected); positive favours the confusion. */
  llr: number;
  /** Whether the second, frame-posterior signal also points to an error. */
  secondSignal: boolean;
  heard: string;
  /** Set where this confusion is never reported as an error, whatever its scores. */
  blocked?: true;
  /** The same candidate judged on the word alone; absent when that pass did not look at it. */
  crop?: { llr: number; secondSignal: boolean; gop: number };
}

export interface PhoneResult {
  /** Expected IPA. */
  expected: string;
  /** ARPAbet of the dictionary phones covered by this unit (two for merged units). */
  arpabet: string[];
  /** IPA of what was heard; null when unsure. Empty string means "nothing". */
  heard: string | null;
  status: PhoneStatus;
  /** llr is the best candidate's; null when no confusion applies to this sound. */
  scores: { llr: number | null; gop: number; candidates: CandidateScore[] };
  startMs: number;
  endMs: number;
  confusionId?: string;
  title?: string;
  tip?: string;
  examples?: string[];
}

export interface WordResult {
  text: string;
  status: WordStatus;
  phones: PhoneResult[];
  startMs: number | null;
  endMs: number | null;
}

export interface Correction {
  wordIndex: number;
  phoneIndex: number;
  word: string;
  expected: string;
  heard: string;
  confusionId: string;
  title: string;
  tip: string;
  examples: string[];
}

export type RejectReason = 'too_short' | 'silent' | 'clipped' | 'noisy' | 'mismatch';

export interface ThresholdsInfo {
  version: string;
  calibrated: boolean;
  /** Confusion ids measured well enough to be reported as errors; absent when unrestricted. */
  reliable?: string[];
  /** The part of `reliable` that also applies to free conversation. */
  reliableInConversation?: string[];
}

export type AssessmentResult =
  | {
      kind: 'rejected';
      reason: RejectReason;
      message: string;
      simulated: boolean;
      thresholds: ThresholdsInfo;
    }
  | {
      kind: 'scored';
      words: WordResult[];
      main: Correction | null;
      secondary: Correction[];
      /** Too few words or sounds: nothing is reported as an error. */
      shortContext: boolean;
      simulated: boolean;
      thresholds: ThresholdsInfo;
    };

export interface StatusResponse {
  model: { installed: boolean; simulated: boolean; error: string | null; directory: string };
  ready: boolean;
  thresholds: ThresholdsInfo;
  limits: { maxSeconds: number; maxTextLength: number };
}

export interface ApiError {
  error: string;
}

export const LIMITS = { maxSeconds: 30, maxTextLength: 300, sampleRate: 16000 } as const;

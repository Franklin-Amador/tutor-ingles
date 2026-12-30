import type { ApiError, AssessmentResult, StatusResponse } from '../../shared/types';
import { toWavBlob } from './audio';

async function read<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as T | ApiError | null;
  if (!response.ok || body === null) {
    throw new Error((body as ApiError | null)?.error ?? `Error del servidor (${response.status}).`);
  }
  return body as T;
}

export const getStatus = async () => read<StatusResponse>(await fetch('/api/status'));

export async function assessAudio(samples: Float32Array, text: string, focus?: string): Promise<AssessmentResult> {
  const form = new FormData();
  form.set('text', text);
  if (focus) form.set('focus', focus);
  form.set('audio', toWavBlob(samples), 'audio.wav');
  return read<AssessmentResult>(await fetch('/api/pronunciation', { method: 'POST', body: form }));
}

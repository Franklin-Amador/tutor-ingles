import type { ModelsResponse, Settings, TutorStatus, Measurement } from '../../shared/tutor';
import type { ApiError, AssessmentResult, StatusResponse } from '../../shared/types';
import { toWavBlob } from './audio';

async function read<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as T | ApiError | null;
  if (!response.ok || body === null) {
    throw new Error((body as ApiError | null)?.error ?? `Error del servidor (${response.status}).`);
  }
  return body as T;
}

const send = async <T>(url: string, body: unknown, method = 'POST') =>
  read<T>(await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

export const getStatus = async () => read<StatusResponse>(await fetch('/api/status'));
export const getTutor = async () => read<TutorStatus>(await fetch('/api/tutor'));
export const getModels = async () => read<ModelsResponse>(await fetch('/api/models'));
export const getJob = async () => read<{ job: ModelsResponse['job'] }>(await fetch('/api/models/job'));
export const downloadModel = (id: string) => send<unknown>('/api/models/download', { id, confirm: true });
export const cancelDownload = (id: string) => send<unknown>('/api/models/cancel', { id });
export const measureModel = (id: string) => send<Measurement>('/api/models/measure', { id });
export const getSettings = async () => read<Settings>(await fetch('/api/settings'));
export const saveSettings = (settings: Settings) => send<Settings>('/api/settings', settings, 'PUT');

export async function fetchModelSpeech(text: string, slow = false): Promise<Blob> {
  const response = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(slow ? { text, slow } : { text }),
  });
  if (!response.ok) await read(response);
  return response.blob();
}

export async function assessAudio(samples: Float32Array, text: string, focus?: string): Promise<AssessmentResult> {
  const form = new FormData();
  form.set('text', text);
  if (focus) form.set('focus', focus);
  form.set('audio', toWavBlob(samples), 'audio.wav');
  return read<AssessmentResult>(await fetch('/api/pronunciation', { method: 'POST', body: form }));
}

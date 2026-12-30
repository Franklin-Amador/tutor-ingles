import { resample } from '../../shared/resample';
import { LIMITS } from '../../shared/types';
import { encodeWav, parseWav } from '../../shared/wav';

export interface Recording {
  stop(): Promise<Float32Array>;
  cancel(): void;
}

/** Records the raw microphone signal (no browser processing) and returns it at 16 kHz mono. */
export async function startRecording(onLevel: (level: number) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const context = new AudioContext();
  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (context.state !== 'closed') void context.close();
  };
  try {
    await context.audioWorklet.addModule('/recorder-worklet.js');
    const source = context.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(context, 'recorder');
    const chunks: Float32Array[] = [];
    let length = 0;
    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (length >= context.sampleRate * LIMITS.maxSeconds) return;
      chunks.push(data);
      length += data.length;
      let peak = 0;
      for (const s of data) peak = Math.max(peak, Math.abs(s));
      onLevel(peak);
    };
    source.connect(node);
    // The node outputs silence; connecting it keeps the graph running.
    node.connect(context.destination);
    await context.resume();
    return {
      async stop() {
        const all = new Float32Array(length);
        let offset = 0;
        for (const chunk of chunks) {
          all.set(chunk, offset);
          offset += chunk.length;
        }
        const rate = context.sampleRate;
        release();
        return resample(all, rate, LIMITS.sampleRate).slice(0, LIMITS.sampleRate * LIMITS.maxSeconds);
      },
      cancel: release,
    };
  } catch (error) {
    release();
    throw error;
  }
}

export async function loadWavFile(file: File): Promise<Float32Array> {
  if (file.size > 20_000_000) throw new Error('El archivo es demasiado grande.');
  const wav = parseWav(new Uint8Array(await file.arrayBuffer()));
  const samples = resample(wav.samples, wav.sampleRate, LIMITS.sampleRate);
  if (samples.length > LIMITS.sampleRate * LIMITS.maxSeconds) {
    throw new Error(`El audio supera los ${LIMITS.maxSeconds} segundos.`);
  }
  return samples;
}

export function toWavBlob(samples: Float32Array): Blob {
  return new Blob([encodeWav(samples, LIMITS.sampleRate)], { type: 'audio/wav' });
}

let current: HTMLAudioElement | null = null;

export function play(samples: Float32Array, startMs = 0, endMs = Infinity): void {
  const from = Math.floor((startMs / 1000) * LIMITS.sampleRate);
  const to = Number.isFinite(endMs) ? Math.ceil((endMs / 1000) * LIMITS.sampleRate) : samples.length;
  const url = URL.createObjectURL(toWavBlob(samples.subarray(from, to)));
  current?.pause();
  current = new Audio(url);
  current.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true });
  void current.play();
}

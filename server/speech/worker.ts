/**
 * sherpa-onnx lives in this separate process: it ships its own onnxruntime.dll, which clashes with
 * the one of onnxruntime-node (loading sherpa first makes onnxruntime-node fail on Windows).
 */
import { join } from 'node:path';
import { loadSherpa } from '../native.js';
import { WINDOW } from '../vad/types.js';
import type { SpeechPaths, SpeechRequest, SpeechResponse } from './protocol.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const sherpa: any = loadSherpa();

let paths: SpeechPaths | null = null;
let recognizer: any = null;
let tts: any = null;
let vad: any = null;
let rest = new Float32Array(0);

function need<T>(value: T | null | undefined, what: string): T {
  if (!value) throw new Error(`Falta el modelo de ${what}.`);
  return value;
}

function loadStt(): any {
  if (recognizer) return recognizer;
  const { kind, directory } = need(paths?.stt, 'voz a texto');
  const file = (name: string) => join(directory, name);
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      ...(kind === 'moonshine'
        ? { moonshine: { encoder: file('encoder_model.ort'), mergedDecoder: file('decoder_model_merged.ort') } }
        : { nemoCtc: { model: file('model.int8.onnx') } }),
      tokens: file('tokens.txt'),
      numThreads: paths!.threads,
      provider: 'cpu',
      debug: 0,
    },
  });
  return recognizer;
}

function loadTts(): any {
  if (tts) return tts;
  const { kind, directory } = need(paths?.tts, 'texto a voz');
  const file = (name: string) => join(directory, name);
  const model =
    kind === 'kokoro'
      ? {
          kokoro: {
            model: file('model.int8.onnx'),
            voices: file('voices.bin'),
            tokens: file('tokens.txt'),
            lexicon: file('lexicon-en-us.txt'),
          },
        }
      : {
          supertonic: {
            durationPredictor: file('duration_predictor.int8.onnx'),
            textEncoder: file('text_encoder.int8.onnx'),
            vectorEstimator: file('vector_estimator.int8.onnx'),
            vocoder: file('vocoder.int8.onnx'),
            ttsJson: file('tts.json'),
            unicodeIndexer: file('unicode_indexer.bin'),
            voiceStyle: file('voice.bin'),
          },
        };
  tts = new sherpa.OfflineTts({ model: { ...model, numThreads: 2, provider: 'cpu', debug: false }, maxNumSentences: 1 });
  return tts;
}

function loadVad(): any {
  vad ??= new sherpa.Vad(
    {
      sileroVad: {
        model: need(paths?.vad, 'detección de voz'),
        threshold: 0.5,
        minSpeechDuration: 0.15,
        minSilenceDuration: 0.2,
        windowSize: WINDOW,
      },
      sampleRate: 16000,
      numThreads: 1,
      debug: false,
    },
    60,
  );
  return vad;
}

function handle(request: SpeechRequest): unknown {
  switch (request.op) {
    case 'configure':
      paths = request.paths;
      recognizer = tts = vad = null;
      return true;
    case 'stt': {
      const engine = loadStt();
      const stream = engine.createStream();
      stream.acceptWaveform({ sampleRate: 16000, samples: request.samples });
      engine.decode(stream);
      return String(engine.getResult(stream).text ?? '').trim();
    }
    case 'tts': {
      const engine = loadTts();
      const generationConfig = new sherpa.GenerationConfig({
        sid: Math.min(request.voice, Math.max(0, engine.numSpeakers - 1)),
        speed: request.speed,
        ...(paths!.tts!.kind === 'supertonic' ? { numSteps: 5, extra: { lang: 'en' } } : {}),
      });
      const audio = engine.generate({ text: request.text, generationConfig, enableExternalBuffer: false });
      return { samples: audio.samples, sampleRate: audio.sampleRate };
    }
    case 'vad': {
      const detector = loadVad();
      const all = new Float32Array(rest.length + request.samples.length);
      all.set(rest);
      all.set(request.samples, rest.length);
      const flags: boolean[] = [];
      let offset = 0;
      for (; offset + WINDOW <= all.length; offset += WINDOW) {
        detector.acceptWaveform(all.slice(offset, offset + WINDOW));
        flags.push(detector.isDetected());
        while (!detector.isEmpty()) detector.pop();
      }
      rest = all.slice(offset);
      return flags;
    }
    case 'vad-reset':
      rest = new Float32Array(0);
      vad?.reset();
      return true;
  }
}

process.on('message', (request: SpeechRequest) => {
  let response: SpeechResponse;
  try {
    response = { id: request.id, value: handle(request) };
  } catch (error) {
    response = { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
  process.send?.(response);
});
// The parent is gone: nothing left to do.
process.on('disconnect', () => process.exit(0));

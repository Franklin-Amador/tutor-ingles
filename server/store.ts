/** Small JSON files in data/: validated on read, written atomically. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { Measurement, Settings } from '../shared/tutor.js';

export const settingsSchema = z.strictObject({
  llmId: z.string().max(60).nullable(),
  sttId: z.string().max(60).nullable(),
  ttsId: z.string().max(60).nullable(),
  level: z.enum(['A2', 'B1', 'B2', 'C1']),
  topic: z.enum(['free', 'job-interview', 'travel', 'restaurant', 'meeting', 'doctor']),
  voice: z.number().int().min(0).max(100),
  speed: z.number().min(0.6).max(1.5),
  intensity: z.enum(['al-momento', 'al-terminar', 'solo-resumen']),
  silenceMs: z.number().int().min(400).max(3000),
  compute: z.enum(['cpu', 'gpu']),
});

export const DEFAULT_SETTINGS: Settings = {
  llmId: null,
  sttId: null,
  ttsId: null,
  level: 'B1',
  topic: 'free',
  voice: 0,
  speed: 1,
  intensity: 'al-momento',
  silenceMs: 800,
  compute: 'cpu',
};

const measurementsSchema = z.record(
  z.string(),
  z.object({
    date: z.string(),
    tokensPerSecond: z.number(),
    firstTokenMs: z.number(),
    loadMs: z.number(),
    peakMemoryMb: z.number().nullable(),
  }),
);

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2));
  renameSync(temporary, path);
}

function readJson<T>(path: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`Archivo ignorado (no válido): ${path}`);
    return fallback;
  }
}

export function createStore(dataDirectory: string) {
  const settingsPath = join(dataDirectory, 'settings.json');
  const measurementsPath = join(dataDirectory, 'measurements.json');
  return {
    directory: dataDirectory,
    settings: (): Settings => readJson(settingsPath, settingsSchema, DEFAULT_SETTINGS),
    saveSettings: (settings: Settings) => writeJson(settingsPath, settings),
    measurements: (): Record<string, Measurement> => readJson(measurementsPath, measurementsSchema, {}),
    saveMeasurement(id: string, measurement: Measurement) {
      writeJson(measurementsPath, { ...readJson(measurementsPath, measurementsSchema, {}), [id]: measurement });
    },
  };
}
export type Store = ReturnType<typeof createStore>;

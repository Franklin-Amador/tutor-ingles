/**
 * Pure estimate of whether a model suits this PC, counting the whole set that runs at once
 * (pronunciation + speech to text + voice + language model and its context) against TOTAL RAM
 * minus what Windows and the browser need. Numbers are estimates until measured here.
 */
import type { Hardware, Measurement, Recommendation, Verdict } from '../../shared/tutor.js';
import { diskBytes, type CatalogEntry } from '../models/catalog.js';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
export const ESTIMATE = {
  windowsReserve: 3.5 * GB,
  /** Spare memory needed to call something "recommended". */
  comfort: 1.5 * GB,
  pronunciation: 500 * MB,
  stt: 300 * MB,
  tts: 350 * MB,
  app: 200 * MB,
  /** Used for non-LLM entries: the smallest language model must still fit beside them. */
  smallestLlm: 900 * MB,
  /** Above this file size a CPU with few cores answers too slowly for comfort. */
  slowFileBytes: 1.5e9,
} as const;

const gb = (bytes: number) => `${(bytes / GB).toFixed(1)} GB`;

export function setBytes(llmBytes: number): number {
  return llmBytes + ESTIMATE.pronunciation + ESTIMATE.stt + ESTIMATE.tts + ESTIMATE.app;
}

/** null when the set that runs a conversation fits in the memory that is free right now. */
export function memoryWarning(freeRam: number, llmBytes: number): string | null {
  const needed = setBytes(llmBytes);
  return freeRam < needed
    ? `Ahora mismo hay ${gb(freeRam)} libres y el conjunto usa unos ${gb(needed)}: cierra programas antes de conversar.`
    : null;
}

export const llmMemoryBytes = (entry: CatalogEntry, measurement: Measurement | null): number =>
  measurement?.peakMemoryMb ? measurement.peakMemoryMb * MB : entry.memoryMb * MB;

export function recommend(
  hardware: Hardware,
  entry: CatalogEntry,
  options: { installed?: boolean; measurement?: Measurement | null } = {},
): Recommendation {
  const measurement = entry.role === 'llm' ? (options.measurement ?? null) : null;
  const llmBytes = entry.role !== 'llm' ? ESTIMATE.smallestLlm : llmMemoryBytes(entry, measurement);
  const needed = setBytes(llmBytes);
  const warning = memoryWarning(hardware.freeRam, llmBytes);
  const result = (verdict: Verdict, reason: string): Recommendation => ({
    verdict,
    reason,
    warning,
    measured: measurement !== null,
  });

  if (!options.installed && hardware.freeDisk < diskBytes(entry) + 500e6) {
    return result('no_recomendado', `No hay espacio en disco: hacen falta unos ${Math.ceil(diskBytes(entry) / 1e6)} MB.`);
  }
  const available = hardware.totalRam - ESTIMATE.windowsReserve;
  if (needed > available) {
    return result(
      'no_recomendado',
      `El conjunto necesita unos ${gb(needed)} y esta PC solo puede dedicar ${gb(Math.max(0, available))} de ${gb(hardware.totalRam)}.`,
    );
  }
  if (measurement) {
    const speed = `${measurement.tokensPerSecond.toFixed(1)} tokens/s medidos en esta PC`;
    if (measurement.tokensPerSecond < 4) return result('no_recomendado', `Demasiado lento para conversar: ${speed}.`);
    if (measurement.tokensPerSecond < 8) return result('posible', `Funciona, pero con pausas: ${speed}.`);
  }
  if (needed > available - ESTIMATE.comfort) {
    return result('posible', `Cabe justo: el conjunto usa unos ${gb(needed)} de ${gb(hardware.totalRam)}. Cierra otros programas.`);
  }
  if (measurement) return result('recomendado', `${measurement.tokensPerSecond.toFixed(1)} tokens/s medidos en esta PC.`);
  if (entry.role === 'llm') {
    const bytes = entry.files[0]!.bytes;
    const fitsGpu = hardware.gpus.some((g) => g.vram >= entry.memoryMb * MB);
    if (bytes > ESTIMATE.slowFileBytes && !fitsGpu && hardware.cores < 8) {
      return result('posible', 'Cabe en memoria, pero sin una GPU suficiente responderá despacio (estimación).');
    }
  }
  return result('recomendado', `Encaja con holgura: el conjunto usa unos ${gb(needed)} de ${gb(hardware.totalRam)} (estimación).`);
}

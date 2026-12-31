/** Reads this PC's memory, CPU, GPUs and free disk. */
import { execFile } from 'node:child_process';
import { availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { promisify } from 'node:util';
import type { Hardware } from '../../shared/tutor.js';
import { freeDiskBytes } from '../models/install.js';

// The registry holds the real 64-bit VRAM size; Win32_VideoController caps it at 4 GB.
const GPU_SCRIPT = `$ErrorActionPreference = 'SilentlyContinue'
$out = Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' |
  Where-Object DriverDesc | ForEach-Object {
    $size = $_.'HardwareInformation.qwMemorySize'
    if (-not $size) { $size = $_.'HardwareInformation.MemorySize' }
    if ($size -is [byte[]]) { $size = [BitConverter]::ToUInt32($size, 0) }
    [pscustomobject]@{ name = $_.DriverDesc; vram = [uint64]$size }
  }
ConvertTo-Json -Compress -InputObject @($out)`;

export function parseGpus(json: string): Hardware['gpus'] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((g) => {
      const { name, vram } = (g ?? {}) as { name?: unknown; vram?: unknown };
      return typeof name === 'string' ? [{ name, vram: Number(vram) || 0 }] : [];
    });
  } catch {
    return [];
  }
}

let gpus: Promise<Hardware['gpus']> | null = null;

function detectGpus(): Promise<Hardware['gpus']> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return (gpus ??= promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', GPU_SCRIPT], {
    timeout: 20_000,
    windowsHide: true,
  }).then(
    (r) => parseGpus(r.stdout),
    () => [],
  ));
}

export async function detectHardware(modelsDirectory: string): Promise<Hardware> {
  return {
    totalRam: totalmem(),
    freeRam: freemem(),
    cpu: cpus()[0]?.model.trim() ?? 'desconocida',
    // Physical cores, assuming two threads per core.
    cores: Math.max(1, Math.round(availableParallelism() / 2)),
    gpus: await detectGpus(),
    freeDisk: await freeDiskBytes(modelsDirectory),
  };
}

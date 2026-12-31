/** Peak working set of a process and all its descendants (Windows only). */
import { spawn } from 'node:child_process';
import { track } from '../children.js';

const script = (root: number) => `$ErrorActionPreference = 'SilentlyContinue'
while ($true) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize
  $ids = @{ ${root} = $true }
  do {
    $added = $false
    foreach ($p in $all) {
      if ($p.ProcessId -ne $PID -and $ids.ContainsKey([int]$p.ParentProcessId) -and -not $ids.ContainsKey([int]$p.ProcessId)) {
        $ids[[int]$p.ProcessId] = $true
        $added = $true
      }
    }
  } while ($added)
  $sum = 0
  foreach ($p in $all) { if ($ids.ContainsKey([int]$p.ProcessId)) { $sum += $p.WorkingSetSize } }
  [Console]::Out.WriteLine([int64]$sum)
  Start-Sleep -Milliseconds 500
}`;

export interface MemoryMonitor {
  /** Stops sampling; null when nothing could be measured. */
  stop(): number | null;
}

export function monitorMemory(rootPid: number | undefined): MemoryMonitor {
  if (process.platform !== 'win32' || !rootPid) return { stop: () => null };
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script(rootPid)], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  track(child);
  let peak = 0;
  child.stdout.on('data', (d: Buffer) => {
    for (const line of d.toString().split(/\r?\n/)) peak = Math.max(peak, Number(line) || 0);
  });
  child.on('error', () => {});
  return {
    stop() {
      child.kill('SIGKILL');
      return peak ? Math.round(peak / 1024 ** 2) : null;
    },
  };
}

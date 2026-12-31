/**
 * Proves that the app stays on this PC. Starts the real server, runs one pronunciation assessment
 * and one spoken conversation turn, and samples the sockets of the whole process tree meanwhile.
 * Fails on any TCP connection or UDP endpoint with a non-loopback address.
 * Usage: npm run check:offline   (Windows, real models installed)
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import { projectRoot } from '../server/paths.js';
import { floatToPcm16 } from '../shared/pcm.js';
import type { ServerMessage } from '../shared/tutor.js';
import type { AssessmentResult } from '../shared/types.js';
import { encodeWav, parseWav } from '../shared/wav.js';
import { installedVoices, synthesize, wavPath } from './synthesize.js';

const SENTENCE = 'Today I went to the beach with my friends.';
/** onnxruntime uploads its telemetry some seconds after starting, so keep watching. */
const DWELL_MS = Number(process.env.OFFLINE_DWELL_MS ?? 30_000);

/** One JSON line per sample: the processes of the tree and their sockets, as netstat prints them. */
const SAMPLER = `$ErrorActionPreference = 'SilentlyContinue'
$root = [int]$env:TUTOR_ROOT_PID
$tree = @{ $root = 'node.exe' }
while ($true) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name
  do {
    $added = $false
    foreach ($p in $all) {
      if (-not $tree.ContainsKey([int]$p.ProcessId) -and $tree.ContainsKey([int]$p.ParentProcessId)) {
        $tree[[int]$p.ProcessId] = $p.Name
        $added = $true
      }
    }
  } while ($added)
  $sockets = @(netstat -ano | ForEach-Object {
    $f = $_.Trim() -split '\\s+'
    if (($f[0] -eq 'TCP' -or $f[0] -eq 'UDP') -and $tree.ContainsKey([int]$f[-1])) {
      @{ proto = $f[0]; local = $f[1]; remote = $f[2]; pid = [int]$f[-1] }
    }
  })
  $names = @($tree.Keys | ForEach-Object { @{ pid = $_; name = $tree[$_] } })
  [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 4 @{ processes = $names; sockets = $sockets }))
  Start-Sleep -Milliseconds 300
}`;

interface Sample {
  processes: { pid: number; name: string }[];
  sockets: { proto: 'TCP' | 'UDP'; local: string; remote: string; pid: number }[];
}

const loopback = (address: string) => /^(127\.|\[::1\])/.test(address);
/** A TCP listener has no peer: netstat shows 0.0.0.0:0 or [::]:0. */
const noPeer = (address: string) => address === '0.0.0.0:0' || address === '[::]:0' || address === '*:*';

export function isExternal(s: Sample['sockets'][number]): boolean {
  if (s.proto === 'UDP') return !loopback(s.local);
  return noPeer(s.remote) ? !loopback(s.local) : !loopback(s.remote);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });

async function converse(port: number, samples: Float32Array): Promise<void> {
  const origin = `http://127.0.0.1:${port}`;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/conversation`, { headers: { origin } });
  let state = '';
  let heard = '';
  let reply = '';
  let sent = false;
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('La conversación no terminó a tiempo.')), 120_000);
    const speak = async () => {
      // The turn, then enough silence for the end-of-turn detection.
      const audio = new Float32Array(samples.length + 16000 * 2);
      audio.set(samples);
      const pcm = Buffer.from(floatToPcm16(audio).buffer);
      for (let i = 0; i < pcm.length && state === 'listening'; i += 3200) {
        ws.send(pcm.subarray(i, i + 3200));
        await sleep(100);
      }
    };
    ws.on('open', () => ws.send('{"type":"start"}'));
    ws.on('error', fail);
    ws.on('message', (data, binary) => {
      if (binary) return;
      const message = JSON.parse(String(data)) as ServerMessage;
      if (message.type === 'error') fail(new Error(message.message));
      if (message.type === 'user') heard = message.text;
      if (message.type === 'sentence' && heard) reply += ` ${message.text}`;
      if (message.type === 'speech_end') ws.send('{"type":"playback_done"}');
      if (message.type !== 'state') return;
      state = message.state;
      if (state === 'listening' && !sent) {
        sent = true;
        setTimeout(() => void speak(), 500);
      } else if ((state === 'listening' || state === 'repeat') && heard && reply) {
        clearTimeout(timer);
        done();
      }
    });
  });
  console.log(`Turno: «${heard}» → «${reply.trim()}»`);
  ws.close();
}

async function main(): Promise<void> {
  const voice = installedVoices().find((v) => v.culture.startsWith('en-'));
  if (!voice) throw new Error('No hay ninguna voz de Windows en inglés instalada.');
  synthesize([{ voice: voice.name, text: SENTENCE }]);
  const samples = parseWav(readFileSync(wavPath(voice.name, SENTENCE))).samples;

  const port = await freePort();
  // The app must protect itself: do not let this shell's variable do it.
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port) };
  delete env.ORT_DISABLE_TELEMETRY;
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: projectRoot(),
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  let sampler: ChildProcess | null = null;
  const seen = new Set<string>();
  const external = new Map<string, number>();
  let count = 0;
  try {
    sampler = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SAMPLER], {
      env: { ...process.env, TUTOR_ROOT_PID: String(server.pid) },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    createInterface({ input: sampler.stdout! }).on('line', (line) => {
      const sample = JSON.parse(line) as Sample;
      count++;
      const names = new Map(sample.processes.map((p) => [p.pid, p.name]));
      for (const s of sample.sockets) {
        seen.add(names.get(s.pid) ?? String(s.pid));
        if (!isExternal(s)) continue;
        const key = `${names.get(s.pid)} (PID ${s.pid}) ${s.proto} ${s.local} → ${s.remote}`;
        external.set(key, (external.get(key) ?? 0) + 1);
      }
      for (const name of names.values()) seen.add(name);
    });

    for (let i = 0; ; i++) {
      if (await fetch(`http://127.0.0.1:${port}/api/status`).then((r) => r.ok, () => false)) break;
      if (i > 200 || server.exitCode !== null) throw new Error('El servidor no arrancó.');
      await sleep(150);
    }
    const form = new FormData();
    form.set('text', SENTENCE);
    form.set('audio', new Blob([encodeWav(samples, 16000)]), 'a.wav');
    const response = await fetch(`http://127.0.0.1:${port}/api/pronunciation`, { method: 'POST', body: form });
    const result = (await response.json()) as AssessmentResult;
    if (!response.ok || result.kind !== 'scored' || result.simulated) {
      throw new Error(`La evaluación real no funcionó: ${JSON.stringify(result).slice(0, 300)}`);
    }
    console.log('Evaluación de pronunciación hecha.');
    await converse(port, samples);
    console.log(`Vigilando ${DWELL_MS / 1000} s más…`);
    await sleep(DWELL_MS);
  } finally {
    sampler?.kill();
    server.kill('SIGKILL');
  }

  console.log(`Muestras: ${count}. Procesos vigilados: ${[...seen].sort().join(', ')}`);
  if (count < 10) throw new Error('Demasiado pocas muestras: la comprobación no vale.');
  if (!seen.has('llama-server.exe')) throw new Error('No se vio llama-server: la comprobación no vale.');
  if (external.size > 0) {
    console.error('FALLO: hay conexiones que salen de esta PC:');
    for (const [key, times] of external) console.error(`  ${key}  (en ${times} muestras)`);
    process.exit(1);
  }
  console.log('OK: ninguna conexión TCP ni extremo UDP fuera de 127.0.0.1 / ::1.');
  process.exit(0);
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exit(1);
});

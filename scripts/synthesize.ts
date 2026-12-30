/** Offline test audio with the Windows voices (System.Speech). Nothing is downloaded. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CACHE_DIR = join(tmpdir(), 'english-tutor-voices');

export interface Voice {
  name: string;
  culture: string;
}

// Passed with -Command, so no execution-policy change is needed; inputs travel in the environment.
const LIST = `Add-Type -AssemblyName System.Speech
(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | Where-Object Enabled |
  ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }`;

const SPEAK = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($job in (Get-Content -Raw -Encoding UTF8 $env:TUTOR_TTS_JOBS | ConvertFrom-Json)) {
  $s.SelectVoice($job.voice)
  $s.SetOutputToWaveFile($job.path + '.part', $f)
  $s.Speak($job.text)
  $s.SetOutputToNull()
  Move-Item -Force ($job.path + '.part') $job.path
}`;

const powershell = (script: string, env: Record<string, string> = {}) =>
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 120_000,
  });

export function installedVoices(): Voice[] {
  return powershell(LIST)
    .split(/\r?\n/)
    .filter((line) => line.includes('|'))
    .map((line) => {
      const [name, culture] = line.trim().split('|') as [string, string];
      return { name, culture };
    });
}

export function wavPath(voice: string, text: string): string {
  return join(CACHE_DIR, `${createHash('sha1').update(`${voice}\n${text}`).digest('hex')}.wav`);
}

/** Creates the WAVs that are not cached yet. */
export function synthesize(jobs: { voice: string; text: string }[]): number {
  mkdirSync(CACHE_DIR, { recursive: true });
  const missing = jobs
    .map((job) => ({ ...job, path: wavPath(job.voice, job.text) }))
    .filter((job) => !existsSync(job.path));
  if (missing.length === 0) return 0;
  const list = join(CACHE_DIR, 'jobs.json');
  writeFileSync(list, JSON.stringify(missing), 'utf8');
  powershell(SPEAK, { TUTOR_TTS_JOBS: list });
  return missing.length;
}

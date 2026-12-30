/** L2-ARCTIC annotation tier -> phone labels. Error intervals look like `CPL,PPL,type`. */
import type { PhoneLabel } from './manifest.js';
import type { Tiers } from './textgrid.js';

const SILENCE = new Set(['', 'SIL', 'SP', 'SPN']);

function clean(raw: string): string {
  // A trailing "*" marks a deviation from the canonical sound; "err" an unintelligible one.
  const value = raw.trim().replace(/\*+$/, '').replace(/\d$/, '').toUpperCase();
  return value === 'ERR' ? 'err' : value;
}

export function labelsFromTiers(tiers: Tiers): PhoneLabel[] {
  const phones = tiers.get('phones');
  if (!phones) throw new Error('TextGrid has no "phones" tier');
  const labels: PhoneLabel[] = [];
  for (const { label } of phones) {
    const parts = label.split(',');
    if (parts.length === 1) {
      const phone = clean(label);
      if (!SILENCE.has(phone)) labels.push({ expected: phone, label: 'correct' });
      continue;
    }
    if (parts.length !== 3) throw new Error(`Unexpected annotation: "${label}"`);
    const [expected, actual] = [clean(parts[0]!), clean(parts[1]!)];
    const type = parts[2]!.trim().toLowerCase();
    if (type === 's') labels.push({ expected, label: 'substitution', actual });
    else if (type === 'd') labels.push({ expected, label: 'deletion' });
    else if (type === 'a') labels.push({ expected: null, label: 'insertion', actual });
    else throw new Error(`Unknown error type in "${label}"`);
  }
  return labels;
}

export function textFromTiers(tiers: Tiers): string {
  return (tiers.get('words') ?? [])
    .map((w) => w.label.trim())
    .filter((w) => !SILENCE.has(w.toUpperCase()))
    .join(' ');
}

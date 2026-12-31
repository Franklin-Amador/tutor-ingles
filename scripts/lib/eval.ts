/** Metrics and threshold fitting over scored phones with human labels. */
import { canAccuse, thresholdsFor, type ScoringConfig } from '../../server/pronunciation/config.js';
import { errorMargin } from '../../server/pronunciation/decision.js';
import { RULES } from '../../server/pronunciation/rules/spanish-l1.js';
import type { PhoneResult } from '../../shared/types.js';
import type { Entry, PhoneLabel } from './manifest.js';

export const TARGET_PRECISION = 0.9;
/** Fewer detections than this cannot support a fitted threshold. */
export const MIN_DETECTIONS = 5;

export function assertDisjointSpeakers(entries: readonly Entry[]): void {
  const calibration = new Set(entries.filter((e) => e.split === 'calibration').map((e) => e.speaker));
  const shared = [...new Set(entries.filter((e) => e.split === 'test' && calibration.has(e.speaker)).map((e) => e.speaker))];
  if (shared.length) throw new Error(`Speakers present in both splits: ${shared.join(', ')}. Refusing to run.`);
}

export interface Sample {
  phone: PhoneResult;
  mispronounced: boolean;
  /** From a too-short utterance, where the app never reports errors. */
  shortContext?: boolean;
  /** Confusion id according to the annotator ("other" when no rule covers it). */
  truth: string | null;
}

interface Truth {
  expected: string;
  errors: PhoneLabel[];
}

/** An inserted sound is attributed to the expected phone that follows it (or the last one). */
function groupLabels(labels: readonly PhoneLabel[]): Truth[] {
  const out: Truth[] = [];
  let pending: PhoneLabel[] = [];
  for (const label of labels) {
    if (label.expected === null) {
      pending.push(label);
      continue;
    }
    out.push({ expected: label.expected, errors: [...pending, ...(label.label === 'correct' ? [] : [label])] });
    pending = [];
  }
  out[out.length - 1]?.errors.push(...pending);
  return out;
}

export function confusionOf(expected: string, error: PhoneLabel): string {
  const rule = RULES.find(
    (r) =>
      r.phones.includes(expected) &&
      (error.label === 'deletion'
        ? r.kind === 'deletion'
        : r.kind === (error.label === 'insertion' ? 'insertion' : 'substitution') && r.annotated.includes(error.actual ?? '')),
  );
  return rule?.id ?? (error.label === 'deletion' ? 'deletion' : 'other');
}

/** Aligns our units with the annotated phones by ARPAbet (edit distance); unmatched are dropped. */
export function matchLabels(
  phones: readonly PhoneResult[],
  labels: readonly PhoneLabel[],
): { samples: Sample[]; unmatched: number } {
  const truths = groupLabels(labels);
  const ours = phones.flatMap((phone, unit) => phone.arpabet.map((a) => ({ unit, base: a.replace(/\d$/, '') })));
  const n = ours.length;
  const m = truths.length;
  const cost = Array.from({ length: n + 1 }, (_, i) =>
    Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const step = (i: number, j: number) => (ours[i - 1]!.base === truths[j - 1]!.expected ? 0 : 1.5);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cost[i]![j] = Math.min(cost[i - 1]![j - 1]! + step(i, j), cost[i - 1]![j]! + 1, cost[i]![j - 1]! + 1);
    }
  }
  const matched = new Map<number, Truth[]>();
  for (let i = n, j = m; i > 0 && j > 0; ) {
    if (cost[i]![j] === cost[i - 1]![j - 1]! + step(i, j)) {
      if (step(i, j) === 0) {
        const unit = ours[i - 1]!.unit;
        matched.set(unit, [truths[j - 1]!, ...(matched.get(unit) ?? [])]);
      }
      i--;
      j--;
    } else if (cost[i]![j] === cost[i - 1]![j]! + 1) i--;
    else j--;
  }
  const samples: Sample[] = [];
  phones.forEach((phone, unit) => {
    const found = matched.get(unit);
    if (!found || found.length !== phone.arpabet.length) return;
    const wrong = found.flatMap((t) => t.errors.map((e) => ({ expected: t.expected, e })));
    samples.push({
      phone,
      mispronounced: wrong.length > 0,
      truth: wrong[0] ? confusionOf(wrong[0].expected, wrong[0].e) : null,
    });
  });
  return { samples, unmatched: phones.length - samples.length };
}

export interface Counts {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface Metrics extends Counts {
  precision: number | null;
  recall: number | null;
  falseAlarmRate: number | null;
}

const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

export const metrics = (c: Counts): Metrics => ({
  ...c,
  precision: ratio(c.tp, c.tp + c.fp),
  recall: ratio(c.tp, c.tp + c.fn),
  falseAlarmRate: ratio(c.fp, c.fp + c.tn),
});

/** The confusion that would be reported as an error under this config, if any. */
export function predict(phone: PhoneResult, config: ScoringConfig): string | null {
  let best: { id: string; margin: number } | null = null;
  for (const c of phone.scores.candidates) {
    if (!canAccuse(config, c.confusionId)) continue;
    const support = Math.max(...phone.scores.candidates.filter((o) => o.confusionId === c.confusionId).map((o) => o.llr));
    const margin = errorMargin(c, thresholdsFor(config, c.confusionId), support);
    if (margin >= 0 && (!best || margin > best.margin)) best = { id: c.confusionId, margin };
  }
  return best?.id ?? null;
}

export function evaluate(
  samples: readonly Sample[],
  predicted: (s: Sample) => string | null,
): { overall: Metrics; perConfusion: Record<string, Metrics> } {
  const total: Counts = { tp: 0, fp: 0, fn: 0, tn: 0 };
  const per: Record<string, Counts> = {};
  const of = (id: string) => (per[id] ??= { tp: 0, fp: 0, fn: 0, tn: 0 });
  const ids = new Set(samples.flatMap((s) => [...s.phone.scores.candidates.map((c) => c.confusionId), s.truth ?? []].flat()));
  for (const sample of samples) {
    const p = predicted(sample);
    total[p ? (sample.mispronounced ? 'tp' : 'fp') : sample.mispronounced ? 'fn' : 'tn']++;
    for (const id of ids) {
      const applies = sample.truth === id || sample.phone.scores.candidates.some((c) => c.confusionId === id);
      if (!applies) continue;
      // Precision counts a detection as right when the phone really was mispronounced.
      if (p === id) of(id)[sample.mispronounced ? 'tp' : 'fp']++;
      else if (sample.truth === id) of(id).fn++;
      else if (!sample.mispronounced) of(id).tn++;
    }
  }
  return {
    overall: metrics(total),
    perConfusion: Object.fromEntries(Object.entries(per).map(([id, c]) => [id, metrics(c)])),
  };
}

/** Lowest threshold over one score that reaches the target precision, or null. */
function lowestThreshold(points: { llr: number; right: boolean }[], target: number): number | null {
  points.sort((a, b) => b.llr - a.llr);
  let right = 0;
  let threshold: number | null = null;
  points.forEach((point, i) => {
    if (point.right) right++;
    const lastOfTie = points[i + 1]?.llr !== point.llr;
    // Never accept a threshold at which the expected sound is the likelier one.
    if (lastOfTie && point.llr > 0 && i + 1 >= MIN_DETECTIONS && right / (i + 1) >= target) threshold = point.llr;
  });
  return threshold;
}

/**
 * Lowest llr thresholds per confusion that reach the target precision on the given samples:
 * `errorLlr` for the full-sentence score and `cropErrorLlr` for the word-only score.
 */
export function fitThresholds(
  samples: readonly Sample[],
  config: ScoringConfig,
  target = TARGET_PRECISION,
): { config: ScoringConfig; fitted: string[]; unfitted: string[] } {
  type Points = { llr: number; right: boolean }[];
  const byId = new Map<string, { errorLlr: Points; cropErrorLlr: Points }>();
  for (const s of samples) {
    for (const c of s.phone.scores.candidates) {
      if (!byId.has(c.confusionId)) byId.set(c.confusionId, { errorLlr: [], cropErrorLlr: [] });
      const points = byId.get(c.confusionId)!;
      if (c.secondSignal) points.errorLlr.push({ llr: c.llr, right: s.mispronounced });
      if (c.crop?.secondSignal && c.llr >= thresholdsFor(config, c.confusionId).cropSupportLlr) {
        points.cropErrorLlr.push({ llr: c.crop.llr, right: s.mispronounced });
      }
    }
  }
  const next: ScoringConfig = structuredClone(config);
  const fitted: string[] = [];
  const unfitted: string[] = [];
  for (const [id, points] of [...byId].sort(([a], [b]) => a.localeCompare(b))) {
    for (const key of ['errorLlr', 'cropErrorLlr'] as const) {
      const label = key === 'errorLlr' ? id : `${id} (palabra)`;
      const threshold = lowestThreshold(points[key], target);
      if (threshold === null) {
        if (key === 'errorLlr' || points[key].length > 0) unfitted.push(label);
        continue;
      }
      if (key === 'errorLlr') next.confusions[id] = { ...next.confusions[id], errorLlr: threshold };
      else next.crop.confusions[id] = { ...next.crop.confusions[id], errorLlr: threshold };
      fitted.push(label);
    }
  }
  return { config: next, fitted, unfitted };
}

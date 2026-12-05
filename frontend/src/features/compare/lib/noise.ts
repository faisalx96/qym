/**
 * Noise model of every change on the compare page. r27 (owner S6, "item by item on both"): Averages and Sweep use ONE
 * method, the paired one: each item's change (B − A) is one observation, the band is the 95% Student-t interval of
 * their mean (t with n−1 degrees of freedom), the p-value the two-sided t test (`pairedChange`). For the same two runs
 * Averages and Sweep therefore show the same band. Sweep's pass metrics (pass@k, pass^k, consistency) take each item's
 * value on each side (the unbiased estimators below) and pair them; Avg@k pairs each item's mean score. Before r27 the
 * Sweep mirrored `qym.core.reducers.noise_report` (a pooled binomial variance); that reducer is unchanged.
 */
import { metricDeltaVerdict, type DeltaVerdict, type MetricDirection } from '@/lib/metrics';
import { tCritical, tTwoSidedP } from './tdist';

export const Z_95 = 1.959964;

/** Abramowitz-Stegun 7.1.26; |error| < 1.5e-7. */
export function normalCdf(z: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const poly =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Unbiased pass@k from n samples with c passes. */
export function passAtK(n: number, c: number, k: number): number | null {
  if (k <= 0 || k > n) return null;
  if (n - c < k) return 1;
  let product = 1;
  for (let i = n - c + 1; i <= n; i += 1) product *= 1 - k / i;
  return 1 - product;
}

/** Unbiased pass^k: C(c,k)/C(n,k). */
export function passHatK(n: number, c: number, k: number): number | null {
  if (k <= 0 || k > n) return null;
  if (c < k) return 0;
  let value = 1;
  for (let i = 0; i < k; i += 1) value *= (c - i) / (n - i);
  return value;
}

export function binomPmf(n: number, p: number): number[] {
  const pmf = new Array<number>(n + 1).fill(0);
  if (p <= 0) {
    pmf[0] = 1;
    return pmf;
  }
  if (p >= 1) {
    pmf[n] = 1;
    return pmf;
  }
  let term = Math.pow(1 - p, n);
  pmf[0] = term;
  for (let c = 1; c <= n; c += 1) {
    term *= ((n - c + 1) / c) * (p / (1 - p));
    pmf[c] = term;
  }
  return pmf;
}

export interface NoiseItem {
  leftPasses: boolean[];
  rightPasses: boolean[];
  leftScores: number[];
  rightScores: number[];
}

export interface NoiseStat {
  delta: number;
  halfWidth: number;
  pValue: number;
  verdict: DeltaVerdict;
  items: number;
  /** r27: the band is at least the scale ("too few items", `bandOverScale`); the verdict is then within noise. */
  few?: boolean;
}

export interface NoiseReport {
  passAtK: NoiseStat | null;
  passHatK: NoiseStat | null;
  avgAtK: NoiseStat | null;
  consistency: NoiseStat | null;
  /** Never banded: its per-item exclusion rule makes the aggregate nonlinear. */
  reliability: null;
}

/** An item's consistency on one side: how far its executions agree on pass or fail (0 = split, 1 = all agree). */
const consistencyOf = (n: number, c: number) => (2 * Math.max(c, n - c)) / n - 1;

export function computeSweepNoise(
  items: NoiseItem[],
  reportK: number | null,
  direction: MetricDirection = 'maximize',
  /** The scale of the "too few items" rule: 1 for the Sweep's rates; null leaves the rule to the caller. */
  scale: number | null = 1,
): NoiseReport {
  const diffs = {
    passAtK: [] as number[],
    passHatK: [] as number[],
    consistency: [] as number[],
    avgAtK: [] as number[],
  };
  for (const item of items) {
    const nL = item.leftPasses.length;
    const nR = item.rightPasses.length;
    if (!nL || !nR) continue;
    const cL = item.leftPasses.filter(Boolean).length;
    const cR = item.rightPasses.filter(Boolean).length;
    const kL = reportK ? Math.min(reportK, nL) : nL;
    const kR = reportK ? Math.min(reportK, nR) : nR;
    diffs.passAtK.push((passAtK(nR, cR, kR) ?? 0) - (passAtK(nL, cL, kL) ?? 0));
    diffs.passHatK.push((passHatK(nR, cR, kR) ?? 0) - (passHatK(nL, cL, kL) ?? 0));
    if (nL > 1 && nR > 1) diffs.consistency.push(consistencyOf(nR, cR) - consistencyOf(nL, cL));
    if (!item.leftScores.length || !item.rightScores.length) continue;
    const meanL = item.leftScores.reduce((s, v) => s + v, 0) / item.leftScores.length;
    const meanR = item.rightScores.reduce((s, v) => s + v, 0) / item.rightScores.length;
    diffs.avgAtK.push(meanR - meanL);
  }
  const stat = (list: number[], verdictDirection: MetricDirection): NoiseStat | null => {
    const c = pairedChange(list, verdictDirection);
    if (c.mean === null || c.halfWidth === null || c.pValue === null || c.verdict === null) return null;
    // the one "too few items" rule (as Averages): a band at least the scale says nothing, so no verdict either
    const few = scale !== null && scale > 0 && 2 * c.halfWidth >= scale;
    return {
      delta: c.mean,
      halfWidth: c.halfWidth,
      pValue: c.pValue,
      verdict: few ? 'within_noise' : c.verdict,
      items: c.items,
      ...(few ? { few } : {}),
    };
  };
  return {
    passAtK: stat(diffs.passAtK, 'maximize'),
    passHatK: stat(diffs.passHatK, 'maximize'),
    avgAtK: stat(diffs.avgAtK, direction),
    consistency: stat(diffs.consistency, 'maximize'),
    reliability: null,
  };
}

/** A paired change: the mean of the item changes, its 95% band and p-value, and the verdict. */
export interface PairedChange {
  /** The paired items (one change each). */
  items: number;
  mean: number | null;
  /** Null with fewer than two items: one change has no spread to measure. */
  halfWidth: number | null;
  pValue: number | null;
  verdict: DeltaVerdict | null;
}

/**
 * The one noise method (r27, owner S6): the item changes (B − A, one per item both sides scored) as a paired sample.
 * The band is t(0.975, n−1) × sd / √n; the p-value the two-sided paired t test; the verdict follows the direction.
 * Averages (`compareWithBaseline`) and Sweep (`computeSweepNoise`) both call it.
 */
export function pairedChange(diffs: readonly number[], direction: MetricDirection): PairedChange {
  const n = diffs.length;
  const mean = n ? diffs.reduce((s, v) => s + v, 0) / n : null;
  let halfWidth: number | null = null;
  let pValue: number | null = null;
  if (n >= 2 && mean !== null) {
    const variance = diffs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1);
    const se = Math.sqrt(variance / n);
    halfWidth = tCritical(n - 1) * se;
    pValue = se > 0 ? tTwoSidedP(mean / se, n - 1) : mean === 0 ? 1 : 0;
  }
  const verdict = mean !== null && halfWidth !== null ? metricDeltaVerdict(mean, halfWidth, direction) : null;
  return { items: n, mean, halfWidth, pValue, verdict };
}

/** The glyph of a change (C161): ▲ or ▼ when it is beyond the noise band, ≈ when it is within it. */
export function changeGlyph(delta: number, beyond: boolean): '▲' | '▼' | '≈' {
  if (!beyond || delta === 0) return '≈';
  return delta > 0 ? '▲' : '▼';
}

/**
 * The one wording of a change against its 95% noise band (r26, Sweep and Averages): "beyond noise", or "within noise
 * (±N)" with the band; a plain note when there are too few items for a band.
 */
export function noiseWord(beyond: boolean, band: string | null): string {
  if (band === null) return 'too few items for a noise band';
  return beyond ? 'beyond noise' : `within noise (${band})`;
}

/**
 * True when a 95% band says nothing: the interval (2 × half-width) is at least the metric's scale (r26: four items gave
 * ±152.3 pts on a 0–100 scale; r27 makes the rule the same for every metric). The scale of a score, percentage or
 * boolean metric is 1 (100 pts). A numeric metric (a count, a latency) has no declared range, so its scale is the
 * spread of the item values the change compares (`span`, max − min); with no spread the rule does not apply.
 */
export function bandOverScale(halfWidth: number, type: string, span: number | null = null): boolean {
  const scale = type === 'numeric' ? span : 1;
  return scale !== null && scale > 0 && 2 * halfWidth >= scale;
}

/** The muted text in place of a band wider than the scale, and its title. */
export const FEW_ITEMS = 'too few items';
export const fewItemsTitle = (items: number) => `${items} items are too few for a noise band.`;

/**
 * The mark of a change in the category cards and table: ▲ or ▼ beyond the 95% noise band, none within it (the muted
 * colour and the title carry "within noise"; a "≈" next to a large number reads as "about").
 */
export function changeMark(delta: number, beyond: boolean): '▲' | '▼' | '' {
  const glyph = changeGlyph(delta, beyond);
  return glyph === '≈' ? '' : glyph;
}

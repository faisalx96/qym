/**
 * The compare Items toolbar's outcome filter (D11 B, round 26): All · Changed · Fail · Errors. Each run's state of an
 * item on the page metric is pass, fail or error (or none: no row, no score, or a metric with no direction):
 *
 * - Changed: at least two runs have a state, and the states are not all the same (pass → fail, fail → error, …).
 * - Fail: at least one run fails the item (an errored run is "error", not "fail", as on the run page).
 * - Errors: the existing `errors` outcome (some run's row has an error).
 *
 * `buildItemContext` adds `changed` and `failed` to the item's outcomes, so `applyFilters` filters them like the other
 * `filter=` values (one filtered list).
 */
import { rowMetricPasses, type RowScore } from '@/lib/metrics';
import type { MetricCtx } from './scoring';

export type RunOutcomeState = 'pass' | 'fail' | 'error';

/** One run's state of an item on the metric; undefined = no state (no row, no score, or no direction). */
export function runOutcomeState(outcome: RowScore | null, ctx: MetricCtx): RunOutcomeState | undefined {
  if (!outcome) return undefined;
  if (outcome.isError) return 'error';
  if (outcome.score === null) return undefined;
  const passes = rowMetricPasses(outcome, ctx.threshold, ctx.direction, ctx.isBoolean);
  if (passes === null) return undefined;
  return passes ? 'pass' : 'fail';
}

/** The toolbar outcomes of an item: `changed` and / or `failed` (see the file comment). */
export function toolbarOutcomes(
  outcomes: ReadonlyArray<RowScore | null>,
  ctx: MetricCtx,
): Array<'changed' | 'failed'> {
  const states = outcomes
    .map((o) => runOutcomeState(o, ctx))
    .filter((s): s is RunOutcomeState => s !== undefined);
  const out: Array<'changed' | 'failed'> = [];
  if (states.length >= 2 && new Set(states).size > 1) out.push('changed');
  if (states.includes('fail')) out.push('failed');
  return out;
}

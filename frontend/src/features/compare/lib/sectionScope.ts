/**
 * D13-A (round 26): every compare section that computes from items follows the Items filter; the Runs section stays
 * whole-run. This module gives each section the item ids it reads.
 *
 * The run page's rule for a section control that sets a filter (LatencyTab: "the histogram shows every item the page
 * keeps except by latency, so its own filter stays a selection on it"): a section reads the items that every OTHER
 * filter keeps. So:
 *  - Averages ignores its own count filter (`filters.baseline`): the pressed count keeps its number and the other
 *    counts stay there to press.
 *  - Overview ignores its own Winner segment (`view.winner`) and pass-count bar (`filters.passRate`).
 *  - Categories, Errors, Root cause, Trace statistics and Step timings read the filtered items, as on the run page.
 */
import { applyFilters, type ApplyInput } from './filters';

export interface SectionScope {
  /** The ids the Per-run averages read: every filter but its own count filter. */
  averages: string[];
  /** The ids the Overview reads: every filter but its Winner segment and its pass-count bar. */
  overview: string[];
}

const idsOf = (input: ApplyInput) => applyFilters(input).items.map((i) => i.itemId);

/**
 * The item ids each section reads. `kept` is the Items list (every filter); a section whose own filter is off reads
 * exactly that list, so no second pass runs.
 */
export function sectionScope(input: ApplyInput, kept: readonly string[]): SectionScope {
  const { view, model } = input;
  // runs that do not align (or an unpaired compare) have no Items filter: every section reads every item
  if (model.alignment.status !== 'aligned' || model.unpaired)
    return { averages: [...model.itemIds], overview: [...model.itemIds] };
  const f = view.filters;
  const averages = f.baseline
    ? idsOf({ ...input, view: { ...view, filters: { ...f, baseline: null } } })
    : [...kept];
  const overviewOwn = (view.winner && view.winner !== 'any') || !!f.passRate;
  const overview = overviewOwn
    ? idsOf({ ...input, view: { ...view, winner: 'any', filters: { ...f, passRate: null } } })
    : [...kept];
  return { averages, overview };
}

/**
 * The ids a section reads, or every aligned item when its filters keep them all: the unfiltered page computes over
 * `model.itemIds` exactly as before (same order, same numbers).
 */
export function scopedOrAll(ids: readonly string[], all: readonly string[]): readonly string[] {
  return ids.length >= all.length ? all : ids;
}

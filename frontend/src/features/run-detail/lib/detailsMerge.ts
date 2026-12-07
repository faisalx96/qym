/**
 * Stress round: a payload made by merging item details (texts, full outputs) into the rows of an earlier payload
 * scores the same as that earlier payload. The report sections (charts, categories, latency) read scores, never the
 * texts, so they keep what they computed for the base payload instead of rebuilding it over every row each time an
 * item opens.
 */
import type { RunPayload } from '../types';

const baseOf = new WeakMap<RunPayload, RunPayload>();

/** Records that `next` is `prev` with item details merged in; returns `next`. */
export function markDetailsMerge(next: RunPayload, prev: RunPayload): RunPayload {
  baseOf.set(next, baseOf.get(prev) ?? prev);
  return next;
}

/** The payload the scores of `payload` come from: itself, unless it is a chain of details merges. */
export function analysisBase(payload: RunPayload): RunPayload {
  return baseOf.get(payload) ?? payload;
}

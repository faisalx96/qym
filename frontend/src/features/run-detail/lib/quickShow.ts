/**
 * The run page's Quick filters "Show" picks (D11 B, round 26): the item states of one run that the Items toolbar's
 * outcome filter (All / Pass / Fail / Errors) does not already offer. Each writes the `show` URL param, like the
 * outcome filter, and a pick is listed only when some item of the run has it. Trace errors are left out: the sidebar's
 * Trace errors group already lists them by message.
 */
import type { Row } from '../types';
import { rowHasEditedMetric } from './rowMeta';
import type { ItemShow } from './filterRules';

export interface QuickShowOption {
  id: Extract<ItemShow, 'edited_metrics' | 'retries'>;
  label: string;
  count: number;
}

const PICKS: Array<{ id: QuickShowOption['id']; label: string; test: (row: Row) => boolean }> = [
  { id: 'edited_metrics', label: 'With edited scores', test: rowHasEditedMetric },
  { id: 'retries', label: 'With retries', test: (row) => (row.retry_count ?? 0) > 0 },
];

/** The picks some row of the run has, with their item counts (the whole run, so a pick stays reachable). */
export function quickShowOptions(rows: readonly Row[]): QuickShowOption[] {
  return PICKS.map((p) => ({ id: p.id, label: p.label, count: rows.filter(p.test).length })).filter(
    (o) => o.count > 0,
  );
}

import { isErrorRow } from '@/lib/metrics';
import { plural } from '@/features/shell/plural';
import { rowTraceErrorCount } from './rowErrors';
import type { Row } from '../types';

/** The nav's Errors badge (C175). */
export interface NavErrorCount {
  /** Items with a task error or a metric error (in any pass): the rows the Errors filter shows. */
  items: number;
  /** Tool and provider errors inside the traces: shown in the Errors section, not added to the badge. */
  traceErrors: number;
  /** The badge tooltip, e.g. "1 item failed · 11 tool errors inside traces". */
  tip: string;
}

/**
 * The Errors badge counts items, the same number as the Overview strip and the Errors filter (owner: metric errors
 * count too). It used to add every trace error, so one failed item read "Errors 12".
 */
export function navErrorCount(rows: Row[]): NavErrorCount {
  return navErrorCountByItem(rows.map((row) => [row]));
}

/**
 * The same badge over items that have one row per compared run (the compare nav, round 25): an item counts once when
 * at least one of its rows has a task or metric error; `scope` ends the item phrase of the tooltip.
 */
export function navErrorCountByItem(
  items: ReadonlyArray<ReadonlyArray<Row | null | undefined>>,
  scope = '',
): NavErrorCount {
  let count = 0;
  let traceErrors = 0;
  for (const rows of items) {
    let failed = false;
    for (const row of rows) {
      if (!row) continue;
      if (isErrorRow(row)) failed = true;
      traceErrors += rowTraceErrorCount(row);
    }
    if (failed) count += 1;
  }
  const parts = [`${plural(count, 'item')} with a task or metric error${scope}`];
  if (traceErrors) parts.push(`${plural(traceErrors, 'tool or provider error')} inside traces`);
  return { items: count, traceErrors, tip: parts.join(' · ') };
}

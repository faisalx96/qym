/** Loading frame (C-state-1): the loaded page's sections at their loaded heights, so nothing moves when the data arrives. */
import { useContext } from 'react';
import { QueryClientContext, type QueryClient } from '@tanstack/react-query';
import type { RunRow } from '@/api/dashboardTypes';
import { PageHeadSkeleton } from '@/features/run-detail/components/StageSkeletons';
import { hintedRows, readLastCount } from '@/lib/lastCount';
import { ReportSection, Skeleton } from '@/ui';
import { columnNoun } from '../lib/labels';
import { passRefBase } from '../lib/refs';
import { readItemsPageSize } from './items/pageSize';
import { sectionDomId } from './sectionIds';
import { runGridLayout } from './RunCards';
import runStyles from './RunCards.module.css';
import styles from './CompareSkeleton.module.css';

/** Last-count hint name (lib/lastCount.ts) of the aligned items of one comparison (`compareScope`). */
export const COMPARE_ITEMS = 'compare-items';

/** The hint scope of a comparison: its runs, in any order. */
export function compareScope(refs: string[]): string {
  return [...new Set(refs.map(passRefBase))].sort().join(',');
}

/** The largest item count the cached runs lists know for these runs (a run's items are the aligned items' bound). */
function cachedItemCount(qc: QueryClient, refs: string[]): number | null {
  const bases = new Set(refs.map(passRefBase));
  let most: number | null = null;
  for (const [, data] of qc.getQueriesData<{ rows?: unknown }>({
    predicate: (q) => q.queryKey.includes('runs'),
  })) {
    if (!Array.isArray(data?.rows)) continue;
    for (const r of data.rows as RunRow[])
      if (bases.has(r.run_id) && typeof r.total_items === 'number') most = Math.max(most ?? 0, r.total_items);
  }
  return most;
}

/**
 * The item rows of the loading frame: one page of the comparison's items (as many as it last had, or as the cached runs
 * lists say its runs hold), a full page when nothing is known.
 */
function useItemRows(refs: string[] | undefined): number {
  // the context, not useQueryClient: a skeleton can draw where no client is set (a bare test render)
  const qc = useContext(QueryClientContext);
  const pageSize = readItemsPageSize();
  if (!refs?.length) return pageSize;
  const known = readLastCount(COMPARE_ITEMS, compareScope(refs)) ?? (qc ? cachedItemCount(qc, refs) : null);
  return Math.max(1, hintedRows(known, pageSize, pageSize));
}

/**
 * `passes`: the link names one run only, so the columns are its passes and the text says "pass" (r7). `refs`: the
 * compared runs, for the item count.
 */
export function CompareSkeleton({
  runs,
  passes = false,
  refs,
}: {
  runs: number;
  passes?: boolean;
  refs?: string[];
}) {
  const one = columnNoun(passes);
  const cards = passes ? 1 : Math.max(2, runs);
  const itemRows = useItemRows(refs);
  return (
    <div
      className={styles.frame}
      data-testid="compare-skeleton"
      role="status"
      aria-busy="true"
      aria-label="Loading comparison"
    >
      {/* Round 25: the run page's own loading head (the hero card at 110px, the 44px section nav) */}
      <PageHeadSkeleton />
      <div data-part="report">
        <ReportSection
          id={sectionDomId('runs')}
          part="section-runs"
          title={passes ? 'Run' : 'Runs'}
          description={
            passes
              ? 'One repeat run. This page compares its passes.'
              : 'Configuration and status of the compared runs. Remove a run with the cross; at least two stay.'
          }
        >
          {/* round 25: the loaded grid's rows (runGridLayout), and one card for a pass compare (its passes are a
              list inside the one run card) */}
          <div className={runStyles.wrap}>
            <div className={runStyles.cards} data-part="run-grid" style={runGridLayout(cards).grid}>
              {Array.from({ length: cards }, (_, i) => (
                <Skeleton
                  key={i}
                  kind="chart"
                  height={passes ? 'var(--r8-pass-h, 149.4px)' : 'var(--r8-run-h, 242.3px)'}
                  label="Loading run"
                />
              ))}
            </div>
          </div>
        </ReportSection>
        <ReportSection
          id={sectionDomId('averages')}
          part="section-averages"
          title="Scores"
          // r26: the loaded flat table's text (AveragesMatrix `averagesDescription`), so nothing changes on load
          description={`Each ${one} against the baseline: ▲ or ▼ beyond the 95% noise band, ≈ grey within it; ± is the band. Press a count to filter the items.`}
        >
          {/* round 25: the loaded matrix is a 36px row per column under its head (35.6px), at every width over 640 */}
          <Skeleton
            kind="chart"
            height={`var(--r8-avg-h, calc(36px * ${Math.max(2, runs)} + 35.6px))`}
            label="Loading scores"
          />
        </ReportSection>
        <ReportSection
          id={sectionDomId('overview')}
          part="section-overview"
          title="Consistency"
          description={`Pass rates, winners and how many ${columnNoun(passes, true)} got each item right.`}
        >
          {/* r23: the stat strip is the shared StatTiles (75.8 px high, 0.2 px under the old strip). Round 25: the
              winner legend is a list (a 32px row per run and Ties): 360.8 px at four runs (the section 443.3) */}
          <Skeleton kind="chart" height="var(--r8-ov-h, 360.8px)" label="Loading consistency" />
        </ReportSection>
        <ReportSection
          id={sectionDomId('items')}
          part="section-items"
          title="Items"
          description="Every aligned item, side by side: inputs, outputs, scores and review metadata. Filters apply to the table and to every section above."
        >
          <Skeleton
            kind="rows"
            rows={itemRows}
            rowHeight={54}
            label="Loading items"
            className={styles.rows}
          />
        </ReportSection>
      </div>
    </div>
  );
}

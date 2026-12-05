/** Loading frame (C-state-1): the loaded page's sections at their loaded heights, so nothing moves when the data arrives. */
import { PageHeadSkeleton } from '@/features/run-detail/components/StageSkeletons';
import { ReportSection, Skeleton } from '@/ui';
import { columnNoun } from '../lib/labels';
import { sectionDomId } from './sectionIds';
import { runGridLayout } from './RunCards';
import runStyles from './RunCards.module.css';
import styles from './CompareSkeleton.module.css';

/** `passes`: the link names one run only, so the columns are its passes and the text says "pass" (r7). */
export function CompareSkeleton({ runs, passes = false }: { runs: number; passes?: boolean }) {
  const one = columnNoun(passes);
  const cards = passes ? 1 : Math.max(2, runs);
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
          <Skeleton kind="rows" rows={20} rowHeight={54} label="Loading items" className={styles.rows} />
        </ReportSection>
      </div>
    </div>
  );
}

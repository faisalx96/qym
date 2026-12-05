/**
 * "Inside the traces": the time budget, the kind cards and the step timings of the run's traces (legacy
 * renderInside). A run that captured no step leaves the subsection out. Under the page filter it reads only the
 * kept items' traces, and it stays (with an empty state) when none of them has a step.
 */
import { useMemo, useRef, useState } from 'react';
import type { useStepLatencyQuery } from '@/api/runs';
import { EmptyState, ErrorState, Skeleton, Subsection } from '@/ui';
import { normalizeLatency, stepsOfFamily, type Family } from '../../lib/latencyModel';
import { KindCards } from './KindCards';
import { openInSteps, STEPS_VIEW, StepTimings, type StepsView } from './StepTimings';
import { TimeBudget } from './TimeBudget';
import styles from './Traces.module.css';

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

const count = (n: number, word: string) => `${fmtInt(n)} ${word}${n === 1 ? '' : 's'}`;

export function InsideTraces({
  query,
  itemIds = null,
}: {
  query: ReturnType<typeof useStepLatencyQuery>;
  /** The page filter's kept items (null: no filter); the step timings CSVs follow it. */
  itemIds?: readonly string[] | null;
}) {
  const D = useMemo(() => (query.data ? normalizeLatency(query.data) : null), [query.data]);
  const [view, setView] = useState<StepsView>(STEPS_VIEW);
  const [flash, setFlash] = useState<{ ids: ReadonlySet<string>; n: number } | null>(null);
  const stepsRef = useRef<HTMLElement>(null);
  const hasData = !!D && D.steps.length > 0 && D.traces > 0;
  // A filtered read names its kept items; it keeps the subsection when no kept item has a trace.
  const kept = query.data?.item_count;
  const filtered = kept != null;
  if (!hasData && !filtered && !query.isPending && !query.isError) return null;
  // A kind card's "Open in Step timings": the By step view, its groups open, its rows flashed once.
  const openSteps = (family: Family) => {
    if (!D) return;
    const { open, ids } = stepsOfFamily(D, family);
    setView((v) => openInSteps(v, open));
    setFlash((f) => ({ ids: new Set(ids), n: (f?.n ?? 0) + 1 }));
    // The flash plays once: rows that mount later (a search, a re-sort) do not replay it.
    window.setTimeout(() => setFlash(null), 1600);
    stepsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  return (
    <Subsection
      id="lt-inside"
      title="Inside the traces"
      description={
        hasData
          ? `Where an average trace’s time goes, across ${count(D.traces, 'trace')}${
              filtered ? ` of the ${count(kept, 'filtered item')}` : ''
            }.`
          : undefined
      }
      className={styles.sub}
    >
      {query.isPending ? (
        <Skeleton kind="rows" rows={3} rowHeight={160} label="Loading trace timings" />
      ) : null}
      {query.isError && !hasData ? (
        <ErrorState
          compact
          error={query.error}
          title="Trace timings did not load"
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {filtered && !hasData && !query.isError ? (
        <EmptyState
          compact
          title="No traces match these filters"
          body={kept ? `None of the ${count(kept, 'filtered item')} recorded a step.` : undefined}
        />
      ) : null}
      {hasData ? (
        // While a new filter loads, the last numbers stay on screen (no skeleton flash).
        <>
          <TimeBudget D={D} />
          <KindCards D={D} onOpenSteps={openSteps} />
          <StepTimings ref={stepsRef} D={D} view={view} setView={setView} flash={flash} itemIds={itemIds} />
        </>
      ) : null}
    </Subsection>
  );
}

/** The analysis sections of the run report, stacked at full width (legacy order), plus the nav entries that point at them. */
import { lazy, memo, Suspense, useMemo } from 'react';
import {
  loadCategoriesTab,
  loadDeepTab,
  loadErrorsTab,
  loadLatencyTab,
  loadOverviewTab,
  loadRepeatTab,
  loadRcaPanel,
  loadRootCauseTab,
} from '../chunks';
import { AnalysisSpark } from '@/features/runs-list/AnalyzeAction';
import { metricDirectionLabel } from '@/lib/metrics';
import { Icon, LinkButton, ReportSection, SectionBoundary, Stack, StatStrip, Text } from '@/ui';
import { plannedItems } from '../lib/heroModel';
import { runCounts } from '../lib/overviewModel';
import { withFilterNote } from '../lib/filterNote';
import { navErrorCount } from '../lib/panelCounts';
import { getRowRootCauseAnalyses } from '../lib/rowMeta';
import { analyzerHref } from '../lib/runActions';
import { useRunPage } from '../RunContext';
import { BlockSkeleton, ErrorsSkeleton, OverviewSkeleton, RepeatSkeleton } from './StageSkeletons';
import { DatasetsSection } from './panels/DatasetsSection';

// Every analysis panel is its own chunk, fetched when its section mounts (the Overview's starts with the page, below).
const panel = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const OverviewTab = panel(loadOverviewTab, 'OverviewTab');
const RepeatTab = panel(loadRepeatTab, 'RepeatTab');
const LatencyTab = panel(loadLatencyTab, 'LatencyTab');
const DeepTab = panel(loadDeepTab, 'DeepTab');
const CategoriesTab = panel(loadCategoriesTab, 'CategoriesTab');
const ErrorsTab = panel(loadErrorsTab, 'ErrorsTab');
const RootCauseTab = panel(loadRootCauseTab, 'RootCauseTab');
const RcaPanel = panel(loadRcaPanel, 'RcaPanel');

/** A panel's body: its skeleton while the rows (or the panel's chunk) are on the way; a render error stays inside it. */
function Staged({
  pending,
  skeleton,
  name,
  children,
}: {
  pending: boolean;
  skeleton: React.ReactNode;
  /** The section's title, for its error message. */
  name: string;
  children: React.ReactNode;
}) {
  return pending ? (
    skeleton
  ) : (
    <SectionBoundary name={name}>
      <Suspense fallback={skeleton}>{children}</Suspense>
    </SectionBoundary>
  );
}

export type SectionKey =
  | 'reviews'
  | 'overview'
  | 'datasets'
  | 'repeat'
  | 'latency'
  | 'deep'
  | 'categories'
  | 'errors'
  | 'root-cause'
  | 'items';

/** Every section a link (`#overview`, `?panel=`, nav) can name, in page order. */
export const SECTION_KEYS: SectionKey[] = [
  'reviews',
  'overview',
  'datasets',
  'repeat',
  'latency',
  'deep',
  'categories',
  'errors',
  'root-cause',
  'items',
];

/** Old `?panel=` values: the tab ids of the retired side panel. */
export const isSectionKey = (v: string | null | undefined): v is SectionKey =>
  !!v && (SECTION_KEYS as string[]).includes(v);

/** DOM id of a section (Items keeps `run-items`, which the table and the pager already scroll to). */
export function sectionDomId(key: SectionKey): string {
  return key === 'items' ? 'run-items' : `run-section-${key}`;
}

export interface SectionEntry {
  id: SectionKey;
  label: string;
  count?: number;
  danger?: boolean;
  /** Tooltip of the nav link (the Errors badge says what it counts). */
  tip?: string;
}

/**
 * Items with at least one root-cause analysis: over every item, or (`filtered`, the nav's Root cause count, D13-A)
 * over the items the filters keep, the ones the Root cause section reads.
 */
export function useRootCauseCount(filtered = false): number {
  const { model, items } = useRunPage();
  const repeatAggregate = model.isRepeat && !model.viewPass;
  return useMemo(
    () =>
      (filtered ? items.map((i) => i.row) : model.rows).filter(
        (row) => getRowRootCauseAnalyses(row, 'all', repeatAggregate).length > 0,
      ).length,
    [filtered, items, model.rows, repeatAggregate],
  );
}

/** The run has analyses (or an aggregation record): the Root cause section shows its categories. */
export function useHasRootCause(): boolean {
  const { payload } = useRunPage();
  const count = useRootCauseCount();
  return count > 0 || !!payload.run.metadata?.analysis_aggregation;
}

/** RF3 (C113): with no analyses the Root cause section is one line and the purple 'Analyze failures'. */
function RootCauseEmpty() {
  const { model, api, basePath, readOnly } = useRunPage();
  // The RCA runner block (null when the project does not use it) sits above the line, so a run with no
  // analysis yet can start an investigation.
  return (
    <Stack direction="column" gap="md">
      <Suspense fallback={null}>
        <RcaPanel />
      </Suspense>
      <Stack direction="row" gap="md" align="center" data-testid="root-cause-empty">
        <Text variant="md" tone="muted" weight={400} as="span">
          No analysis yet.
        </Text>
        {readOnly ? null : (
          <LinkButton
            size="sm"
            variant="meta"
            to={analyzerHref(basePath, model.viewPass, api.selectedMetric)}
            icon={<AnalysisSpark filled={false} />}
          >
            Analyze failures
          </LinkButton>
        )}
      </Stack>
    </Stack>
  );
}

/** The sections this run shows, in page order, with the counts the nav displays. */
export function useSectionEntries(): SectionEntry[] {
  const { model, items, payload, rowsPending } = useRunPage();
  // Until the rows arrive the nav shows the sections the summary knows about, without counts. D13-A (r26): Errors and
  // Root cause count the items the filters keep, as Items does, so each count is the number its section shows.
  const errors = useMemo(
    () => (rowsPending ? null : navErrorCount(items.map((i) => i.row))),
    [rowsPending, items],
  );
  const rootCauseCount = useRootCauseCount(true);
  const total = payload.snapshot.rows_total ?? payload.snapshot.rows.length;
  return [
    // C027: the review log opens from the hero's History button, so the nav has no Reviews link
    // D10b-A (r26): one name on both pages; the ids (`#run-section-overview`, `#run-section-repeat`) stay
    { id: 'overview', label: 'Scores' },
    ...((payload.run.dataset_count ?? 1) > 1
      ? [{ id: 'datasets' as const, label: 'Datasets', count: payload.run.dataset_count }]
      : []),
    ...(model.isRepeat && !model.viewPass ? [{ id: 'repeat' as const, label: 'Consistency' }] : []),
    // RF1 (C132): the short label; the section keeps its title
    { id: 'latency', label: 'Latency' },
    { id: 'deep', label: 'Deep analysis' },
    { id: 'categories', label: 'Categories' },
    // C175: items with a task or metric error, the number the Overview strip and the Errors filter show
    {
      id: 'errors',
      label: 'Errors',
      ...(errors ? { count: errors.items, danger: errors.items > 0, tip: errors.tip } : {}),
    },
    // RF3 (C113): Root cause is always in the nav, before Items, so the first analysis shifts no link
    { id: 'root-cause', label: 'Root cause', ...(rowsPending ? {} : { count: rootCauseCount }) },
    {
      id: 'items',
      label: 'Items',
      count: rowsPending
        ? total
        : items.length === payload.snapshot.rows.length
          ? payload.snapshot.rows.length
          : items.length,
    },
  ];
}

/**
 * `filterNote` ("Only the 4 filtered items.", lib/filterNote) ends the description of each section that follows the
 * filters (D13-A, the compare view's recipe); Repeat reads the whole run and has none.
 * Memo (stress round): a parent render (a new ?item=) with an unchanged run page skips every section.
 */
export const ReportSections = memo(function ReportSections({ filterNote }: { filterNote?: string }) {
  const note = (description: string) => withFilterNote(description, filterNote);
  const { model, items, api, rowsPending, payload } = useRunPage();
  const hasRootCause = useHasRootCause();
  const repeatMetric = api.selectedMetric;
  const repeatDescription = `Every item was evaluated ${model.samples}×. ${metricDirectionLabel(
    repeatMetric ? (model.metricDirections[repeatMetric] ?? null) : null,
  )}.`;
  const counts = useMemo(
    () =>
      runCounts(
        items.map((i) => i.row),
        model.isRepeat && !model.viewPass,
        model.samples,
      ),
    [items, model.isRepeat, model.viewPass, model.samples],
  );
  // RF2 (C097): a stopped run shows what it planned, muted
  const status = String(payload.run.status ?? '').toUpperCase();
  const planned = status === 'STOPPED' && !model.viewPass ? plannedItems(payload.run) : null;
  // coverage counts every received item, not the filtered ones
  const received = rowsPending ? (payload.snapshot.rows_total ?? null) : model.rows.length;
  return (
    <>
      <ReportSection
        id={sectionDomId('overview')}
        title="Scores"
        description={note('Score distributions per metric. Click a bar to filter the items.')}
        aside={
          <StatStrip
            variant="compact-header"
            aria-label="Run counts"
            items={[
              {
                key: 'items',
                // r26 COUNT: all passes of a repeat run count executions, as the compare run card does (C062)
                label: counts.executions ? 'Executions' : 'Items',
                icon: <Icon name="list" size={12} />,
                value:
                  counts.executions && rowsPending ? (
                    '—'
                  ) : !counts.executions && planned && received != null && received < planned ? (
                    <>
                      {received}
                      <Text as="span" tone="muted" weight={400}>
                        {' '}
                        of {planned}
                      </Text>
                    </>
                  ) : rowsPending ? (
                    (payload.snapshot.rows_total ?? '—')
                  ) : (
                    counts.total
                  ),
              },
              {
                key: 'completed',
                // r26 (S1): one word for the finished items on both pages, a failed run too. r26 COUNT: one meaning
                // too (lib/run-counts): finished without a task error, so Completed + Errors (+ Not received) = Items
                label: 'Completed',
                icon: <Icon name="check" size={12} />,
                tone: 'success',
                value: rowsPending ? '—' : counts.completed,
              },
              {
                key: 'errors',
                label: 'Errors',
                icon: <Icon name="close" size={12} />,
                value: rowsPending ? '—' : counts.errors,
                tone: !rowsPending && counts.errors ? 'danger' : undefined,
              },
              ...(counts.notReceived
                ? [{ key: 'nr', label: 'Not received', value: counts.notReceived, tone: 'warning' as const }]
                : []),
            ]}
          />
        }
      >
        <Staged pending={rowsPending} skeleton={<OverviewSkeleton />} name="Scores">
          <OverviewTab />
        </Staged>
      </ReportSection>
      {(payload.run.dataset_count ?? 1) > 1 ? <DatasetsSection /> : null}
      <ReportSection
        id={sectionDomId('repeat')}
        title="Consistency"
        description={repeatDescription}
        hidden={!(model.isRepeat && !model.viewPass)}
        lazy
        minHeight={320}
      >
        <Staged pending={rowsPending} skeleton={<RepeatSkeleton />} name="Consistency">
          <RepeatTab />
        </Staged>
      </ReportSection>
      <ReportSection
        id={sectionDomId('latency')}
        title="Latency and traces"
        description={note('Response time, quality against latency, and where trace time goes.')}
        lazy
        minHeight={360}
      >
        <Staged
          pending={rowsPending}
          skeleton={<BlockSkeleton height={360} label="Loading latency" />}
          name="Latency and traces"
        >
          <LatencyTab />
        </Staged>
      </ReportSection>
      <ReportSection
        id={sectionDomId('deep')}
        title="Deep analysis"
        description={note('How the metrics relate across items.')}
        lazy
        minHeight={280}
      >
        <Staged
          pending={rowsPending}
          skeleton={<BlockSkeleton height={280} label="Loading deep analysis" />}
          name="Deep analysis"
        >
          <DeepTab />
        </Staged>
      </ReportSection>
      <ReportSection
        id={sectionDomId('categories')}
        title="Categories"
        description={note('Performance by item metadata. Click a value to filter the items.')}
      >
        <Staged
          pending={rowsPending}
          skeleton={<BlockSkeleton height={274} label="Loading categories" />}
          name="Categories"
        >
          <CategoriesTab />
        </Staged>
      </ReportSection>
      <ReportSection
        id={sectionDomId('errors')}
        title="Errors"
        description={note(
          'Task, metric, trace and analysis errors grouped by message. Click a card to filter the items.',
        )}
      >
        <Staged pending={rowsPending} skeleton={<ErrorsSkeleton />} name="Errors">
          <ErrorsTab />
        </Staged>
      </ReportSection>
      <ReportSection
        id={sectionDomId('root-cause')}
        title="Root cause analysis"
        description={
          hasRootCause ? note('Why items failed. Click a category to filter the items.') : 'Why items failed.'
        }
        lazy={hasRootCause}
        minHeight={hasRootCause ? 200 : undefined}
      >
        <Staged
          pending={rowsPending}
          skeleton={<BlockSkeleton height={200} label="Loading root cause" />}
          name="Root cause analysis"
        >
          {hasRootCause ? <RootCauseTab /> : <RootCauseEmpty />}
        </Staged>
      </ReportSection>
    </>
  );
});

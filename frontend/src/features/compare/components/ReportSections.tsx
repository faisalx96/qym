/**
 * The compare report: stacked full-width sections and section anchors (the nav is CompareBar). Round 19 (owner: "align
 * the compare with run details' page structure"): the run page's order and names. The compare-only Runs and Per-run
 * averages follow the hero; then Overview, the trace sections where the run page has Latency and traces (Trace
 * statistics, Step timings), Categories, Errors, Root cause analysis, Items.
 */
import { useEffect, useMemo, useState } from 'react';
import { useCompareStepLatency } from '@/api/compare';
import { useLocation, useSearchParams } from 'react-router-dom';
import { filteredItemsNote, withFilterNote } from '@/features/run-detail/lib/filterNote';
import { metricDirectionLabel, passThresholdLabel } from '@/lib/metrics';
import { ReportSection } from '@/ui';
import { useCompare } from '../CompareContext';
import { hasAnyRootCause } from '../lib/breakdown';
import { columnNoun, comparesPasses } from '../lib/labels';
import { compareNavErrorCount, compareRootCauseCount } from '../lib/navCounts';
import { averagesDescription, useAveragesSides } from './panel/AveragesMatrix';
import { CategoriesSection } from './panel/CategoriesTab';
import { ErrorsTab } from './panel/ErrorsTab';
import { MetricsTab } from './panel/MetricsTab';
import { OverviewTab } from './panel/OverviewTab';
import { RootCauseTab } from './panel/RootCauseTab';
import { StepsTab, stepsDescription } from './panel/StepsTab';
import { TraceSection } from './panel/TraceStats';
import { ItemsHeadAside, ItemsSection } from './items/ItemsSection';
import { Deferred, useAfterFirstPaint } from './Deferred';
import { RunCards, RunsDiff } from './RunCards';
import { PassToggle } from './SelectionBar';

import { scrollToSection, sectionDomId, type SectionKey } from './sectionIds';

export { scrollToSection, sectionDomId, type SectionKey };

/** Old `?panel=` values and `#hash` anchors → the section they now open. */
const ALIASES: Record<string, SectionKey> = {
  runs: 'runs',
  metrics: 'averages',
  averages: 'averages',
  overview: 'overview',
  trace: 'trace',
  traces: 'trace',
  latency: 'trace',
  categories: 'categories',
  steps: 'steps',
  errors: 'errors',
  'root-cause': 'root-cause',
  items: 'items',
};

/** The DOM id of the Trace statistics section, which the Per-run averages panel renders (round 19). */
const TRACE_ID = sectionDomId('trace');

/**
 * Whether an element with this id is on the page. The Trace statistics section mounts with the panels (and only when
 * the runs have trace stats), so its nav link shows only while the section is there.
 */
export function useElementPresent(id: string): boolean {
  const [present, setPresent] = useState(() => !!document.getElementById(id));
  useEffect(() => {
    const check = () => setPresent(!!document.getElementById(id));
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [id]);
  return present;
}

export interface CompareSectionEntry {
  key: SectionKey;
  label: string;
  count?: number;
  /** The count is red (Errors above 0, as on the run page). */
  danger?: boolean;
  /** Tooltip of the nav link (what the Errors count counts). */
  tip?: string;
}

/**
 * The sections this comparison offers, in page order, with the run page's nav counts (round 25): Errors and Root
 * cause count the items over every compared run. D13-A (r26): Errors, Root cause and Items all follow the Items
 * filter, as on the run page, so each count is the number its section shows. The Root cause link itself stays while
 * any item has an analysis.
 */
export function useSectionList(): CompareSectionEntry[] {
  const { model, items, columns, itemIds } = useCompare();
  const traced = model.runs.some((r) => r.run.trace_stats?.has_spans);
  // C216: the Step latency section and its link show only when the step-latency answer has a group (shared query)
  // sorted: the columns come in display order (baseline first), and a new baseline must not ask again
  const refs = useMemo(() => columns.map((c) => c.key).sort(), [columns]);
  const steps = useCompareStepLatency(refs, traced);
  const hasSteps = Object.values(steps.data?.groups_by_ref ?? {}).some((groups) => groups.length > 0);
  const rootCause = useMemo(() => hasAnyRootCause(model, new Set(model.itemIds)), [model]);
  const trace = useElementPresent(TRACE_ID);
  const onlyPasses = comparesPasses(model.runs);
  // runs that do not align (or an unpaired compare) have no Items filter: the counts are over every item
  const navIds = model.alignment.status === 'aligned' && !model.unpaired ? itemIds : model.itemIds;
  const errors = useMemo(() => compareNavErrorCount(model, onlyPasses, navIds), [model, onlyPasses, navIds]);
  const rootCauseCount = useMemo(() => compareRootCauseCount(model, navIds), [model, navIds]);
  return [
    // r7: the passes of one repeat run sit on one run card, so the section is "Run"
    { key: 'runs', label: comparesPasses(model.runs) ? 'Run' : 'Runs' },
    // D10b-A (r26): one name on both pages (run page: Scores, Consistency); the keys and `#compare-<key>` stay
    { key: 'averages', label: 'Scores' },
    { key: 'overview', label: 'Consistency' },
    // round 19: where the run page has Latency and traces; the link shows while the section is on the page
    ...(trace ? [{ key: 'trace' as const, label: 'Traces' }] : []),
    ...(traced && hasSteps ? [{ key: 'steps' as const, label: 'Steps' }] : []),
    { key: 'categories', label: 'Categories' },
    { key: 'errors', label: 'Errors', count: errors.items, danger: errors.items > 0, tip: errors.tip },
    ...(rootCause ? [{ key: 'root-cause' as const, label: 'Root cause', count: rootCauseCount }] : []),
    { key: 'items', label: 'Items', count: items.length },
  ];
}

/** `?panel=errors` and `#errors` (old links) scroll to the section once the report has laid out. */
export function useSectionAnchor(): void {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const wanted = ALIASES[(params.get('panel') ?? hash.replace(/^#(compare-)?/, '')).toLowerCase()];
  useEffect(() => {
    if (!wanted) return undefined;
    scrollToSection(wanted);
    return undefined;
  }, [wanted]);
}

export function CompareReport() {
  const { metric, ctx, model, items, sectionIds } = useCompare();
  // D13-A (r26): a section that reads only the filtered items ends its description with the run page's note
  const filterable = model.alignment.status === 'aligned' && !model.unpaired;
  const itemsNote = filterable ? filteredItemsNote(items.length, model.itemIds.length) : '';
  const sections = useSectionList();
  const has = (k: SectionKey) => sections.some((s) => s.key === k);
  useSectionAnchor();
  // C076: header, run cards and averages first; the rest after the first paint or when the reader nears them
  const ready = useAfterFirstPaint(model.runs.map((r) => r.ref).join('\u0001'));
  const passes = ctx.direction && !ctx.isBoolean && model.types[metric] !== 'numeric';
  // r7: when every column is a pass of one repeat run, the text says "pass", not "run"
  const onlyPasses = comparesPasses(model.runs);
  const one = columnNoun(onlyPasses);
  const many = columnNoun(onlyPasses, true);
  const overviewDescription = `Pass rates, winners and how many ${many} got each item right for ${metric}. ${metricDirectionLabel(ctx.direction)}${passes ? `; ${onlyPasses ? 'an item' : 'a run'} passes when its score is ${passThresholdLabel(ctx.threshold, ctx.direction)}` : ''}.`;
  const passCount = model.runs[0]?.run.pass_count;
  // round 25: Step timings has a description like every section; the card sends the text of its current view
  const [stepsNote, setStepsNote] = useState<string | null>(null);
  // r26 (D2-A, D6-A): the averages text says what a change compares with and how its noise mark reads
  const averagesSides = useAveragesSides();
  return (
    <div data-part="report">
      <ReportSection
        id={sectionDomId('runs')}
        part="section-runs"
        title={onlyPasses ? 'Run' : 'Runs'}
        description={
          onlyPasses
            ? `One repeat run. This page compares ${
                passCount && passCount !== model.runs.length
                  ? `${model.runs.length} of its ${passCount} passes`
                  : `all ${model.runs.length} of its passes`
              }.`
            : 'Configuration and status of the compared runs. Remove a run with the cross; at least two stay.'
        }
        aside={<RunsDiff />}
      >
        <RunCards />
      </ReportSection>
      <ReportSection
        id={sectionDomId('averages')}
        part="section-averages"
        title="Scores"
        description={withFilterNote(
          model.unpaired
            ? `Each ${one} against the baseline. Press a count to filter the items.`
            : averagesDescription(one, averagesSides !== null),
          filteredItemsNote(sectionIds?.averages.length, model.itemIds.length),
        )}
        aside={<PassToggle />}
      >
        <MetricsTab />
      </ReportSection>
      <ReportSection
        id={sectionDomId('overview')}
        part="section-overview"
        title="Consistency"
        description={withFilterNote(
          overviewDescription,
          filteredItemsNote(sectionIds?.overview.length, model.itemIds.length),
        )}
      >
        <Deferred ready={ready}>
          <OverviewTab />
        </Deferred>
      </ReportSection>
      {/* Round 19: Trace statistics (id compare-trace), between Overview and Step timings, where the run page has
          Latency and traces; it renders nothing when no compared run captured traces. */}
      <TraceSection />
      <ReportSection
        id={sectionDomId('steps')}
        part="section-steps"
        title="Step timings"
        description={stepsNote ?? stepsDescription(true, false, one)}
        hidden={!has('steps')}
      >
        <Deferred ready={ready}>
          <StepsTab onDescription={setStepsNote} />
        </Deferred>
      </ReportSection>
      <Deferred ready={ready}>
        <CategoriesSection />
      </Deferred>
      <ReportSection
        id={sectionDomId('errors')}
        part="section-errors"
        title="Errors"
        description={withFilterNote(
          'Task, metric, trace and analysis errors grouped by message. Click a card to filter the items.',
          itemsNote,
        )}
      >
        <Deferred ready={ready}>
          <ErrorsTab />
        </Deferred>
      </ReportSection>
      <ReportSection
        id={sectionDomId('root-cause')}
        part="section-root-cause"
        title="Root cause analysis"
        description={withFilterNote('Why items failed. Click a category to filter the items.', itemsNote)}
        hidden={!has('root-cause')}
      >
        <Deferred ready={ready}>
          <RootCauseTab />
        </Deferred>
      </ReportSection>
      <ReportSection
        id={sectionDomId('items')}
        part="section-items"
        title="Items"
        description="Every aligned item, side by side: inputs, outputs, scores and review metadata. Filters apply to the table and to every section above."
        aside={<ItemsHeadAside />}
      >
        <Deferred ready={ready} minHeight={480}>
          <ItemsSection />
        </Deferred>
      </ReportSection>
    </div>
  );
}

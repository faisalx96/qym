/**
 * Step timings of the compared runs or passes (round 18, owner note: "like step timings in run details but tailored
 * for the compare view"). It is the run page's Step timings card: the same toolbar (search, By step / By kind,
 * Linear / Log, Export), the same tree of rows with kind glyphs that fold, the same interval plots on one shared time
 * axis, the same legend. Each row holds one line per compared column, marked with the column's run tag, with the
 * change of its median against the baseline. A step that only some columns ran keeps its row ("only in C"). Each
 * column reads the run page's own answer for its run (and pass), under the compare filters.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { stepLatencyFilterBody, stepLatencyUrl } from '@/api/runs';
import { Glyph } from '@/features/run-detail/components/latency/kinds';
import {
  DEFAULT_SORT,
  filteredTracesNote,
  STEPS_VIEW,
  type StepsView,
} from '@/features/run-detail/components/latency/StepTimings';
import {
  AxisTicks,
  Highlight,
  StepsLegendKeys,
  StepTrack,
  TrackGrid,
  downloadText,
  tokenColor,
} from '@/features/run-detail/components/latency/stepParts';
import steps from '@/features/run-detail/components/latency/Steps.module.css';
import { cssVars } from '@/features/run-detail/components/latency/Tip';
import {
  allStepRows,
  flattenSteps,
  fmtMs,
  normalizeLatency,
  stepIcon,
  stepsAxis,
  stepTone,
  type StepNode,
  type StepSortKey,
  type StepsAxis,
} from '@/features/run-detail/lib/latencyModel';
import { api } from '@/lib/http';
import {
  ActionTile,
  Button,
  Card,
  ChartTooltipHost,
  CountTile,
  DropdownMenu,
  EmptyState,
  ErrorState,
  Icon,
  SearchField,
  SegmentedControl,
  Skeleton,
  Tag,
  Text,
  useToast,
} from '@/ui';
import { runColor, useCompare, useRunSlot } from '../../CompareContext';
import { useCompareStepTimings } from '../../hooks/useCompareStepTimings';
import { columnName } from '../../lib/columnName';
import { columnNoun, comparesPasses } from '../../lib/labels';
import {
  columnRowsCsv,
  compareSitesCsv,
  compareStepsCsv,
  compareStepsSvg,
  laneModels,
  mergeSteps,
  stepChange,
  timePerTrace,
  type StepLane,
} from '../../lib/stepTimings';
import { RunTag, useRunMark } from '../RunTag';
import styles from './StepsTab.module.css';

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

const count = (n: number, word: string) => `${fmtInt(n)} ${word}${n === 1 ? '' : 's'}`;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The explanation of the Step timings section (round 25: the section description, as every other section has one).
 * It follows the view: per call when the traces do not merge, by kind, or by step (the average trace).
 */
export function stepsDescription(perTrace: boolean, byKind: boolean, noun: string): string {
  if (!perTrace)
    return `How long one call of each step takes, one line per ${noun}. These traces do not merge into one average trace.`;
  if (byKind)
    return `How much time each kind of work takes inside one trace, one line per ${noun}. Open a kind to see its steps.`;
  return `The average trace, step by step, in trace order, one line per ${noun}. Each plot is the time a step takes in one trace.`;
}

export function StepsTab({ onDescription }: { onDescription?: (text: string) => void } = {}) {
  const { model, columns, baseline, itemIds, letter } = useCompare();
  const slot = useRunSlot();
  const toast = useToast();
  const boxRef = useRef<HTMLElement>(null);
  const [view, setView] = useState<StepsView>(STEPS_VIEW);
  const passes = comparesPasses(model.runs);
  const noun = columnNoun(passes);
  const read = useCompareStepTimings(model, columns, itemIds);
  // The columns with traces are the lines of every row; a column without traces is named under the table.
  const traced = useMemo(() => read.columns.filter((c) => c.traced), [read.columns]);
  const lanes = useMemo<Array<StepLane & { color: string }>>(
    () =>
      traced.map(({ column }) => {
        const index = column.runIdxs[0] ?? 0;
        return {
          key: column.key,
          index,
          letter: letter(index),
          name: columnName(model, column),
          baseline: column.key === baseline.key,
          color: runColor(slot(index)), // r26 (D9): the run's display slot colour
        };
      }),
    [traced, baseline.key, letter, model, slot],
  );
  const merged = useMemo(
    () => mergeSteps(laneModels(traced.map((c) => (c.data ? normalizeLatency(c.data) : null))), lanes),
    [traced, lanes],
  );
  const byKind = view.group === 'kind';
  const roots = byKind ? merged.kinds : merged.roots;
  // The rows sort by the baseline column (or the first column that ran the step); the carriers count per trace.
  const rows = useMemo(
    () =>
      flattenSteps(roots, {
        query: view.query,
        sort: view.sort,
        traces: 1,
        isOpen: (node) => view.opened.has(node.id),
      }),
    [roots, view.query, view.sort, view.opened],
  );
  const axis = useMemo(
    () =>
      stepsAxis(
        rows.flatMap((r) => (merged.lanes.get(r.node.id) ?? []).flatMap((n) => (n ? [n.stats] : []))),
        view.scale,
      ),
    [rows, merged.lanes, view.scale],
  );
  // round 25: the explanation is the section's description (CompareReport), not a line inside the card
  const description =
    stepsDescription(merged.perTrace, byKind, noun) +
    (read.filtered ? ` ${filteredTracesNote(read.keptItems)}` : '');
  useEffect(() => {
    onDescription?.(description);
  }, [onDescription, description]);

  if (!traced.length)
    return (
      <Text variant="sm" tone="muted">
        None of the compared {columnNoun(passes, true)} recorded traces.
      </Text>
    );
  if (traced.some((c) => c.isPending && !c.data))
    return <Skeleton kind="rows" rows={4} rowHeight={64} label="Loading step timings" />;
  const failed = traced.filter((c) => c.isError && !c.data);
  if (failed.length === traced.length)
    return (
      <ErrorState
        compact
        error={failed[0]!.error}
        title="Step timings did not load"
        onRetry={() => failed.forEach((c) => void c.refetch())}
      />
    );

  const patch = (p: Partial<StepsView>) => setView((v) => ({ ...v, ...p }));
  const toggle = (id: string, open: boolean) =>
    setView((v) => {
      const opened = new Set(v.opened);
      if (open) opened.delete(id);
      else opened.add(id);
      return { ...v, opened };
    });
  const sortBy = (key: StepSortKey) =>
    setView((v) => ({ ...v, sort: { key, dir: v.sort.key === key ? (-v.sort.dir as 1 | -1) : -1 } }));
  const ariaSort = (key: StepSortKey) => {
    if (view.sort.key !== key) return 'none';
    // Trace order reads top to bottom: its first direction is ascending.
    if (key === 'order') return view.sort.dir < 0 ? 'ascending' : 'descending';
    return view.sort.dir < 0 ? 'descending' : 'ascending';
  };
  const head = (key: StepSortKey, label: string, className: string | undefined, title?: string) => (
    <div role="columnheader" className={className} aria-sort={ariaSort(key)}>
      <button
        type="button"
        className={steps.headButton}
        data-sort={ariaSort(key)}
        title={title}
        onClick={() => sortBy(key)}
      >
        {label}
      </button>
    </div>
  );
  const perTrace = merged.perTrace;
  const sortNote = `Rows sort by the baseline ${noun}.`;
  const caption = !perTrace
    ? `Each plot is one call. Errors are counted, not timed. ${sortNote}`
    : byKind
      ? `Each plot is the kind’s time in one trace (all its calls), not one call. ${sortNote}`
      : `Each plot is the step’s time in one trace, over the traces it runs in. Errors are counted, not timed. ${sortNote}`;
  const untraced = read.columns.filter((c) => !c.traced);
  const laneTitle = (lane: StepLane) => `${lane.letter} ${lane.name}${lane.baseline ? ' (baseline)' : ''}`;
  const onExport = (id: string) => {
    const host = boxRef.current ?? document.documentElement;
    if (id === 'csv-summary') {
      const all = allStepRows(roots, { query: view.query, sort: view.sort, traces: 1 });
      downloadText(
        compareStepsCsv(all, merged, lanes),
        'text/csv',
        byKind ? 'compare_step_timings_by_kind.csv' : 'compare_step_timings.csv',
      );
    } else if (id === 'csv-sites') {
      downloadText(
        compareSitesCsv(
          traced.map((c, i) => ({ column: laneTitle(lanes[i]!), groups: c.data?.groups ?? [] })),
        ),
        'text/csv',
        'compare_step_timings_by_model.csv',
      );
    } else if (id === 'csv-spans') {
      // Each column's spans (its run and pass, its kept items) in one file, the column first.
      void Promise.all(
        traced.map((c) =>
          c.itemIds
            ? api.post<{ spans?: object[] }>(
                '/api/runs/step-latency',
                stepLatencyFilterBody(c.column.base, c.column.pass, c.itemIds, { level: 'spans' }),
              )
            : api.get<{ spans?: object[] }>(stepLatencyUrl(c.column.base, c.column.pass, '&level=spans')),
        ),
      ).then(
        (answers) =>
          downloadText(
            columnRowsCsv(answers.map((a, i) => ({ column: laneTitle(lanes[i]!), rows: a.spans ?? [] }))),
            'text/csv',
            'compare_step_timings_spans.csv',
          ),
        (error: unknown) =>
          toast.show(
            `compare_step_timings_spans.csv did not download: ${error instanceof Error ? error.message : 'request failed'}`,
            { tone: 'error' },
          ),
      );
    } else if (id === 'svg') {
      downloadText(
        compareStepsSvg(rows, merged, lanes, axis, tokenColor(host), caption),
        'image/svg+xml',
        'compare_step_timings.svg',
      );
    }
  };
  const noRows = !rows.length;
  const tableLabel = byKind
    ? `Time per trace by kind, one line per ${noun}`
    : perTrace
      ? `The average trace, step by step, one line per ${noun}`
      : `Step latency by call site, one line per ${noun}`;
  const b = lanes.findIndex((l) => l.baseline);

  return (
    <Card as="section" ref={boxRef} className={steps.box} aria-label="Step timings" data-part="step-timings">
      <div className={steps.inner}>
        <div className={steps.head}>
          {/* The section title and description above the card say what it shows; without a section (a test or
              another host) the card keeps the line itself. */}
          {onDescription ? null : <p className={styles.lead}>{description}</p>}
          <div className={steps.tools} role="toolbar" aria-label="Step timings view">
            <SearchField
              label="Search steps and models"
              hideLabel
              placeholder="Search steps and models"
              value={view.query}
              onChange={(query) => patch({ query })}
              onClear={() => patch({ query: '' })}
              width="var(--search-width)"
            />
            <SegmentedControl
              label="Group steps"
              options={[
                { value: 'step', label: 'By step' },
                { value: 'kind', label: 'By kind' },
              ]}
              value={view.group}
              onChange={(group) => patch({ group, opened: new Set(), sort: DEFAULT_SORT[group] })}
            />
            <SegmentedControl
              label="Time axis scale"
              options={[
                { value: 'linear', label: 'Linear' },
                { value: 'log', label: 'Log' },
              ]}
              value={view.scale}
              onChange={(scale) => patch({ scale })}
            />
            <span className={steps.toolsEnd}>
              <DropdownMenu
                label="Export step timings"
                trigger={
                  <Button variant="accent" icon={<Icon name="download" size={12} />}>
                    Export
                  </Button>
                }
                items={[
                  {
                    id: 'csv-summary',
                    label: 'CSV summary',
                    icon: <ActionTile icon="sheet" />,
                    disabled: noRows,
                    disabledReason: noRows ? 'No step matches the search' : undefined,
                  },
                  { id: 'csv-sites', label: 'CSV by step and model', icon: <ActionTile icon="sheet" /> },
                  { id: 'csv-spans', label: 'CSV raw spans', icon: <ActionTile icon="sheet" /> },
                  {
                    id: 'svg',
                    label: 'SVG plot',
                    icon: <ActionTile icon="picture" />,
                    disabled: noRows,
                    disabledReason: noRows ? 'No step matches the search' : undefined,
                  },
                ]}
                onAction={onExport}
              />
            </span>
          </div>
        </div>
        {failed.length ? (
          <ErrorState
            compact
            error={failed[0]!.error}
            title={`Step timings of ${failed.map((c) => columnName(model, c.column)).join(', ')} did not load`}
            onRetry={() => failed.forEach((c) => void c.refetch())}
          />
        ) : null}
        {!merged.roots.length ? (
          <EmptyState
            compact
            title={read.filtered ? 'No traces match these filters' : 'No traced steps'}
            body={
              read.filtered
                ? `None of the ${count(read.keptItems, 'filtered item')} recorded a step.`
                : undefined
            }
          />
        ) : noRows ? (
          <div className={steps.empty}>No step matches “{view.query}”.</div>
        ) : (
          <ChartTooltipHost>
            <div className={steps.scroller}>
              <div role="table" aria-label={tableLabel} className={styles.table}>
                <div role="row" className={`${steps.row} ${steps.axisRow} ${styles.block} ${styles.axisRow}`}>
                  {byKind ? (
                    <div role="columnheader" className={steps.stepHead}>
                      Kind
                    </div>
                  ) : (
                    head('order', perTrace ? 'Step · trace order' : 'Step', steps.stepHead)
                  )}
                  <div role="columnheader" className={steps.stepHead}>
                    {capital(noun)}
                  </div>
                  <div
                    role="columnheader"
                    className={steps.cell}
                    aria-label={perTrace ? 'Time in one trace' : 'Time of one call'}
                  >
                    <AxisTicks axis={axis} />
                  </div>
                  {head('med', 'Median', steps.num, 'Sorts by the baseline')}
                  <div role="columnheader" className={`${steps.stepHead} ${styles.changeHead}`}>
                    vs Baseline
                  </div>
                  {head('calls', 'Calls / trace', steps.num, 'Sorts by the baseline')}
                  {head('time', 'Time / trace', steps.num, 'Sorts by the baseline')}
                  {head('err', 'Errors', steps.num, 'Sorts by the baseline')}
                </div>
                {rows.map(({ node: carrier, depth, isGroup, open }) => {
                  const nodes = merged.lanes.get(carrier.id) ?? [];
                  const baseNode = b >= 0 ? (nodes[b] ?? null) : null;
                  const models = carrier.models.filter((m) => m !== carrier.name);
                  const text = (
                    <span className={steps.text}>
                      <span className={steps.labelText}>
                        <Highlight text={carrier.name} query={view.query} />
                        {models.length ? (
                          <>
                            {' '}
                            <small>
                              <Highlight text={models.join(' · ')} query={view.query} />
                            </small>
                          </>
                        ) : null}
                        {isGroup && byKind ? (
                          <CountTile className={steps.count}>{carrier.children!.length}</CountTile>
                        ) : null}
                      </span>
                      {carrier.facts ? <span className={steps.fact}>{carrier.facts}</span> : null}
                    </span>
                  );
                  const indent = cssVars({ '--depth': depth });
                  const label = (
                    <div
                      role="rowheader"
                      className={`${steps.cell} ${styles.labelCell}`}
                      style={cssVars({ '--lanes': lanes.length })}
                    >
                      {isGroup ? (
                        <button
                          type="button"
                          className={steps.label}
                          style={indent}
                          aria-expanded={open}
                          onClick={() => toggle(carrier.id, open)}
                        >
                          <Icon name="chevron-right" size={12} className={steps.chev} />
                          <Glyph icon={stepIcon(carrier)} tone={stepTone(carrier)} small />
                          {text}
                        </button>
                      ) : (
                        <div className={steps.label} style={indent}>
                          <span className={steps.chevSpace} />
                          <Glyph icon={stepIcon(carrier)} tone={stepTone(carrier)} small />
                          {text}
                        </div>
                      )}
                    </div>
                  );
                  return (
                    <div
                      key={carrier.id}
                      role="rowgroup"
                      className={`${steps.row} ${styles.block}`}
                      data-group={isGroup ? '' : undefined}
                      data-words={carrier.words ? '' : undefined}
                      data-id={carrier.id}
                    >
                      {lanes.map((lane, j) => (
                        <Lane
                          key={lane.key}
                          lane={lane}
                          node={nodes[j] ?? null}
                          baseNode={baseNode}
                          traces={merged.models[j]?.traces ?? 0}
                          perTrace={perTrace}
                          byKind={byKind}
                          axis={axis}
                          noun={noun}
                          label={j === 0 ? label : null}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </ChartTooltipHost>
        )}
        <div className={steps.foot}>
          <StepsLegendKeys />
          <span className={styles.changeKey}>
            vs Baseline: median <span data-verdict="slower">slower</span> or{' '}
            <span data-verdict="faster">faster</span>
          </span>
          {untraced.length ? (
            <span>
              No traces:{' '}
              {untraced
                .map((c) => `${letter(c.column.runIdxs[0] ?? 0)} ${columnName(model, c.column)}`)
                .join(', ')}
            </span>
          ) : null}
          <span className={steps.note}>{caption}</span>
        </div>
      </div>
    </Card>
  );
}

/** One column's line in a row: its tag, its plot on the shared axis and its numbers, linked to the run's marks. */
function Lane({
  lane,
  node,
  baseNode,
  traces,
  perTrace,
  byKind,
  axis,
  noun,
  label,
}: {
  lane: StepLane;
  node: StepNode | null;
  baseNode: StepNode | null;
  traces: number;
  perTrace: boolean;
  byKind: boolean;
  axis: StepsAxis;
  noun: string;
  label: ReactNode;
}) {
  const { 'data-mark': mark, 'data-series': series, ...handlers } = useRunMark(lane.index);
  const marks = { 'data-mark': mark, 'data-series': series };
  const st = node?.stats;
  const calls = node && traces ? node.calls / traces : null;
  const time = node ? timePerTrace(node) : NaN;
  const change = lane.baseline ? null : stepChange(node, baseNode);
  const none = <span className={steps.none}>–</span>;
  return (
    <div role="row" className={styles.lane} {...handlers}>
      {label}
      <div role="cell" className={styles.tagCell} {...marks}>
        <RunTag index={lane.index} name={lane.name} baseline={lane.baseline} compact bare />
      </div>
      <div role="cell" className={steps.cell} {...marks}>
        {node ? (
          <StepTrack
            node={node}
            axis={axis}
            traces={traces}
            perTrace={perTrace}
            byKind={byKind}
            who={[capital(noun), `${lane.letter} ${lane.name}`]}
            className={styles.track}
          />
        ) : (
          <div className={`${steps.track} ${styles.track}`}>
            <TrackGrid axis={axis} />
            <span className={styles.absent}>Not in this {noun}</span>
          </div>
        )}
      </div>
      <div role="cell" className={`${steps.num} ${steps.key}`} {...marks}>
        {st && Number.isFinite(st.med) ? fmtMs(st.med) : none}
      </div>
      <div role="cell" className={steps.num} {...marks}>
        {change ? (
          <span className={styles.delta} data-verdict={change.verdict}>
            {change.text}
          </span>
        ) : (
          none
        )}
      </div>
      <div role="cell" className={steps.num} {...marks}>
        {calls != null ? calls.toFixed(calls >= 10 ? 0 : 1) : none}
      </div>
      <div role="cell" className={steps.num} {...marks}>
        {Number.isFinite(time) ? fmtMs(time) : none}
      </div>
      <div role="cell" className={steps.num} {...marks}>
        {st?.err ? (
          <Tag kind="count" tone="danger">
            {fmtInt(st.err)}
          </Tag>
        ) : (
          none
        )}
      </div>
    </div>
  );
}

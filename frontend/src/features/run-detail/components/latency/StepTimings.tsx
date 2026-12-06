/**
 * Step timings card. By step is the average trace: the trace's tree in trace order (indent, fold arrows and the
 * trace's kind icons), one row per step whatever the model, each plot the step's time in one trace. By kind is each
 * kind's time inside one trace; a kind opens to its steps. Every visible row shares one time axis (Linear or Log).
 * Sort by trace order (By step's default), Median, Calls / trace, Time / trace or Errors. A run whose traces do not
 * merge into one tree shows its step sites instead, one call each.
 */
import { forwardRef, useMemo, type Dispatch, type SetStateAction } from 'react';
import { stepLatencyFilterBody, stepLatencyUrl } from '@/api/runs';
import { projectPath } from '@/app/routes';
import { useOptionalProject } from '@/features/shell/ProjectContext';
import { api } from '@/lib/http';
import { platformUrl } from '@/lib/runtime';
import {
  ActionTile,
  Button,
  Card,
  CardTitle,
  ChartTooltipHost,
  CountTile,
  DropdownMenu,
  Icon,
  LinkButton,
  SearchField,
  SegmentedControl,
  useToast,
  Tag,
} from '@/ui';
import {
  allStepRows,
  flattenSteps,
  fmtMs,
  stepIcon,
  stepsAxis,
  stepsCsv,
  stepsModel,
  stepsSvg,
  stepTone,
  type LatencyData,
  type StepSortKey,
} from '../../lib/latencyModel';
import { filteredTracesNote } from '../../lib/filterNote';
import { useRunPage } from '../../RunContext';
import { Glyph } from './kinds';
import {
  AxisTicks,
  Highlight,
  StepsLegendKeys,
  StepTrack,
  download,
  downloadText,
  tokenColor,
} from './stepParts';
import { cssVars } from './Tip';
import styles from './Steps.module.css';

export interface StepsView {
  group: 'step' | 'kind';
  scale: 'linear' | 'log';
  query: string;
  /** Groups the reader opened. Both views start folded: By step shows the top row of the trace, By kind the kinds. */
  opened: ReadonlySet<string>;
  sort: { key: StepSortKey; dir: 1 | -1 };
}

export const DEFAULT_SORT: Record<StepsView['group'], StepsView['sort']> = {
  step: { key: 'order', dir: -1 },
  kind: { key: 'time', dir: -1 },
};

export const STEPS_VIEW: StepsView = {
  group: 'step',
  // Spans (tens of seconds) and calls (milliseconds) share one axis: Log keeps both readable.
  scale: 'log',
  query: '',
  opened: new Set(),
  sort: DEFAULT_SORT.step,
};

/** The By step view with these groups open (a kind card's "Open in Step timings"). */
export function openInSteps(v: StepsView, open: readonly string[]): StepsView {
  const fromKind = v.group !== 'step';
  const opened = new Set(fromKind ? [] : v.opened);
  open.forEach((id) => opened.add(id));
  return { ...v, group: 'step', query: '', opened, sort: fromKind ? DEFAULT_SORT.step : v.sort };
}

/** The compare page with one column per pass of this run (`<run>::pass<N>`). */
export function comparePassesHref(slug: string, runId: string, samples: number): string {
  const p = new URLSearchParams();
  for (let n = 1; n <= samples; n++) p.append('runs', `${runId}::pass${n}`);
  return `${projectPath(slug, 'compare')}?${p.toString()}`;
}

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

// r24 QA: the Step timings note under a page filter, one text on the run page and the compare page ("Only the traces
// of the 4 filtered items."); r26 (D13-A) keeps it beside the sections' note ("Only the 4 filtered items.").
export { filteredTracesNote };

export const StepTimings = forwardRef<
  HTMLElement,
  {
    D: LatencyData;
    view: StepsView;
    setView: Dispatch<SetStateAction<StepsView>>;
    /** Rows a kind card pointed at, flashed once (`n` restarts the flash). */
    flash: { ids: ReadonlySet<string>; n: number } | null;
    /** The page filter's kept items (null: no filter): the server CSVs then cover only their traces. */
    itemIds?: readonly string[] | null;
  }
>(function StepTimings({ D, view, setView, flash, itemIds = null }, ref) {
  const { runId, slug, model: page } = useRunPage();
  const snapshot = !!useOptionalProject()?.snapshot;
  // A repeat run on its all-passes page: its passes side by side are the compare page's step timings.
  const comparePasses =
    !snapshot && !page.viewPass && page.samples > 1 ? comparePassesHref(slug, runId, page.samples) : null;
  const toast = useToast();
  const model = useMemo(() => stepsModel(D), [D]);
  const byKind = view.group === 'kind';
  const roots = byKind ? model.kinds : model.roots;
  const rows = useMemo(
    () =>
      flattenSteps(roots, {
        query: view.query,
        sort: view.sort,
        traces: model.traces,
        isOpen: (node) => view.opened.has(node.id),
      }),
    [roots, view.query, view.sort, view.opened, model.traces],
  );
  const axis = useMemo(
    () =>
      stepsAxis(
        rows.map((r) => r.node.stats),
        view.scale,
      ),
    [rows, view.scale],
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
  const caption = !model.perTrace
    ? 'Each plot is one call. Errors are counted, not timed.'
    : byKind
      ? 'Each plot is the kind’s time in one trace (all its calls), not one call.'
      : 'Each plot is the step’s time in one trace, over the traces it runs in. Errors are counted, not timed.';
  const csv = (extra: string) => platformUrl(stepLatencyUrl(runId, page.viewPass, `&format=csv${extra}`));
  // Under a filter the kept ids do not fit a link: the CSV comes from the filtered POST and saves as a file.
  const filteredCsv = (name: string, level?: 'spans') => {
    if (!itemIds) return false;
    const body = stepLatencyFilterBody(runId, page.viewPass, itemIds, {
      format: 'csv',
      ...(level ? { level } : {}),
    });
    void api.post<unknown>('/api/runs/step-latency', body).then(
      (text) => downloadText(typeof text === 'string' ? text : '', 'text/csv', name),
      (error: unknown) =>
        toast.show(`${name} did not download: ${error instanceof Error ? error.message : 'request failed'}`, {
          tone: 'error',
        }),
    );
    return true;
  };
  const onExport = (id: string) => {
    if (id === 'csv-summary') {
      const all = allStepRows(roots, { query: view.query, sort: view.sort, traces: model.traces });
      downloadText(
        stepsCsv(all, model),
        'text/csv',
        byKind ? 'step_timings_by_kind.csv' : 'step_timings.csv',
      );
    } else if (id === 'csv-sites') {
      if (!filteredCsv('step_timings_by_model.csv')) download(csv(''), 'step_timings_by_model.csv');
    } else if (id === 'csv-spans') {
      if (!filteredCsv('step_timings_spans.csv', 'spans'))
        download(csv('&level=spans'), 'step_timings_spans.csv');
    } else if (id === 'svg') {
      const host = document.querySelector('[data-testid="latency-panel"]') ?? document.documentElement;
      downloadText(stepsSvg(rows, axis, tokenColor(host), caption), 'image/svg+xml', 'step_timings.svg');
    }
  };
  const head = (key: StepSortKey, label: string, className: string | undefined) => (
    <div role="columnheader" className={className} aria-sort={ariaSort(key)}>
      <button
        type="button"
        className={styles.headButton}
        data-sort={ariaSort(key)}
        onClick={() => sortBy(key)}
      >
        {label}
      </button>
    </div>
  );
  const description = [
    !model.perTrace
      ? 'How long one call of each step takes. This run’s traces do not merge into one average trace.'
      : byKind
        ? 'How much time each kind of work takes inside one trace. Open a kind to see its steps.'
        : 'The average trace, step by step, in trace order. Each plot is the time a step takes in one trace.',
    filteredTracesNote(itemIds?.length),
  ]
    .filter(Boolean)
    .join(' ');
  const tableLabel = byKind
    ? 'Time per trace by kind'
    : model.perTrace
      ? 'The average trace, step by step'
      : 'Step latency by call site';
  return (
    <Card as="section" ref={ref} id="lt-steps" className={styles.box} aria-label="Step timings">
      <div className={styles.inner}>
        <div className={styles.head}>
          <CardTitle as="h4" title="Step timings" description={description} />
          {/* cv4 C2-1: the table toolbar on its own row, as the Items bar: search first, the toggles, Export at the end */}
          <div className={styles.tools} role="toolbar" aria-label="Step timings view">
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
            <span className={styles.toolsEnd}>
              {comparePasses ? (
                <LinkButton
                  to={comparePasses}
                  icon={<Icon name="split" size={12} />}
                  title="Step timings of every pass, one line per pass, on the compare page"
                >
                  Compare passes
                </LinkButton>
              ) : null}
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
                    disabled: !rows.length,
                    disabledReason: rows.length ? undefined : 'No step matches the search',
                  },
                  { id: 'csv-sites', label: 'CSV by step and model', icon: <ActionTile icon="sheet" /> },
                  { id: 'csv-spans', label: 'CSV raw spans', icon: <ActionTile icon="sheet" /> },
                  {
                    id: 'svg',
                    label: 'SVG plot',
                    icon: <ActionTile icon="picture" />,
                    disabled: !rows.length,
                    disabledReason: rows.length ? undefined : 'No step matches the search',
                  },
                ]}
                onAction={onExport}
              />
            </span>
          </div>
        </div>
        {rows.length ? (
          <ChartTooltipHost>
            <div className={styles.scroller}>
              <div role="table" aria-label={tableLabel} className={styles.table}>
                <div role="row" className={`${styles.row} ${styles.axisRow}`}>
                  {byKind ? (
                    <div role="columnheader" className={styles.stepHead}>
                      Kind
                    </div>
                  ) : (
                    head('order', model.perTrace ? 'Step · trace order' : 'Step', styles.stepHead)
                  )}
                  <div
                    role="columnheader"
                    className={styles.cell}
                    aria-label={model.perTrace ? 'Time in one trace' : 'Time of one call'}
                  >
                    <AxisTicks axis={axis} />
                  </div>
                  {head('med', 'Median', styles.num)}
                  {head('calls', 'Calls / trace', styles.num)}
                  {head('time', 'Time / trace', styles.num)}
                  {head('err', 'Errors', styles.num)}
                </div>
                {rows.map(({ node, depth, isGroup, open }) => {
                  const st = node.stats;
                  const perTrace = model.traces ? node.calls / model.traces : 0;
                  const flashed = !!flash && flash.ids.has(node.id);
                  const models = node.models.filter((m) => m !== node.name);
                  const text = (
                    <span className={styles.text}>
                      <span className={styles.labelText}>
                        <Highlight text={node.name} query={view.query} />
                        {models.length ? (
                          <>
                            {' '}
                            <small>
                              <Highlight text={models.join(' · ')} query={view.query} />
                            </small>
                          </>
                        ) : null}
                        {isGroup && byKind ? (
                          <CountTile className={styles.count}>{node.children!.length}</CountTile>
                        ) : null}
                      </span>
                      {node.facts ? <span className={styles.fact}>{node.facts}</span> : null}
                    </span>
                  );
                  const indent = cssVars({ '--depth': depth });
                  return (
                    <div
                      key={flashed ? `${node.id}#${flash.n}` : node.id}
                      role="row"
                      className={styles.row}
                      data-group={isGroup ? '' : undefined}
                      data-words={node.words ? '' : undefined}
                      data-flash={flashed ? '' : undefined}
                      data-id={node.id}
                    >
                      <div role="cell" className={styles.cell}>
                        {isGroup ? (
                          <button
                            type="button"
                            className={styles.label}
                            style={indent}
                            aria-expanded={open}
                            onClick={() => toggle(node.id, open)}
                          >
                            <Icon name="chevron-right" size={12} className={styles.chev} />
                            <Glyph icon={stepIcon(node)} tone={stepTone(node)} small />
                            {text}
                          </button>
                        ) : (
                          <div className={styles.label} style={indent}>
                            <span className={styles.chevSpace} />
                            <Glyph icon={stepIcon(node)} tone={stepTone(node)} small />
                            {text}
                          </div>
                        )}
                      </div>
                      <div role="cell" className={styles.cell}>
                        <StepTrack
                          node={node}
                          axis={axis}
                          traces={model.traces}
                          perTrace={model.perTrace}
                          byKind={byKind}
                        />
                      </div>
                      <div role="cell" className={`${styles.num} ${styles.key}`}>
                        {fmtMs(st.med)}
                      </div>
                      <div role="cell" className={styles.num}>
                        {perTrace.toFixed(perTrace >= 10 ? 0 : 1)}
                      </div>
                      <div role="cell" className={styles.num}>
                        {/* A step whose calls all failed has no time: a dash, not "0ms". */}
                        {st.n ? fmtMs(node.perTrace) : <span className={styles.none}>–</span>}
                      </div>
                      <div role="cell" className={styles.num}>
                        {st.err ? (
                          <Tag kind="count" tone="danger">
                            {fmtInt(st.err)}
                          </Tag>
                        ) : (
                          <span className={styles.none}>–</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </ChartTooltipHost>
        ) : (
          <div className={styles.empty}>No step matches “{view.query}”.</div>
        )}
        <div className={styles.foot}>
          <StepsLegendKeys />
          <span className={styles.note}>{caption}</span>
        </div>
      </div>
    </Card>
  );
});

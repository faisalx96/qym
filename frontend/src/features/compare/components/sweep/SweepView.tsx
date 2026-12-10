/**
 * Sweep: cohort A vs B with k executions each (brief 05 J2) - verdict, five stats with noise bands, metadata breakdown,
 * outcomes, item table. Round 25: the Compare tab's frame - the sticky section nav (SectionNavBar) with the Metric
 * picker, one ReportSection per part, StatTiles for the stats and the outcomes, DataTable for both tables, and a
 * change in a table is text (a mark beyond the noise band, then the signed change), never a pill.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { metricDirectionLabel, type DeltaVerdict } from '@/lib/metrics';
import { textDirAttrs } from '@/lib/text';
import {
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  Icon,
  MultiSelect,
  promptPreview,
  ReportSection,
  SearchField,
  Select,
  StatTiles,
  Text,
  StateTag,
  type Column,
  type StatTile,
} from '@/ui';
import { keepInPlace } from '@/lib/keepInPlace';
import { readLocal, writeLocal } from '@/lib/storage';
import { useSearchParamsState } from '@/lib/url-state';
import { filteredItemsNote, withFilterNote } from '@/features/run-detail/lib/filterNote';
import { getMetadataCategoryValues } from '@/features/run-detail/lib/rowMeta';
import { useCompare } from '../../CompareContext';
import {
  DEFAULT_SWEEP_FILTERS,
  breakdownDeltaGood,
  computeGroupedComparison,
  defaultSweepSort,
  filterSweepItems,
  reverseSweepItem,
  sweepKeySupportsOnly,
  sweepMetadataKeys,
  sweepMetadataValues,
  sweepOutcomeOf,
  summarizeSweepItems,
  type SweepFilters,
  type SweepItem,
  type SweepMove,
  type SweepOutcome,
} from '../../lib/cohort';
import { changeMark, FEW_ITEMS, fewItemsTitle, type NoiseStat } from '../../lib/noise';
import { useItemsUi } from '../items/ItemsUi';
import { PassTrack, SweepPaneHost, sweepRowId, useSweepOpen, type SweepSide } from './SweepPane';
import { keepReadingInPlace } from '../sectionIds';
import { SweepBar } from './SweepBar';
import { sweepDomId, type SweepSectionKey } from './sweepSections';
import styles from './SweepView.module.css';

const pct = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined || Number.isNaN(v) ? '—' : `${(v * 100).toFixed(d)}%`;
/** Sweep item rows per page (C217). */
const SWEEP_PAGE = 25;
const SWEEP_PAGE_SIZES = [SWEEP_PAGE, 50, 100, 500];
const SWEEP_PAGE_KEY = 'qym:compare-sweep-page-size';

/** Rows on one page of the item table. The reader's choice stays for the next visit. */
function useSweepPageSize(): [number, (n: number) => void] {
  const [size, setSize] = useState(() => {
    const n = Number(readLocal(SWEEP_PAGE_KEY));
    return SWEEP_PAGE_SIZES.includes(n) ? n : SWEEP_PAGE;
  });
  return [
    size,
    (n) => {
      writeLocal(SWEEP_PAGE_KEY, String(n));
      setSize(n);
    },
  ];
}

const signed = (v: number, d = 1) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(d)} pts`;

function useSweepFilters(): [
  SweepFilters,
  boolean,
  (patch: Partial<SweepFilters> & { reverse?: boolean }) => void,
] {
  const { params, replaceUrlQuery } = useSearchParamsState();
  const f: SweepFilters = {
    move: (['improved', 'regressed', 'unchanged'].includes(params.get('sweepMove') ?? '')
      ? params.get('sweepMove')
      : 'all') as SweepMove,
    outcome: (['left_sweeps_right', 'right_sweeps_left', 'both_pass', 'both_fail', 'mixed'].includes(
      params.get('sweepOutcome') ?? '',
    )
      ? params.get('sweepOutcome')
      : 'all') as SweepOutcome,
    q: params.get('sweepQ') ?? '',
    key: params.get('sweepKey') ?? 'all',
    values: params.has('sweepValues') ? params.getAll('sweepValues').filter(Boolean) : null,
    mode: params.get('sweepMode') === 'exclude' ? 'exclude' : 'include',
    only: params.getAll('sweepOnly'),
  };
  const reverse = params.get('sweepReverse') === '1';
  const set = (patch: Partial<SweepFilters> & { reverse?: boolean }) => {
    const next = { ...f, ...patch };
    replaceUrlQuery({
      sweepMove: next.move === 'all' ? null : next.move,
      sweepOutcome: next.outcome === 'all' ? null : next.outcome,
      sweepQ: next.q || null,
      sweepKey: next.key === 'all' ? null : next.key,
      sweepValues: next.values === null ? null : next.values.length ? next.values : [''],
      sweepMode: next.mode === 'exclude' ? 'exclude' : null,
      sweepOnly: next.only,
      sweepReverse: (patch.reverse ?? reverse) ? '1' : null,
    });
  };
  return [f, reverse, set];
}

const VERDICT_WORD: Record<DeltaVerdict, string> = {
  improved: 'improved',
  regressed: 'regressed',
  within_noise: 'within noise',
  changed: 'changed',
};

/**
 * A cohort stat as a StatTiles tile (the Overview tiles' recipe): the value is from → to, the line under it the change
 * and the noise band. Beyond the band the tile takes the verdict's band (the value colour and the bottom rail).
 */
function cohortTile({
  key,
  label,
  from,
  to,
  delta,
  noise,
  help,
}: {
  key: string;
  label: string;
  from: number | null;
  to: number | null;
  delta: number | null;
  noise: NoiseStat | null;
  help: string;
}): StatTile {
  const verdict = noise?.verdict ?? 'within_noise';
  const word = VERDICT_WORD[verdict];
  const mark = delta === null ? '' : changeMark(delta, verdict !== 'within_noise');
  return {
    key,
    label,
    help,
    band: verdict === 'improved' ? 5 : verdict === 'regressed' ? 1 : undefined,
    meaning: `${label}: ${pct(from)} to ${pct(to)}${delta === null ? '' : `, ${signed(delta)}, ${word}`}`,
    value: (
      <span className={styles.statValue} data-testid="sweep-stat" data-verdict={verdict}>
        <span className={styles.statPair}>
          <span className={styles.statFrom}>
            {pct(from)} <span aria-hidden>{'→'}</span>
          </span>{' '}
          <span>{pct(to)}</span>
        </span>
        {delta !== null ? (
          <span className={styles.statSub} data-part="sweep-stat-change">
            <span>
              {mark ? <span aria-hidden="true">{mark} </span> : null}
              {signed(delta)}
              <span className={styles.srOnly}> ({word})</span>
            </span>
            {noise?.few ? (
              // r27 (S6): the one "too few items" rule of Averages
              <span data-part="sweep-few" title={fewItemsTitle(noise.items)}>
                {FEW_ITEMS}
              </span>
            ) : noise ? (
              <span title={`95% noise band, p=${noise.pValue.toFixed(3)}`}>
                noise {'±'}
                {(noise.halfWidth * 100).toFixed(1)}
              </span>
            ) : (
              <span>no band</span>
            )}
          </span>
        ) : null}
      </span>
    ),
  };
}

/** The metrics Sweep can use (a declared direction, pass/fail or a rate), each a button that picks it. */
function MetricChoices() {
  const { model, metric, c } = useCompare();
  const usable = model.metrics.filter(
    (m) => m !== metric && model.directions[m] && model.types[m] !== 'numeric',
  );
  const back = (
    <Button
      variant="neutral"
      icon={<Icon name="prev" size={12} />}
      onPress={() => c.setView({ tab: 'compare' })}
    >
      Back to Compare
    </Button>
  );
  return (
    <div
      className={styles.choices}
      role="group"
      aria-label="Metrics Sweep can use"
      data-part="sweep-metric-choices"
    >
      {usable.map((m) => (
        <Button
          key={m}
          variant="primary"
          onPress={() => c.setView({ metric: m, filters: { ...c.view.filters, baseline: null } })}
        >
          Sweep {m}
        </Button>
      ))}
      {back}
    </div>
  );
}

/** The usable metrics, in words, for the body of an empty state. */
function useChoiceText(): string {
  const { model, metric } = useCompare();
  const usable = model.metrics.filter(
    (m) => m !== metric && model.directions[m] && model.types[m] !== 'numeric',
  );
  return usable.length
    ? `Pick a metric with a direction: ${usable.join(', ')}.`
    : 'No other compared metric declares a direction.';
}

/** The item number of the Compare tab's items table (# column): the item's place in the aligned items. */
function useItemNumbers(): Map<string, number> {
  const { model } = useCompare();
  return useMemo(() => new Map(model.itemIds.map((id, i) => [id, i + 1])), [model]);
}

export function SweepView() {
  const { model, cohorts, ctx } = useCompare();
  const [f, reverse, setFilters] = useSweepFilters();
  const ui = useItemsUi();
  const numbers = useItemNumbers();
  const choiceText = useChoiceText();
  const tableRef = useRef<HTMLDivElement>(null);
  // C217: the item table pages instead of drawing every row
  const [page, setPage] = useState(1);
  // A filter starts the list again at page 1 (page 4 of a shorter list was an empty or clamped page). Every section
  // follows the filters, so the pressed control (a tile, a by-value row) or else the filter row is held in place.
  const setF = (patch: Parameters<typeof setFilters>[0], anchor?: Element | null) =>
    keepInPlace(anchor ?? document.querySelector('[data-part="sweep-filters"]'), () => {
      setFilters(patch);
      setPage(1);
    });
  // The sticky bar's controls change every section: hold the section being read (a stuck control cannot be held).
  const setFromBar = (patch: Parameters<typeof setFilters>[0]) =>
    keepReadingInPlace(() => {
      setFilters(patch);
      setPage(1);
    });
  const [pageSize, setPageSize] = useSweepPageSize();
  const [sort, setSort] = useState<{
    key: 'default' | 'issue' | 'left' | 'right' | 'move';
    dir: 'asc' | 'desc';
  }>({ key: 'default', dir: 'desc' });
  const direction = ctx.direction;
  const grouped = useMemo(
    () => (cohorts && direction ? computeGroupedComparison(model, cohorts, ctx) : null),
    [model, cohorts, ctx, direction],
  );
  const displayed = useMemo(
    () => (grouped ? grouped.items.map((i) => (reverse ? reverseSweepItem(i) : i)) : []),
    [grouped, reverse],
  );
  const keys = useMemo(() => sweepMetadataKeys(displayed), [displayed]);
  const key = keys.includes(f.key) ? f.key : 'all';
  const values = useMemo(() => sweepMetadataValues(displayed, key), [displayed, key]);
  const effective: SweepFilters = {
    ...f,
    key,
    values: f.values ? f.values.filter((v) => values.includes(v)) : null,
  };
  const shown = useMemo(() => {
    const list = filterSweepItems(displayed, effective);
    const d = sort.dir === 'asc' ? 1 : -1;
    const cmp: Record<string, (a: SweepItem, b: SweepItem) => number> = {
      // the # column: the item number of the Compare tab's items table
      issue: (a, b) =>
        d * ((numbers.get(a.itemId) ?? 0) - (numbers.get(b.itemId) ?? 0)) ||
        d * a.itemId.localeCompare(b.itemId),
      left: (a, b) => d * (a.leftPassCount - b.leftPassCount),
      right: (a, b) => d * (a.rightPassCount - b.rightPassCount),
      move: (a, b) => d * (a.move - b.move),
    };
    return [...list].sort((a, b) =>
      sort.key !== 'default' ? cmp[sort.key]!(a, b) || defaultSweepSort(a, b) : defaultSweepSort(a, b),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayed, f.move, f.outcome, f.q, key, f.values, f.mode, f.only, sort, numbers]);
  // The item in the pane (C-pane): its row is on the page in view, also when J / K step to another page.
  const open = useSweepOpen(shown);
  const [paged, setPaged] = useState<string | null>(null);
  if (open.id !== paged) {
    setPaged(open.id);
    if (open.at >= 0) setPage(Math.floor(open.at / pageSize) + 1);
  }
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize));
  const pager = () =>
    tableRef.current?.querySelector('nav[aria-label="items pagination"]') ?? tableRef.current;
  const pageNow = Math.min(page, pageCount);
  if (!cohorts)
    return (
      <EmptyState
        title="Sweep needs two cohorts"
        body="Open two cohorts of equal size from the Runs page (Cohort button), or compare exactly two models with the same number of runs."
      />
    );
  // round 25: an empty state keeps the section nav, so the Metric picker is at hand, and names the usable metrics
  const empty = (title: string, body: string) => (
    <div className={styles.sweep} data-testid="sweep-view">
      <SweepBar entries={[]} />
      <EmptyState title={title} body={body} action={<MetricChoices />} />
    </div>
  );
  if (!direction)
    return empty(
      `${ctx.metric} declares no direction`,
      `Sweep cannot say which side is better. ${choiceText} Or declare direction="maximize" or "minimize" in its SDK MetricSpec.`,
    );
  if (model.types[ctx.metric] === 'numeric')
    return empty(
      'Sweep needs a pass/fail metric',
      `This metric is numeric; choose a boolean or percentage metric. ${choiceText}`,
    );
  if (!grouped || !grouped.eligibleItems)
    return empty(
      'Nothing to sweep',
      `No aligned items have scored data across all selected runs for this metric. ${choiceText}`,
    );

  const left = reverse ? cohorts.rightLabel : cohorts.leftLabel;
  const right = reverse ? cohorts.leftLabel : cohorts.rightLabel;
  const k = grouped.k;
  const summary = summarizeSweepItems(
    shown,
    grouped.leftRunCount,
    grouped.rightRunCount,
    grouped.reportK,
    direction,
  );
  const noise = summary.noise;
  const estimated = grouped.reportK && grouped.reportK !== k ? grouped.reportK : null;
  const basis = noise?.avgAtK
    ? { label: `Avg@${k}`, stat: noise.avgAtK }
    : noise?.passAtK
      ? { label: `Pass@${estimated ?? k}`, stat: noise.passAtK }
      : null;
  const metricRole =
    ctx.metric !== model.defaultMetric
      ? 'selected metric'
      : model.specs[ctx.metric]?.primary
        ? 'declared primary metric'
        : 'first metric (no primary declared)';
  const only = (v: string, anchor?: Element | null) =>
    setF(
      { only: f.only.includes(v) ? f.only.filter((x) => x !== v) : [v], values: [v], mode: 'include' },
      anchor,
    );
  // Metadata breakdown
  const bk =
    key !== 'all'
      ? key
      : keys.includes('domain')
        ? 'domain'
        : keys.includes('complexity')
          ? 'complexity'
          : (keys[0] ?? '');
  const bvalues = bk ? sweepMetadataValues(shown, bk) : [];
  const brows = bvalues.map((v) => {
    const subset = shown.filter((i) => getMetadataCategoryValues(i.metadata, bk).includes(v));
    return {
      value: v,
      n: subset.length,
      s: summarizeSweepItems(subset, grouped.leftRunCount, grouped.rightRunCount, null, direction),
    };
  });
  // The sides in the order of the table. Reverse sides changes the order, not the letters of the runs.
  const sides: SweepSide[] = [
    { letter: reverse ? 'B' : 'A', label: left, passes: (i) => i.leftPasses },
    { letter: reverse ? 'A' : 'B', label: right, passes: (i) => i.rightPasses },
  ];
  // The filters of the Sweep table: Clear counts each one that narrows it
  const clearCount =
    (f.move !== 'all' ? 1 : 0) +
    (f.outcome !== 'all' ? 1 : 0) +
    (f.q ? 1 : 0) +
    (key !== 'all' ? 1 : 0) +
    (f.only.length ? 1 : 0);
  // D13-A (r26): the run page's and the compare report's note ends the description ("Only the 4 filtered items.")
  const note = (description: string) =>
    withFilterNote(description, filteredItemsNote(shown.length, displayed.length));
  const entries: { id: SweepSectionKey; label: string; count?: number }[] = [
    ...(shown.length
      ? [
          { id: 'metrics' as const, label: 'Cohort metrics' },
          ...(brows.length ? [{ id: 'by' as const, label: `By ${bk}` }] : []),
          { id: 'outcomes' as const, label: 'Outcomes' },
        ]
      : []),
    { id: 'items', label: 'Items', count: shown.length },
  ];
  const stats: StatTile[] = [
    cohortTile({
      key: 'pass_at_k',
      label: estimated ? `Pass@${estimated}` : `Pass@${k}`,
      from: summary.left.passAtK,
      to: summary.right.passAtK,
      delta: summary.deltas.passAtK,
      noise: noise?.passAtK ?? null,
      help: estimated
        ? `pass@${estimated} estimated from all ${k} passes`
        : 'Share of items on which at least one run passes.',
    }),
    cohortTile({
      key: 'avg_at_k',
      label: `Avg@${k}`,
      from: summary.left.avgAtK,
      to: summary.right.avgAtK,
      delta: summary.deltas.avgAtK,
      noise: noise?.avgAtK ?? null,
      help: 'Average score across every execution.',
    }),
    cohortTile({
      key: 'consistency',
      label: 'Consistency',
      from: summary.left.consistency,
      to: summary.right.consistency,
      delta: summary.deltas.consistency,
      noise: noise?.consistency ?? null,
      help: 'Do executions of a cohort agree on pass or fail?',
    }),
    cohortTile({
      key: 'reliability',
      label: 'Reliability',
      from: summary.left.reliability,
      to: summary.right.reliability,
      delta: summary.deltas.reliability,
      noise: null,
      help: 'Share of executions that pass on items a cohort can solve. Not banded: its exclusion rule makes the aggregate nonlinear.',
    }),
    cohortTile({
      key: 'pass_hat_k',
      label: estimated ? `Pass^${estimated}` : `Pass^${k}`,
      from: summary.left.passHatK,
      to: summary.right.passHatK,
      delta: summary.deltas.passHatK,
      noise: noise?.passHatK ?? null,
      help: 'Share of items on which every execution passes.',
    }),
  ];
  // The outcome counts: a count that filters the table is a button over its whole tile (aria-pressed)
  const outcomeDefs: {
    key: string;
    label: string;
    n: number;
    value?: SweepMove | SweepOutcome;
    kind?: 'move' | 'outcome';
    tone?: 'good' | 'bad';
    help: string;
  }[] = [
    {
      key: 'total',
      label: 'Total items',
      n: shown.length,
      help: 'Items in the Sweep table, after its filters.',
    },
    {
      key: 'improved',
      label: 'Improved',
      n: summary.counts.improved,
      value: 'improved',
      kind: 'move',
      tone: 'good',
      help: `Items that pass on more runs of ${right} than of ${left}. Press to show only these items.`,
    },
    {
      key: 'regressed',
      label: 'Regressed',
      n: summary.counts.regressed,
      value: 'regressed',
      kind: 'move',
      tone: 'bad',
      help: `Items that pass on fewer runs of ${right} than of ${left}. Press to show only these items.`,
    },
    {
      key: 'unchanged',
      label: 'Unchanged',
      n: summary.counts.unchanged,
      value: 'unchanged',
      kind: 'move',
      help: `Items that pass on as many runs of ${right} as of ${left}. Press to show only these items.`,
    },
    {
      key: 'fixed',
      label: 'Decisively fixed',
      n: summary.counts.decisivelyFixed,
      value: 'right_sweeps_left',
      kind: 'outcome',
      tone: 'good',
      help: `Items that every run of ${right} passes and every run of ${left} fails. Press to show only these items.`,
    },
    {
      key: 'broken',
      label: 'Decisively broken',
      n: summary.counts.decisivelyBroken,
      value: 'left_sweeps_right',
      kind: 'outcome',
      tone: 'bad',
      help: `Items that every run of ${left} passes and every run of ${right} fails. Press to show only these items.`,
    },
  ];
  const outcomes: StatTile[] = [
    ...outcomeDefs.map(({ key: tk, label, n, value, kind, tone, help }): StatTile => {
      const active = kind === 'move' ? f.move === value : kind === 'outcome' ? f.outcome === value : false;
      return {
        key: tk,
        label,
        help,
        meaning: `${n} ${label.toLowerCase()}`,
        band: n > 0 && tone === 'good' ? 5 : n > 0 && tone === 'bad' ? 1 : undefined,
        value: kind ? (
          <button
            type="button"
            className={styles.tileButton}
            aria-pressed={active}
            aria-label={`${n} ${label}`}
            onClick={(e) =>
              kind === 'move'
                ? setF({ move: active ? 'all' : (value as SweepMove) }, e.currentTarget)
                : setF({ outcome: active ? 'all' : (value as SweepOutcome) }, e.currentTarget)
            }
          >
            {n}
          </button>
        ) : (
          String(n)
        ),
      };
    }),
    {
      key: 'attempts',
      label: 'Avg Δ attempts',
      help: 'Average change in attempts per item.',
      meaning: `Average change in attempts per item: ${summary.counts.avgAttemptsDelta.toFixed(2)}`,
      value: summary.counts.avgAttemptsDelta.toFixed(2),
    },
  ];
  type ByRow = (typeof brows)[number];
  const byColumns: Column<ByRow>[] = [
    {
      id: 'value',
      header: bk,
      label: bk,
      pin: 'start',
      hideable: false,
      sort: { key: 'value', compare: (a, b) => a.value.localeCompare(b.value) },
      cell: (r) => (
        <button
          type="button"
          className={styles.link}
          aria-pressed={f.key === bk && !!f.values?.includes(r.value)}
          onClick={(e) =>
            f.key === bk && f.values?.length === 1 && f.values[0] === r.value
              ? sweepKeySupportsOnly(displayed, bk) && !f.only.includes(r.value)
                ? only(r.value, e.currentTarget)
                : setF({ key: 'all', values: null, only: [] }, e.currentTarget)
              : setF({ key: bk, values: [r.value], only: [], mode: 'include' }, e.currentTarget)
          }
        >
          {r.value}
        </button>
      ),
    },
    {
      id: 'n',
      header: 'N',
      label: 'Items',
      align: 'center',
      mono: true,
      sort: { key: 'n', first: 'desc', compare: (a, b) => a.n - b.n },
      cell: (r) => r.n,
    },
    ...(
      [
        ['passAtK', `Pass@${k}`],
        ['avgAtK', `Avg@${k}`],
        ['consistency', 'Consistency'],
        ['reliability', 'Reliability'],
        ['passHatK', `Pass^${k}`],
      ] as const
    ).map(([m, label]): Column<ByRow> => ({
      id: m,
      header: label,
      label,
      align: 'center',
      flex: true,
      sort: {
        key: m,
        first: 'desc',
        compare: (a, b) => byValue(a.s.right[m] as number | null, b.s.right[m] as number | null),
      },
      cell: (r) => (
        <ByCell
          from={r.s.left[m] as number | null}
          to={r.s.right[m] as number | null}
          delta={r.s.deltas[m] ?? 0}
          // C161: a change is coloured only beyond this row's own noise band. Reliability has no band.
          band={m === 'reliability' ? null : (r.s.noise?.[m] ?? null)}
          // Avg@k is the metric's own value: on a minimize metric a drop is the improvement.
          good={breakdownDeltaGood(m, r.s.deltas[m] ?? 0, direction)}
        />
      ),
    })),
  ];
  const metaOf = (item: SweepItem) =>
    ['domain', 'complexity'].flatMap((m) => getMetadataCategoryValues(item.metadata, m)).slice(0, 4);
  const hasMeta = shown.some((i) => metaOf(i).length > 0);
  const inputOf = (id: string): unknown => {
    for (const r of model.runs) {
      const row = r.byItem.get(id);
      const raw = row?.input_full ?? row?.input ?? row?.input_preview;
      if (raw !== undefined && raw !== null && raw !== '') return raw;
    }
    return '';
  };
  const itemColumns: Column<SweepItem>[] = [
    {
      id: 'index',
      header: '#',
      hint: 'Item number',
      type: 'number',
      width: 64,
      hideable: false,
      priority: 1,
      cardTitle: true,
      sort: { key: 'issue', first: 'asc' },
      cell: (it) => (
        <span data-part="item-index" title={`ID: ${it.itemId}`}>
          #{numbers.get(it.itemId) ?? ''}
        </span>
      ),
    },
    {
      id: 'input',
      header: 'Input',
      flex: true,
      minWidth: 220,
      wrap: true,
      hideable: false,
      priority: 1,
      cell: (it) => {
        // the Compare tab's Input cell: the prompt of the item; with no input, its id
        const raw = inputOf(it.itemId);
        const text = promptPreview(raw) || it.itemId;
        return (
          <span
            data-part="item-title"
            title={typeof raw === 'string' ? raw : JSON.stringify(raw)}
            {...textDirAttrs(text)}
          >
            {text}
          </span>
        );
      },
      secondary: (it) =>
        promptPreview(inputOf(it.itemId)) ? (
          <span className={styles.itemId} data-part="item-id">
            {it.itemId}
          </span>
        ) : null,
    },
    ...(hasMeta
      ? [
          {
            id: 'metadata',
            header: 'Metadata',
            priority: 2,
            cell: (it: SweepItem) =>
              metaOf(it).map((v) => (
                <span key={v} className={styles.metaBadge} data-k={v.toLowerCase()}>
                  <Icon name="diamond" size={12} className={styles.keyMark} />
                  {v}
                </span>
              )),
          } satisfies Column<SweepItem>,
        ]
      : []),
    {
      id: 'left',
      header: left,
      label: left,
      priority: 2,
      sort: { key: 'left', first: 'desc' },
      cell: (it) => <PassTrack passes={it.leftPasses} />,
    },
    {
      id: 'right',
      header: right,
      label: right,
      priority: 2,
      sort: { key: 'right', first: 'desc' },
      cell: (it) => <PassTrack passes={it.rightPasses} />,
    },
    {
      id: 'move',
      header: 'Move',
      align: 'center',
      priority: 2,
      sort: { key: 'move', first: 'desc' },
      cell: (it) => (
        <span className={styles.move} data-tone={it.move > 0 ? 'up' : it.move < 0 ? 'down' : 'flat'}>
          {it.move > 0 ? `▲ +${it.move}` : it.move < 0 ? `▼ −${Math.abs(it.move)}` : '– 0'}
        </span>
      ),
    },
  ];
  return (
    <div className={styles.sweep} data-testid="sweep-view">
      <SweepBar
        entries={entries}
        reverse={reverse}
        onReverse={() => setFromBar({ reverse: !reverse })}
        clearCount={clearCount}
        onClear={() => setFromBar({ ...DEFAULT_SWEEP_FILTERS })}
      />
      <div data-part="report">
        {shown.length ? (
          <>
            <ReportSection
              id={sweepDomId('metrics')}
              part="sweep-section-metrics"
              title="Cohort metrics"
              description={note(
                `${left} vs ${right} across ${k} runs per cohort, on ${ctx.metric}. A change is coloured only beyond its 95% noise band.`,
              )}
            >
              <div className={styles.stack}>
                {basis ? (
                  <div
                    className={styles.verdict}
                    data-verdict={basis.stat.verdict}
                    data-part="sweep-verdict"
                    role="status"
                  >
                    {basis.stat.verdict === 'improved' ? (
                      <StateTag tone="success">Improved</StateTag>
                    ) : basis.stat.verdict === 'regressed' ? (
                      <StateTag tone="danger">Regressed</StateTag>
                    ) : (
                      <StateTag tone="neutral">Within noise</StateTag>
                    )}
                    <div>
                      <Text variant="md" weight={650} data-part="sweep-verdict-title">
                        {basis.label} {signed(basis.stat.delta)} {'—'}{' '}
                        {basis.stat.verdict === 'within_noise'
                          ? 'not distinguishable from run luck'
                          : 'beyond noise'}
                      </Text>
                      <Text variant="sm" tone="muted" as="p" className={styles.verdictSub}>
                        {ctx.metric} {'·'} {metricDirectionLabel(direction).toLowerCase()} {'·'}{' '}
                        {basis.stat.few
                          ? FEW_ITEMS
                          : `noise ±${(basis.stat.halfWidth * 100).toFixed(1)} pts at 95%`}{' '}
                        {'·'}{' '}
                        {basis.stat.pValue < 0.001 ? 'p < 0.001' : `p = ${basis.stat.pValue.toFixed(3)}`}{' '}
                        {'·'} {basis.stat.items} paired items {'·'} {metricRole} {'—'} other metrics below are
                        context
                      </Text>
                    </div>
                  </div>
                ) : null}
                <StatTiles items={stats} aria-label="Cohort metrics" />
              </div>
            </ReportSection>

            {brows.length ? (
              <ReportSection
                id={sweepDomId('by')}
                part="sweep-section-by"
                title={`Cohort metrics by ${bk}`}
                description={note(
                  `Each ${bk} value: ${left} → ${right}, then the change. Press a value to filter the items; press it again for the items with only that value.`,
                )}
              >
                <div className={styles.tableCard} data-part="sweep-by-table">
                  <DataTable<ByRow>
                    aria-label={`Cohort metrics by ${bk}`}
                    columns={byColumns}
                    rows={brows}
                    rowKey={(r) => r.value}
                    rowProps={(r) => ({
                      'data-active': f.key === bk && f.values?.includes(r.value) ? '' : undefined,
                    })}
                    density="compact"
                    densityLocked
                    columnMenu={false}
                    stripe="report"
                    hoverEdge
                    variant="embedded"
                    stickyHeader={false}
                    responsive="scroll"
                  />
                </div>
              </ReportSection>
            ) : null}

            <ReportSection
              id={sweepDomId('outcomes')}
              part="sweep-section-outcomes"
              title="Outcome summary"
              description={note(
                `How each item moved from ${left} to ${right}. Press a count to filter the items.`,
              )}
            >
              <div className={styles.outcomeTiles} data-part="sweep-outcome-cards">
                <StatTiles items={outcomes} aria-label="Outcome summary" oneRowFrom={1600} />
              </div>
            </ReportSection>
          </>
        ) : null}

        <ReportSection
          id={sweepDomId('items')}
          part="sweep-item-table"
          title="Items"
          description="Every swept item: the passes of each cohort side and the move between them. Filters apply to the table and to every section above."
        >
          <div className={styles.toolbar}>
            <div className={styles.filters} role="group" aria-label="Sweep filters" data-part="sweep-filters">
              <Select
                label="Move"
                value={f.move}
                onChange={(v) => v && setF({ move: String(v) as SweepMove })}
                items={[
                  { key: 'all', label: 'All items' },
                  { key: 'improved', label: 'Improved' },
                  { key: 'regressed', label: 'Regressed' },
                  { key: 'unchanged', label: 'Unchanged' },
                ]}
                width={150}
              />
              <Select
                label="Outcome"
                value={f.outcome}
                onChange={(v) => v && setF({ outcome: String(v) as SweepOutcome })}
                items={[
                  { key: 'all', label: 'All outcomes' },
                  { key: 'left_sweeps_right', label: `${left} sweeps ${right}` },
                  { key: 'right_sweeps_left', label: `${right} sweeps ${left}` },
                  { key: 'both_pass', label: 'Both pass' },
                  { key: 'both_fail', label: 'Both fail' },
                  { key: 'mixed', label: 'Mixed' },
                ]}
                width={200}
              />
              <SearchField
                label="Search sweep items"
                placeholder="Search sweep items"
                value={f.q}
                onChange={(q) => setF({ q })}
                onClear={() => setF({ q: '' })}
                width="var(--search-width)"
              />
              <Select
                label="Metadata"
                value={key}
                onChange={(v) => v && setF({ key: String(v), values: null, only: [], mode: 'include' })}
                items={[{ key: 'all', label: 'All categories' }, ...keys.map((x) => ({ key: x, label: x }))]}
                width={170}
              />
              <MultiSelect
                label="Values"
                items={values.map((v) => ({ key: v, label: v }))}
                value={new Set(f.values ?? values)}
                isDisabled={key === 'all'}
                onChange={(set) =>
                  setF({ values: set.size >= values.length ? null : Array.from(set).map(String), only: [] })
                }
                onlyAction
                selectAll
              />
              <Checkbox
                isSelected={f.only.length > 0}
                isDisabled={key === 'all' || !sweepKeySupportsOnly(displayed, key) || !f.values?.length}
                onChange={(on) => setF({ only: on && f.values ? f.values : [] })}
              >
                Exclusive only
              </Checkbox>
              {/* C217: say why Values and Exclusive only are off */}
              {key === 'all' || !sweepKeySupportsOnly(displayed, key) ? (
                <Text variant="sm" tone="muted" data-part="sweep-filter-hint">
                  {key === 'all'
                    ? 'Pick a metadata key to filter by its values.'
                    : 'Exclusive only needs items that carry one value of this key.'}
                </Text>
              ) : null}
            </div>
            {/* the Compare tab's item count (ItemsToolbar) */}
            <Text variant="sm" tone="muted" role="status" data-part="items-count" className={styles.count}>
              {shown.length} of {displayed.length} items
            </Text>
          </div>
          {shown.length === 0 ? (
            <EmptyState
              compact
              title="No items match these filters"
              action={
                <Button variant="neutral" onPress={() => setF({ ...DEFAULT_SWEEP_FILTERS })}>
                  Reset sweep filters
                </Button>
              }
            />
          ) : (
            // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- keys of a focused row: Space, Escape (as the Compare tab's items)
            <div
              ref={tableRef}
              className={styles.tableCard}
              data-part="sweep-items-table"
              onKeyDown={(e) => {
                const tr = e.target as HTMLElement;
                if (e.defaultPrevented || tr.tagName !== 'TR') return;
                const id = tr.dataset.itemId;
                if (!id) return;
                if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  // the row opens its item as a button does: Space as well as Enter
                  e.preventDefault();
                  ui.toggleExpanded(id);
                  return;
                }
                // Escape with focus on an open item's row closes the item; focus stays on the row
                if (e.key !== 'Escape' || !ui.expanded.has(id)) return;
                e.preventDefault();
                ui.toggleExpanded(id);
              }}
            >
              <DataTable<SweepItem>
                aria-label="Sweep items"
                columns={itemColumns}
                rows={shown.slice((pageNow - 1) * pageSize, pageNow * pageSize)}
                rowKey={(it) => it.itemId}
                density="regular"
                densityLocked
                columnMenu={false}
                stripe="report"
                hoverEdge
                variant="embedded"
                stickyHeader={false}
                // the Compare tab's items table: cards on a phone
                responsive="cards"
                sort={sort.key === 'default' ? null : { key: sort.key, direction: sort.dir }}
                onSortChange={(s) =>
                  setSort(
                    s ? { key: s.key as typeof sort.key, dir: s.direction } : { key: 'default', dir: 'desc' },
                  )
                }
                // the row opens its item in the pane at the side; the same row closes it (as the Compare tab)
                onRowOpen={(it) => ui.toggleExpanded(it.itemId)}
                rowOpenNow
                activeKey={open.id}
                rowProps={(it) => ({
                  id: sweepRowId(it.itemId),
                  'data-part': 'sweep-item-row',
                  'data-item-id': it.itemId,
                  'data-outcome': sweepOutcomeOf(it),
                  'data-open': open.id === it.itemId ? '' : undefined,
                })}
              >
                {shown.length > SWEEP_PAGE ? (
                  <DataTable.Footer
                    pagination={{
                      total: shown.length,
                      page: pageNow,
                      pageSize,
                      noun: 'items',
                      pageSizeOptions: SWEEP_PAGE_SIZES,
                      // Pagination holds the pager for a page change itself; a page size change is held here
                      onPageChange: setPage,
                      onPageSizeChange: (n) =>
                        keepInPlace(pager(), () => {
                          // keep the first row of the page in view
                          setPage(Math.floor(((pageNow - 1) * pageSize) / n) + 1);
                          setPageSize(n);
                        }),
                      scrollTarget: tableRef,
                    }}
                  />
                ) : null}
              </DataTable>
            </div>
          )}
        </ReportSection>
      </div>
      <SweepPaneHost items={shown} sides={sides} />
    </div>
  );
}

/** Ascending compare; a missing value sorts after every number (AveragesMatrix `byValue`). */
function byValue(x: number | null, y: number | null): number {
  if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
  return x - y;
}

/**
 * A cell of the breakdown table: from → to, then the change as text (the Categories table's recipe, DESIGN_LANGUAGE
 * §3.8): ▲ or ▼ in the verdict colour beyond this row's 95% noise band; within it, no mark and the muted colour.
 */
function ByCell({
  from,
  to,
  delta,
  band,
  good,
}: {
  from: number | null;
  to: number | null;
  delta: number;
  band: NoiseStat | null;
  good: number;
}): ReactNode {
  const beyond = !!band && band.verdict !== 'within_noise';
  const mark = changeMark(delta, beyond);
  const tone = beyond && good > 0 ? 'up' : beyond && good < 0 ? 'down' : 'flat';
  const note = band?.few
    ? fewItemsTitle(band.items)
    : band
      ? `${beyond ? 'Beyond' : 'Within'} this row's 95% noise band ±${(band.halfWidth * 100).toFixed(1)}`
      : 'No noise band for this measure';
  return (
    <span className={styles.byCell}>
      <span className={styles.byValue}>
        <span className={styles.byFrom}>
          {pct(from, 0)} <span aria-hidden>{'→'}</span>
        </span>{' '}
        {pct(to, 0)}
      </span>
      <span
        className={styles.change}
        data-tone={tone}
        data-part="sweep-domain-delta"
        data-beyond={beyond ? '' : undefined}
        title={note}
      >
        {mark ? <span aria-hidden="true">{mark} </span> : null}
        {signed(delta)}
        <span className={styles.srOnly}>, {note}</span>
      </span>
    </span>
  );
}

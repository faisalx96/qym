/**
 * Per-run averages (r19, owner: "ugly and not the right and best layout"): the run page's By pass table (PassTable)
 * with one row per compared run or pass and one column per measure: every metric, Avg latency, Median latency, Errors
 * and Items, as on the run page; the trace statistics are their own section (TraceStats.tsx). Heads are centred
 * over centred values; the run column is frozen and left-aligned, one line, a long name ends in an ellipsis with the
 * full name in its title. A row that is not the baseline carries, on the same line as each value,
 * its change against the baseline (coloured only outside the 95% noise band, the band in the title) and the improved /
 * regressed count buttons that filter the items. The table fills the section and scrolls sideways inside its card.
 *
 * r26 (owner D2-A): a change carries its noise mark: ▲ or ▼ in the verdict colour beyond the 95% noise band, a grey ≈
 * within it, the band (±N) after it in muted text. r26 (owner D6-A): a cohort compare opens with two side rows (side
 * A, side B, the side averages; side B's change against side A is the Sweep's, same function and numbers); the runs
 * of each side are child rows, each against the side A average (lib/cohortAverages). Other compares keep the flat
 * table.
 *
 * r27: one noise method, item by item (lib/noise `pairedChange`, S6), with one "too few items" rule (`bandOverScale`);
 * the latency change carries the same mark, lower is better (S7); the cohort rows carry count buttons that filter
 * against side A (S8); the baseline's side is side A (S9, hooks/useCompareController). The table is flat (owner:
 * "floaty"): one rounded head band, rounded striped rows, each cohort side a group under its own head row, the
 * groups apart by space, not by lines.
 *
 * r28 (owner: the second metric column cut at the scroller edge): a table wider than its scroller turns compact (two
 * lines per measure cell, narrower columns; lib/averagesDensity) before it scrolls sideways.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  formatLatency,
  formatMetricValue,
  metricBand,
  metricDirectionLabel,
  type MetricDirection,
} from '@/lib/metrics';
import { DataTable, Icon, isBareRunId, ScoreValue, type Column } from '@/ui';
import { headerMinWidth } from '@/ui/DataTable/model';
import { useCompare } from '../../CompareContext';
import {
  averagesDensity,
  lineTableWidth,
  measureMinWidth,
  type AveragesDensity,
  type MeasureKind,
} from '../../lib/averagesDensity';
import { formatBand, formatDelta, latencyChange } from '../../lib/baseline';
import type { BaselineStats, DeltaKind, MetricColumn } from '../../lib/baseline';
import { columnItemLatencies } from '../../lib/breakdown';
import { buildCohortRows, cohortSides, sideColumn, sideKey, type SideInfo } from '../../lib/cohortAverages';
import { columnName } from '../../lib/columnName';
import { columnNoun, columnRunHref, comparesPasses, errorsLabel } from '../../lib/labels';
import type { CompareModel } from '../../lib/model';
import { bandOverScale, changeGlyph, FEW_ITEMS, fewItemsTitle, noiseWord } from '../../lib/noise';
import { buildColumnRows, type ColumnRow } from '../../lib/panelData';
import { scopedOrAll } from '../../lib/sectionScope';
import { CountButtons } from '../common';
import { BaselineTag, RunLetter, useRunMark } from '../RunTag';
import { keepSectionInPlace, scrollToSection } from '../sectionIds';
import styles from './AveragesMatrix.module.css';
import linkStyles from '../RunLink.module.css';

/** A row of the table: a compared run or pass, or (cohort) a side with its runs as children. */
type AvgRow = ColumnRow & { side?: SideInfo | null; children?: AvgRow[] };

/** What a change compares with, in the title and the screen-reader text. */
const AGAINST = { baseline: 'baseline', side: 'side A', run: 'the side A average' } as const;

/** The two sides of a cohort compare whose table opens with side rows; null for the flat table (lib/cohortAverages). */
export function useAveragesSides(): [SideInfo, SideInfo] | null {
  const { model, columns, cohorts } = useCompare();
  return useMemo(
    () => (model.unpaired ? null : cohortSides(model, columns, cohorts ?? null)),
    [model, columns, cohorts],
  );
}

/** The section's description: what each change compares with and how its mark reads (r26, D2-A and D6-A). */
export function averagesDescription(one: string, cohort: boolean): string {
  const marks = '▲ or ▼ beyond the 95% noise band, ≈ grey within it; ± is the band.';
  return cohort
    ? `Side B against side A, and each ${one} against the side A average: ${marks} Press a count to filter the items.`
    : `Each ${one} against the baseline: ${marks} Press a count to filter the items.`;
}

/** The middle of the sorted values (the mean of the two middle ones for an even count); null when empty. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Median item latency and the item count of one column, over the aligned items. */
function columnExtras(model: CompareModel, col: MetricColumn, ids: ReadonlySet<string>) {
  const lat: number[] = [];
  columnItemLatencies(model, col).forEach((v, id) => {
    if (ids.has(id)) lat.push(v);
  });
  const items = new Set<string>();
  for (const ri of col.runIdxs)
    for (const id of model.runs[ri]?.byItem.keys() ?? []) if (ids.has(id)) items.add(id);
  return { median: median(lat), items: items.size };
}

/** Ascending compare; a missing value sorts after every number. */
export function byValue(x: number | null, y: number | null): number {
  if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
  return x - y;
}

/**
 * The run cell: the letter tile, the name on one line (an ellipsis, the full name in the title), the Baseline tag.
 * Round 25: with `href` the name is a link to the run page (the run cards' quiet entity link).
 */
export function RunCell({
  index,
  name,
  title,
  baseline,
  href,
  child,
}: {
  index: number;
  name: string;
  title: string;
  baseline: boolean;
  href?: string | null;
  /** A run under its side row (cohort): indented one step. */
  child?: boolean;
}) {
  const mark = useRunMark(index);
  const id = isBareRunId(name) ? '' : undefined;
  return (
    <span className={styles.run} data-part="averages-run" data-child={child ? '' : undefined} {...mark}>
      <RunLetter index={index} />
      {href ? (
        <Link
          to={href}
          className={`${styles.runName} ${linkStyles.entityLink}`}
          data-id={id}
          data-part="run-link"
          data-link="name"
          title={title}
        >
          {name}
        </Link>
      ) : (
        <span className={styles.runName} data-id={id} title={title}>
          {name}
        </span>
      )}
      {baseline ? <BaselineTag /> : null}
    </span>
  );
}

/** The run page of a column of one run or pass (`?pass=N` for a pass); null for a column that pools several runs. */
export function columnHref(model: CompareModel, runIdxs: readonly number[]): string | null {
  const run = runIdxs.length === 1 ? model.runs[runIdxs[0]!] : undefined;
  return run ? columnRunHref(run.base, run.run.project?.slug, run.pass) : null;
}

/**
 * The change on the value's line (r26, owner D2-A): ▲ or ▼ in the verdict colour beyond the 95% noise band, a grey ≈
 * within it, then the band (±N) in muted text. A band at least the metric's full scale shows the grey ≈ and "too few
 * items" in its place; with no band at all it is the plain change, no mark.
 */
export function Change({
  stats,
  type,
  metric,
  against = AGAINST.baseline,
  format,
}: {
  stats: BaselineStats;
  type: string;
  metric: string;
  against?: string;
  /** r27 (S7): the latency change's own words ('12% slower') and band (±N%); a metric uses its type's format. */
  format?: { text: (mean: number) => string; band: (halfWidth: number) => string };
}) {
  if (stats.mean === null) return null;
  // r27: an interval at least the scale (a metric's 0–100, a numeric measure's item spread) is no band: a grey ≈ and
  // "too few items" in its place
  const few = stats.halfWidth !== null && bandOverScale(stats.halfWidth, type, stats.span ?? null);
  const band =
    stats.halfWidth !== null && !few
      ? (format?.band ?? ((hw: number) => formatBand(hw, type)))(stats.halfWidth)
      : null;
  const verdict = band ? (stats.verdict ?? 'within_noise') : 'within_noise';
  const beyond = band !== null && verdict !== 'within_noise';
  const text = format ? format.text(stats.mean) : formatDelta(stats.mean, type);
  // the arrow and the colour say which way; the screen reader hears the verdict word before the noise word
  const word = few
    ? fewItemsTitle(stats.paired)
    : `${beyond && verdict !== 'changed' ? `${verdict}, ` : ''}${noiseWord(beyond, band)}`;
  const p = stats.pValue !== null ? `, p=${stats.pValue.toFixed(3)}` : '';
  const title =
    `${metric}: ${text} vs ${against} over ${stats.paired} paired items, ` +
    (band ? `${beyond ? 'beyond' : 'within'} noise (95% band ${band}${p})` : word);
  return (
    <span
      className={styles.change}
      data-part="averages-delta"
      data-verdict={verdict}
      data-mark={band ? (beyond ? 'beyond' : 'within') : few ? 'few' : undefined}
      title={title}
    >
      {band || few ? (
        <span className={styles.mark} aria-hidden>
          {changeGlyph(stats.mean, beyond)}
        </span>
      ) : null}
      {text}
      {band ? (
        <span className={styles.band} aria-hidden>
          {band}
        </span>
      ) : few ? (
        <span
          className={styles.band}
          data-part="averages-few"
          title={fewItemsTitle(stats.paired)}
          aria-hidden
        >
          {FEW_ITEMS}
        </span>
      ) : null}
      <span className={styles.srOnly}>
        {' '}
        vs {against}, {word}
      </span>
    </span>
  );
}

/** The latency band as a share of the reference's average latency: '±4%', '±0.6%' under 10%. */
export function latencyBand(halfWidth: number, base: number): string {
  const pct = (halfWidth / base) * 100;
  return `±${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}%`;
}

/** A latency head: the bolt icon and the label, on the text baseline of the other heads (r27). */
function IconHead({ label }: { label: string }) {
  return (
    <span className={styles.iconHead}>
      <Icon name="zap" size={12} />
      {label}
    </span>
  );
}

/** A side row's name cell (cohort): the side letter on its first run's colour, the side name, its run count. */
function SideCell({ side, noun, plural }: { side: SideInfo; noun: string; plural: string }) {
  const n = side.columns.length;
  return (
    <span className={styles.run} data-part="averages-side" data-side={side.letter}>
      <RunLetter index={side.index} letter={side.letter} />
      <span className={styles.runName} title={`Side ${side.letter}: ${side.label}`}>
        {side.label}
      </span>
      <span className={styles.sideCount}>
        {n} {n === 1 ? noun : plural}
      </span>
    </span>
  );
}

export function AveragesMatrix() {
  const { model, columns, baseline, ctx, c, sectionIds } = useCompare();
  // C058: unpaired runs show their averages side by side, with no change, band or counts
  const unpaired = !!model.unpaired;
  // D13-A (r26, replaces C011): the averages follow the Items filter, all but their own count filter (lib/sectionScope)
  const scoped = sectionIds?.averages ?? model.itemIds;
  const ids = useMemo(() => new Set(scopedOrAll(scoped, model.itemIds)), [scoped, model.itemIds]);
  // r26 (D6-A): a cohort opens with its side rows; every change then compares with side A
  const sides = useAveragesSides();
  const cohort = sides !== null;
  const rows = useMemo<AvgRow[]>(
    () =>
      sides
        ? buildCohortRows(model, sides, ids, c.view.thresholds)
        : buildColumnRows(model, columns, baseline, ids, c.view.thresholds),
    [model, sides, columns, baseline, ids, c.view.thresholds],
  );
  const extras = useMemo(
    () =>
      new Map(
        [...columns, ...(sides ?? []).map(sideColumn)].map((col) => [col.key, columnExtras(model, col, ids)]),
      ),
    [model, columns, sides, ids],
  );
  const [open, setOpen] = useState<Set<string | number>>(() => new Set([sideKey('A'), sideKey('B')]));
  const active = c.view.filters.baseline;
  const toggle = (colKey: string, metric: string, kind: DeltaKind) => {
    const same = active && active.columnKey === colKey && active.kind === kind && active.metric === metric;
    const change = () =>
      c.setView({
        metric,
        filters: {
          ...c.view.filters,
          // a cohort row counts against side A (lib/filters resolves the side keys)
          baseline: same
            ? null
            : { metric, columnKey: colKey, baselineKey: cohort ? sideKey('A') : baseline.key, kind },
        },
      });
    // Setting a filter travels to Items; clearing one stays here, so hold the pressed cell.
    if (same) keepSectionInPlace('averages', change);
    else {
      change();
      scrollToSection('items');
    }
  };
  const passes = comparesPasses(model.runs);
  const noun = columnNoun(passes);
  const tableLabel = `Per-${noun} averages`;
  // the page metric first, as on the run page
  const metrics = [ctx.metric, ...model.metrics.filter((m) => m !== ctx.metric)].filter((m) =>
    model.metrics.includes(m),
  );
  const plural = columnNoun(passes, true);
  // the reference row has no change: the baseline, or side A in a cohort
  const isBase = (r: AvgRow) =>
    !unpaired && (cohort ? r.side?.letter === 'A' : r.column.key === baseline.key);
  const againstOf = (r: AvgRow) => (!cohort ? AGAINST.baseline : r.side ? AGAINST.side : AGAINST.run);
  // a cohort keeps side A first, so its rows do not sort
  const sortable = <T,>(sort: T): T | undefined => (cohort ? undefined : sort);
  const changeHint = cohort
    ? 'Side B: the change against side A; a run: the change against the side A average.'
    : 'The change is against the baseline.';

  // r28: what each metric column holds at its widest: 'too few items' is wider than a band, and two count buttons are
  // wider than one
  const kindOf = (m: string): MeasureKind => {
    const type = model.types[m] ?? 'score';
    const deltas = rows.flatMap((r) => [r, ...(r.children ?? [])]).map((r) => r.metrics[m]?.delta ?? null);
    if (deltas.some((d) => !!d && d.halfWidth !== null && bandOverScale(d.halfWidth, type, d.span ?? null)))
      return 'few';
    return deltas.some((d) => !!d && d.counts.improved > 0 && d.counts.regressed > 0) ? 'both' : 'one';
  };
  const kinds = metrics.map(kindOf);
  // r28: a table wider than its scroller turns compact (two lines per measure cell) before it scrolls sideways. The
  // single-line width is measured once, while the single-line table overflows, and kept for this content; the
  // compact table only compares the scroller with it (lib/averagesDensity), so the layout cannot oscillate.
  const contentKey = [cohort, unpaired, rows.length, ...metrics, ...kinds].join('\u0001');
  const cardRef = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<number | null>(null);
  const [lineWidth, setLineWidth] = useState<{ key: string; width: number } | null>(null);
  const density = averagesDensity(host, lineWidth?.key === contentKey ? lineWidth.width : null);
  const compact = density === 'compact';
  const minOf = (kind: MeasureKind, d: AveragesDensity = density) =>
    unpaired ? undefined : measureMinWidth(kind, d);
  /** One cell: test hooks, the measure on the row's centre axis. */
  const cellOf = (r: AvgRow, row: string, kind: string, body: ReactNode, split = false) => (
    <span
      className={styles.cell}
      data-split={split ? '' : undefined}
      data-part="averages-cell"
      data-testid="average-cell"
      data-row={row}
      data-column={r.column.key}
      data-kind={kind}
    >
      {body}
    </span>
  );

  const metricColumn = (m: string, i: number): Column<AvgRow> => {
    const type = model.types[m] ?? 'score';
    const dir = (model.directions[m] ?? null) as MetricDirection;
    return {
      id: `metric:${m}`,
      header: m,
      label: m,
      hint: unpaired ? metricDirectionLabel(dir) : `${metricDirectionLabel(dir)}. ${changeHint}`,
      // r27: head and value start at one x in every row and at every width (the value in a fixed slot, then the
      // change, then the counts); a wide column leaves its extra room at the end
      align: 'start',
      flex: true,
      // r27: room for the value, the change with its band and the count buttons (a cohort row has them too); r28: in
      // the compact layout, room for the wider of its two lines (lib/averagesDensity)
      minWidth: minOf(kinds[i]!),
      sort: sortable({
        key: `metric:${m}`,
        first: 'desc',
        compare: (a: AvgRow, b: AvgRow) => byValue(a.metrics[m]!.mean, b.metrics[m]!.mean),
      }),
      cell: (r) => {
        const cell = r.metrics[m]!;
        // C201: a metric the run did not score is a muted dash, with no change and no count buttons
        if (cell.mean === null)
          return cellOf(
            r,
            `m:${m}`,
            'metric',
            <span className={styles.none} data-part="averages-not-scored" title="Not scored">
              —
            </span>,
          );
        // ...and a value with no baseline score to pair with stands alone
        const delta = !isBase(r) && !unpaired && cell.delta && cell.delta.paired > 0 ? cell.delta : null;
        return cellOf(
          r,
          `m:${m}`,
          'metric',
          <>
            <span
              className={styles.value}
              data-part="averages-value"
              data-band={metricBand(cell.mean, type, dir) ?? undefined}
            >
              <ScoreValue
                value={cell.mean}
                type={type as 'score'}
                direction={dir}
                digits={1}
                variant="plain"
                text={formatMetricValue(cell.mean, type, 1)}
              />
            </span>
            {unpaired ? null : (
              <span className={styles.after}>
                {delta ? (
                  <>
                    <Change stats={delta} type={type} metric={m} against={againstOf(r)} />
                    {/* the count buttons filter the items against the row's reference (r27, S8: the cohort rows too) */}
                    <CountButtons
                      stats={delta}
                      direction={dir}
                      label={m}
                      active={
                        active && active.columnKey === r.column.key && active.metric === m
                          ? (active.kind as DeltaKind)
                          : null
                      }
                      onToggle={(k) => toggle(r.column.key, m, k)}
                      against={againstOf(r)}
                    />
                  </>
                ) : null}
              </span>
            )}
          </>,
          !unpaired,
        );
      },
    };
  };

  const tableColumns: Column<AvgRow>[] = [
    {
      id: 'run',
      header: cohort ? 'Side / run' : noun === 'pass' ? 'Pass' : 'Run',
      label: cohort ? 'Side / run' : noun === 'pass' ? 'Pass' : 'Run',
      pin: 'start',
      hideable: false,
      // a long name or id ends in an ellipsis (its title has it whole), so the measures keep the room
      maxWidth: 320,
      cell: (r) =>
        r.side ? (
          <SideCell side={r.side} noun={noun} plural={plural} />
        ) : (
          <RunCell
            index={r.column.runIdxs[0] ?? 0}
            name={columnName(model, r.column)}
            title={r.column.title}
            // a cohort has no baseline run: side A is the reference, named by its side row
            baseline={!cohort && isBase(r)}
            href={columnHref(model, r.column.runIdxs)}
            child={cohort}
          />
        ),
    },
    ...metrics.map(metricColumn),
    {
      id: 'latency',
      header: <IconHead label="Avg latency" />,
      label: 'Avg latency',
      // r27: as a metric column, the head and the value start at one x
      align: 'start',
      flex: true,
      // r27: the change now carries a mark and a band ('≈ 10% faster ±10%')
      minWidth: minOf('latency'),
      sort: sortable({
        key: 'latency',
        first: 'desc',
        compare: (a: AvgRow, b: AvgRow) => byValue(a.latency, b.latency),
      }),
      cell: (r) => {
        // r27 (owner S7): the latency change carries the same noise mark as a metric (paired item latencies, lower
        // is better), in its own words: '12% slower', the band as a share of the reference's average latency
        const base = r.latencyBase;
        const change =
          !isBase(r) && !unpaired && base && r.latencyDelta && r.latencyDelta.paired > 0
            ? r.latencyDelta
            : null;
        return cellOf(
          r,
          'latency',
          'latency',
          <>
            <span className={styles.value} data-part="averages-value">
              {r.latency === null ? '—' : formatLatency(r.latency)}
            </span>
            {unpaired ? null : (
              <span className={styles.after}>
                {change && base ? (
                  <Change
                    stats={change}
                    type="numeric"
                    metric="Avg latency"
                    against={againstOf(r)}
                    format={{
                      text: (mean) => latencyChange(mean / base).text,
                      band: (hw) => latencyBand(hw, base),
                    }}
                  />
                ) : null}
              </span>
            )}
          </>,
          !unpaired,
        );
      },
    },
    {
      id: 'median',
      header: <IconHead label="Median latency" />,
      label: 'Median latency',
      hint: 'The middle item latency of the run over the compared items.',
      // r27: a latency column, as Avg latency: the head and the value start at one x
      align: 'start',
      mono: true,
      sort: sortable({
        key: 'median',
        first: 'desc',
        compare: (a: AvgRow, b: AvgRow) =>
          byValue(extras.get(a.column.key)!.median, extras.get(b.column.key)!.median),
      }),
      cell: (r) => {
        const v = extras.get(r.column.key)?.median ?? null;
        return v === null ? <span className={styles.none}>—</span> : formatLatency(v);
      },
    },
    {
      id: 'errors',
      header: 'Errors',
      label: 'Errors',
      align: 'center',
      mono: true,
      sort: sortable({
        key: 'errors',
        first: 'desc',
        compare: (a: AvgRow, b: AvgRow) => a.taskErrors + a.metricErrors - (b.taskErrors + b.metricErrors),
      }),
      cell: (r) => {
        const n = r.taskErrors + r.metricErrors;
        return cellOf(
          r,
          'errors',
          'errors',
          <span
            className={styles.errors}
            data-tone={n ? 'danger' : undefined}
            title={errorsLabel(r.taskErrors, r.metricErrors)}
          >
            {n}
            {n ? <span className={styles.srOnly}> ({errorsLabel(r.taskErrors, r.metricErrors)})</span> : null}
          </span>,
        );
      },
    },
    {
      id: 'items',
      header: 'Items',
      label: 'Items',
      align: 'center',
      mono: true,
      sort: sortable({
        key: 'items',
        first: 'desc',
        compare: (a: AvgRow, b: AvgRow) => extras.get(a.column.key)!.items - extras.get(b.column.key)!.items,
      }),
      cell: (r) => extras.get(r.column.key)?.items ?? '',
    },
  ];

  // r28: the floor of each flexible column in the single-line layout (as the DataTable computes it): a flexible column
  // gives width back down to it before the single-line table overflows
  const lineFloors = new Map(
    tableColumns
      .filter((col) => col.flex)
      .map((col) => {
        const kind =
          col.id === 'latency' ? 'latency' : kinds[metrics.indexOf(col.id.slice('metric:'.length))];
        const min = kind ? (minOf(kind, 'line') ?? 0) : (col.minWidth ?? 0);
        return [col.id, Math.max(min, headerMinWidth(col, !!col.sort), 44)] as const;
      }),
  );
  const fitRef = useRef({ density, contentKey, lineFloors });
  useLayoutEffect(() => {
    fitRef.current = { density, contentKey, lineFloors };
  });
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const scroller = card.querySelector<HTMLElement>('[data-dt-scroller]');
      const table = scroller?.querySelector<HTMLElement>('table');
      if (!scroller || !table) return;
      // the scroller's inner width, as the DataTable reads it (the floor of the real width, less a scrollbar)
      const w = Math.max(
        0,
        Math.floor(scroller.getBoundingClientRect().width) - (scroller.offsetWidth - scroller.clientWidth),
      );
      setHost((p) => (p === w ? p : w));
      const { density: d, contentKey: key, lineFloors: floors } = fitRef.current;
      // only the single-line table is measured, only once the DataTable has fitted its columns to their content
      // (`data-fit`; before that every column is at a default width), and only while it overflows: every column is
      // then at its content width, and the flexible ones could give width back down to their floor
      if (d !== 'line' || !(w > 0) || !table.hasAttribute('data-fit')) return;
      // ...and fitted to this scroller width: on a resize the columns keep the old fit until the DataTable renders
      // again (its scroller width is in --dt-scroller-width), and then the table's resize calls this again
      const fitted = scroller.style.getPropertyValue('--dt-scroller-width');
      if (fitted && fitted !== `${w}px`) return;
      if (table.getBoundingClientRect().width <= w + 0.5) return;
      const cols = [...table.querySelectorAll<HTMLElement>('thead th[data-col]')].map((th) => ({
        width: th.getBoundingClientRect().width,
        floor: floors.get(th.dataset.col ?? '') ?? null,
      }));
      // it overflows at this width, so the stored width is at least one px wider than the scroller
      const need = Math.max(lineTableWidth(cols), w + 1);
      setLineWidth((p) => (p?.key === key && p.width === need ? p : { key, width: need }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(card);
    const table = card.querySelector('[data-dt-scroller] table');
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [density, contentKey]);

  // r27: a cohort's run rows are child rows, which the DataTable does not stripe; they take the stripe in their group
  const childIndex = new Map(
    rows.flatMap((r) => (r.children ?? []).map((ch, i) => [ch.column.key, i] as const)),
  );
  // r19: the run page's By pass table recipe, full section width, one row per compared run or pass
  return (
    <div
      ref={cardRef}
      className={`${styles.tableCard} ${styles.flat}`}
      data-part="averages-table"
      data-cohort={cohort ? '' : undefined}
      data-density={compact ? 'compact' : undefined}
    >
      <DataTable<AvgRow>
        aria-label={tableLabel}
        columns={tableColumns}
        rows={rows}
        // r28: the compact layout measures its content widths afresh (two lines per measure cell are narrower)
        refitKey={density}
        rowKey={(r) => r.column.key}
        rowProps={(r) => ({
          'data-testid': r.side ? 'average-side-row' : 'average-row',
          'data-column': r.column.key,
          'data-side': r.side?.letter,
          'data-stripe': (childIndex.get(r.column.key) ?? 0) % 2 === 1 ? '' : undefined,
          'data-baseline': !cohort && isBase(r) ? '' : undefined,
        })}
        density="compact"
        densityLocked
        columnMenu={false}
        stripe="report"
        variant="embedded"
        stickyHeader={false}
        responsive="scroll"
        // r26 (D6-A): a cohort's side rows hold their runs as child rows of the same table, open by default
        {...(cohort
          ? {
              expanded: open,
              onExpandedChange: (k: Set<string | number>) => setOpen(new Set(k)),
              canExpand: (r: AvgRow) => !!r.side,
              childRows: (r: AvgRow) =>
                r.children?.length ? { rows: r.children, detail: false } : undefined,
              childLabel: (r: AvgRow, parent: AvgRow) =>
                `${columnName(model, r.column)}, a ${noun} of side ${parent.side?.letter ?? ''}`,
              renderExpanded: () => null,
              expandLabel: (r: AvgRow, isOpen: boolean) =>
                `${isOpen ? 'Collapse' : 'Expand'} side ${r.side?.letter ?? ''}`,
            }
          : {})}
      />
    </div>
  );
}

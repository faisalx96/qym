/**
 * Trace statistics (r19, owner: "it needs its own place, just like in run details page"): its own report section,
 * between Overview and Step timings (where the run page has Latency and traces), with the run page's section recipe. The stats are run-level figures (`run.trace_stats`): the
 * passes of a repeat run share them (C215), and the compare page loads no per-pass trace stats. So:
 * - several runs: the run page's table recipe (Per-run averages), one row per compared run (a repeat run once) with
 *   the letter tile, name and Baseline tag pinned at the start, one centred column per stat, a quiet star on the best;
 * - the passes of one repeat run: one row of the run page's stat tiles (RepeatTiles), "whole run, all passes".
 * No column group band (owner: "i also hate this eyebrow style"): every head names its stat in full.
 * D13-A (r26): under the Items filter the figures are over the filtered items, from the items' own trace stats, and
 * the description ends "Only the N filtered items."
 */
import { useMemo } from 'react';
import { formatLatency, metricBand } from '@/lib/metrics';
import { APP_LOCALE } from '@/lib/dates';
import { DataTable, Icon, ReportSection, ScoreValue, StatTiles, type Column } from '@/ui';
import { useCompare } from '../../CompareContext';
import type { MetricColumn } from '../../lib/baseline';
import { runShortName } from '../../lib/labels';
import { filteredItemsNote, withFilterNote } from '@/features/run-detail/lib/filterNote';
import { buildTraceRows, traceFollowsFilter, type TraceFormat, type TraceRow } from '../../lib/panelData';
import { byValue, RunCell } from './AveragesMatrix';
import avg from './AveragesMatrix.module.css';
import styles from './TraceStats.module.css';

export const fmtTrace = (v: number, f: TraceFormat) =>
  f === 'latency'
    ? formatLatency(v)
    : f === 'tokens'
      ? Math.round(v).toLocaleString(APP_LOCALE)
      : f === 'percent'
        ? `${(v * 100).toFixed(1)}%`
        : v.toFixed(1);

/**
 * The score band of a trace value: a rate (Tool success) takes the platform score scale, higher is better, as the run
 * page's pass-rate tiles do; counts, tokens and latencies stay neutral (no band).
 */
export function traceBand(v: number | null, f: TraceFormat) {
  return f === 'percent' && v !== null ? (metricBand(v, 'score', 'maximize') ?? undefined) : undefined;
}

/** The one best value of a trace row (a star); a tie, or a single run, marks nothing (C215). */
export function starOf(r: TraceRow): number | null {
  const valid = r.values.filter((v): v is number => v !== null);
  if (valid.length < 2) return null;
  const best = r.best === 'high' ? Math.max(...valid) : Math.min(...valid);
  return valid.filter((v) => v === best).length === 1 ? best : null;
}

export interface TraceData {
  /** One row per stat, one value per compared run (not per pass). */
  rows: TraceRow[];
  /** The first column of each compared run, in column order (a repeat run once). */
  runs: MetricColumn[];
  /** D13-A: the number of filtered items the figures are over; null or absent for the whole run. */
  kept?: number | null;
}

/**
 * The trace stats of the compared runs: one value per run, since the passes of a run share them. Under the Items
 * filter (D13-A) each run's figures are over the filtered items only, from the items' own trace stats.
 */
export function useTraceData(): TraceData {
  const { model, columns, itemIds } = useCompare();
  return useMemo(() => {
    const runs = columns.filter((col, i) => columns.findIndex((o) => o.base === col.base) === i);
    const filtered = itemIds.length < model.itemIds.length && traceFollowsFilter(model, runs);
    return {
      rows: buildTraceRows(model, runs, filtered ? itemIds : null),
      runs,
      kept: filtered ? itemIds.length : null,
    };
  }, [model, columns, itemIds]);
}

/** Where a trace figure comes from, for the hints: the whole run, or the filtered items. */
const traceScope = (data: TraceData, whole: string) =>
  data.kept != null ? `over the ${data.kept} filtered item${data.kept === 1 ? '' : 's'}` : whole;

/** One row of the several-runs table: a compared run and its index in the stat values. */
export interface TraceRunRow {
  column: MetricColumn;
  index: number;
}

/** One centred column per stat; its head names the stat in full. */
export function traceColumns(data: TraceData): Column<TraceRunRow>[] {
  return data.rows.map((r): Column<TraceRunRow> => {
    const star = starOf(r);
    const valueOf = (row: TraceRunRow) => r.values[row.index] ?? null;
    return {
      id: `trace:${r.id}`,
      header: r.label,
      label: r.label,
      hint: `${r.label} ${traceScope(data, 'of the whole run (the passes of a repeat run share it)')}. ${
        r.best === 'high' ? 'Higher' : 'Lower'
      } is better; a star marks the best run. A dash: the run did not capture it.`,
      align: 'center',
      mono: true,
      sort: {
        key: `trace:${r.id}`,
        first: 'desc',
        compare: (a, b) => byValue(valueOf(a), valueOf(b)),
      },
      cell: (row) => {
        const v = valueOf(row);
        if (v === null)
          return (
            <span className={avg.none} title="Not captured">
              —
            </span>
          );
        const best = v === star;
        const band = traceBand(v, r.format);
        return (
          <span
            className={styles.value}
            data-part="trace-value"
            data-band={band}
            data-best={best ? '' : undefined}
          >
            {/* a rate in its score band, as the Per-run averages and the items table colour a score */}
            {band ? (
              <ScoreValue
                value={v}
                type="score"
                direction="maximize"
                variant="plain"
                text={fmtTrace(v, r.format)}
              />
            ) : (
              fmtTrace(v, r.format)
            )}
            {best ? <Icon name="star" size={12} title="Best across runs" /> : null}
          </span>
        );
      },
    };
  });
}

/** Several runs: the run page's table recipe, one row per compared run. */
function TraceTable({ data }: { data: TraceData }) {
  const { model, baseline } = useCompare();
  const rows = useMemo(() => data.runs.map((column, index) => ({ column, index })), [data.runs]);
  const columns: Column<TraceRunRow>[] = [
    {
      id: 'run',
      header: 'Run',
      label: 'Run',
      pin: 'start',
      hideable: false,
      maxWidth: 320,
      cell: (r) => {
        const run = model.runs[r.column.runIdxs[0] ?? 0];
        const name = runShortName({ label: r.column.label, pass: null, run: run?.run });
        return (
          <RunCell
            index={r.column.runIdxs[0] ?? 0}
            name={name}
            title={name}
            baseline={!model.unpaired && r.column.base === baseline.base}
          />
        );
      },
    },
    ...traceColumns(data),
  ];
  return (
    <div className={avg.tableCard} data-part="trace-table">
      <DataTable<TraceRunRow>
        aria-label="Trace statistics"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.column.base}
        rowProps={(r) => ({ 'data-testid': 'trace-row', 'data-run': r.column.base })}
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
  );
}

/** The passes of one repeat run: the whole run's trace stats as the run page's stat tiles, one row. */
export function TraceTiles({ data }: { data: TraceData }) {
  if (data.runs.length !== 1 || !data.rows.length) return null;
  // up to eleven tiles with long labels: one row from a 1600px report column, balanced rows below it
  return (
    <div data-part="trace-tiles">
      <StatTiles
        aria-label="Trace statistics"
        oneRowFrom={1600}
        items={data.rows.map((r) => {
          const v = r.values[0] ?? null;
          const scope = traceScope(data, 'of the whole run');
          return {
            key: r.id,
            label: r.label,
            help: `${r.label} ${traceScope(data, 'over the whole run, all its passes, not only the compared passes')}.`,
            value: v === null ? '—' : fmtTrace(v, r.format),
            meaning: `${r.label} ${scope}: ${v === null ? 'not captured' : fmtTrace(v, r.format)}.`,
            band: traceBand(v, r.format),
          };
        })}
      />
    </div>
  );
}

/**
 * The Trace statistics section (`#compare-trace`), mounted in ReportSections between Overview and Step timings. Hidden when no
 * compared run captured traces.
 */
export function TraceSection() {
  const data = useTraceData();
  const one = data.runs.length === 1;
  const body = !data.rows.length ? null : one ? <TraceTiles data={data} /> : <TraceTable data={data} />;
  return (
    <ReportSection
      id="compare-trace"
      part="section-trace"
      title="Trace statistics"
      description={withFilterNote(
        one
          ? data.kept != null
            ? 'All passes: the passes of a repeat run share their trace figures.'
            : 'Whole run, all passes: the passes of a repeat run share their trace figures.'
          : data.kept != null
            ? 'Trace figures of each compared run. A star marks the best run.'
            : 'Run-level trace figures of each compared run. A star marks the best run.',
        filteredItemsNote(data.kept),
      )}
      hidden={!data.rows.length}
    >
      {body}
    </ReportSection>
  );
}

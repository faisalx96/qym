/**
 * Repeat-run analysis. Round 10 (the first qym's order): the tiles, the By pass table (every metric), then the
 * "Repeat performance" subsection with Performance across attempts and Passes correct per item. The page metric and its
 * Pass if threshold (both in the sticky nav, C039) drive the tiles, the curve and the distribution; the section has no
 * metric picker, no slider and no readout of its own (cv4 C1-5: the nav already shows both). The score spread by pass
 * lives in Deep analysis.
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useGroupMetricsQuery, usePassesQuery } from '@/api/runs';
import { formatPercent, passThresholdLabel, type MetricDirection, type MetricType } from '@/lib/metrics';
import { readLastCount, writeLastCount } from '@/lib/lastCount';
import {
  Bone,
  DataTable,
  EmptyState,
  ErrorState,
  SegmentedControl,
  ScoreValue,
  Subsection,
  type Column,
} from '@/ui';
import { useColumnStep } from '../../lib/columnStep';
import { curveAxis, percentTick } from '../../lib/curveAxis';
import { queuedLabel, repeatCopy, statisticOptions, type RepeatStatistic } from '../../lib/repeatCopy';
import { localRepeatStats, repeatStatsView } from '../../lib/repeatStats';
import { useRunPage } from '../../RunContext';
import { Curve, CurveLegend, type CurvePoint } from '../charts/Charts';
import { ChartCard } from '../charts/ChartCard';
import { PassCountCard } from '../charts/PassCountCard';
import { PassTable } from './PassTable';
import { RepeatTiles, RepeatTilesSkeleton } from './RepeatTiles';
import { REPEAT_H } from '../StageSkeletons';
import styles from './Repeat.module.css';

/** Last-count hint (lib/lastCount.ts) of the "Repeat performance" cards' height in px, per project. */
const REPEAT_PERF_H = 'run-repeat-perf-h';

const PERF_DESCRIPTION =
  'Compare the chance of any success with the chance of consistent success as attempts increase.';

export function RepeatTab() {
  const { runId, model, api, basePath, payload } = useRunPage();
  const perfSlug = payload.run.project?.slug ?? null;
  const perfRef = useRef<HTMLDivElement>(null);
  const [rootRef, step] = useColumnStep<HTMLDivElement>();
  // The page's analysis metric (?metric=, default the primary metric) is the one that drives this section.
  const metric = api.selectedMetric ?? model.metricNames[0] ?? '';
  const boolean = !!model.metricIsBoolean[metric];
  // ?threshold= (the nav slider) applies to the page metric, as on Items and Quality vs latency.
  const committed = boolean ? 1 : (api.view.threshold ?? model.defaultThresholds[metric] ?? 0.8);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [statistic, setStatistic] = useState<RepeatStatistic>('compare');
  const passes = usePassesQuery(runId, true);
  const group = useGroupMetricsQuery(runId, metric, committed, true);
  const direction = model.metricDirections[metric] ?? null;
  // C085: the tiles, the curve and the distribution come from the rows' pass scores at once; the server's answer
  // (with the confidence band) replaces them when it arrives for this metric and threshold.
  const reportK = group.data?.report_k ?? null;
  const local = useMemo(
    () =>
      model.samples > 1
        ? localRepeatStats(model.rows, metric, committed, model.samples, direction, reportK)
        : null,
    [model.rows, model.samples, metric, committed, direction, reportK],
  );
  const serverIsCurrent =
    !!group.data &&
    !group.isPlaceholderData &&
    group.data.metric === metric &&
    Math.abs(Number(group.data.threshold) - committed) < 1e-9;
  const g = repeatStatsView(group.data, serverIsCurrent, local);
  const k = g?.group?.k ?? model.samples;
  const passBased = model.metricTypes[metric] !== 'numeric' && !!direction;
  const options = statisticOptions(passBased);
  const selected = options.find((o) => o.key === statistic) ?? options[0]!;
  const copy = repeatCopy(k, boolean, Math.round(committed * 100), direction);

  const curve = useMemo(() => {
    const band = g?.band ?? {};
    const ks = Object.keys(band)
      .map(Number)
      .sort((a, b) => a - b);
    const pt = (key: 'pass_at_k' | 'pass_hat_k'): CurvePoint[] =>
      ks.map((kk) => ({
        k: kk,
        value: band[String(kk)]?.[key] ?? null,
        low: band[String(kk)]?.uncertainty?.[key]?.low,
        high: band[String(kk)]?.uncertainty?.[key]?.high,
      }));
    const average = ks.map((kk) => ({
      k: kk,
      value: band[String(kk)]?.cumulative_avg ?? null,
      low: band[String(kk)]?.uncertainty?.cumulative_avg?.low,
      high: band[String(kk)]?.uncertainty?.cumulative_avg?.high,
    }));
    return {
      pass_at_k: { name: 'Pass@k', tone: 'var(--chart-1-fill)', points: pt('pass_at_k') },
      pass_hat_k: { name: 'Pass^k', tone: 'var(--chart-5-fill)', dash: true, points: pt('pass_hat_k') },
      cumulative_avg: { name: 'Average', tone: 'var(--chart-2-fill)', points: average },
    };
  }, [g]);

  const shownSeries =
    selected.key === 'compare'
      ? [curve.pass_at_k, curve.pass_hat_k]
      : [curve[selected.key as 'pass_at_k' | 'pass_hat_k' | 'cumulative_avg']];
  const numericAverage = selected.key === 'cumulative_avg' && model.metricTypes[metric] === 'numeric';
  const curveValues = shownSeries
    .flatMap((sr) => sr.points.flatMap((p) => [p.value, p.low, p.high]))
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const hasCurve = curveValues.length > 0;
  // C1-7: the y axis fits the shown series and their band (a score stays inside 0 to 100%)
  const axis = numericAverage
    ? curveAxis(curveValues, {
        range: null,
        minSpan: Math.max(1, Math.abs(Math.max(...curveValues, 0)) * 0.1),
      })
    : curveAxis(curveValues);
  const stats = g?.group;
  const allPasses = passes.data?.passes ?? [];
  const donePasses = allPasses.filter((p) => p.status !== 'pending' && !p.queued);
  const queued = queuedLabel(allPasses.length - donePasses.length, allPasses.length, model.samples);
  const errors = donePasses.reduce((a, p) => a + (p.error_count ?? 0), 0);
  const latencies = donePasses.map((p) => p.avg_latency_ms).filter((v): v is number => typeof v === 'number');
  const avgLatency = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null;
  const hasBand = shownSeries.some((sr) =>
    sr.points.some((p) => p.low !== undefined && p.high !== undefined),
  );
  const hasPerf = !!(g?.band || g?.distribution?.length);
  // the next loading frame of this project's repeat runs holds the cards' room (the skeleton below)
  const waiting = group.isPending && !local;
  const settled = !waiting && !passes.isPending;
  useLayoutEffect(() => {
    const h = perfRef.current?.getBoundingClientRect().height;
    if (h) writeLastCount(REPEAT_PERF_H, perfSlug, Math.round(h));
    const all = settled ? rootRef.current?.getBoundingClientRect().height : 0;
    if (all) writeLastCount(REPEAT_H, perfSlug, Math.round(all));
  }, [hasPerf, settled, perfSlug, view, statistic, donePasses.length, rootRef]);
  if (model.metricNames.length === 0) return null;
  return (
    <div className={styles.root} ref={rootRef} data-testid="repeat-analysis" data-step={step}>
      {waiting ? (
        <RepeatTilesSkeleton
          k={k}
          metric={metric}
          metricType={model.metricTypes[metric]}
          direction={direction}
          passBased={passBased}
          copy={copy}
        />
      ) : null}
      {group.isError ? (
        <ErrorState
          compact
          error={group.error}
          title="Consistency did not load"
          onRetry={() => void group.refetch()}
        />
      ) : null}
      {g?.error ? <p className={styles.empty}>{g.error}</p> : null}
      {stats ? (
        <RepeatTiles
          stats={stats}
          k={k}
          metric={metric}
          metricType={model.metricTypes[metric]}
          direction={direction}
          passBased={passBased}
          avgLatencyMs={avgLatency}
          errors={errors}
          copy={copy}
        />
      ) : null}
      {donePasses.length ? (
        <PassTable
          passes={donePasses}
          model={model}
          metric={metric}
          basePath={basePath}
          medianHint={copy.medianLatency}
          queued={queued}
        />
      ) : !passes.isPending && !group.isPending ? (
        <EmptyState
          title="No completed pass yet"
          body="The analysis appears once a pass has finished."
          compact
        />
      ) : null}
      {waiting ? (
        <Subsection title="Repeat performance" description={PERF_DESCRIPTION}>
          <div role="status" aria-label="Loading repeat performance" aria-busy="true">
            <Bone block card w="100%" h={(perfSlug && readLastCount(REPEAT_PERF_H, perfSlug)) || 380} />
          </div>
        </Subsection>
      ) : hasPerf ? (
        <Subsection title="Repeat performance" description={PERF_DESCRIPTION}>
          <div className={styles.twoUp} ref={perfRef}>
            {g?.band ? (
              <ChartCard
                title="Performance across attempts"
                slot={false}
                controls={
                  <>
                    {options.length > 1 ? (
                      <SegmentedControl
                        label="Repeat performance view"
                        options={options.map((o) => ({ value: o.key, label: o.label }))}
                        value={selected.key}
                        onChange={setStatistic}
                      />
                    ) : null}
                    <SegmentedControl
                      label="Curve view"
                      options={[
                        { value: 'chart', label: 'Chart' },
                        { value: 'table', label: 'Table' },
                      ]}
                      value={view}
                      onChange={setView}
                    />
                  </>
                }
                intro={
                  <div className={styles.curveIntro}>
                    {view === 'chart' && hasCurve ? <CurveLegend series={shownSeries} ci={hasBand} /> : null}
                    {selected.key !== 'compare' ? <p className={styles.introCopy}>{selected.copy}</p> : null}
                  </div>
                }
              >
                {!hasCurve ? (
                  <p className={styles.empty} data-testid="curve-empty">
                    Every pass errored, so there is no {selected.label.toLowerCase()} to show.
                  </p>
                ) : view === 'chart' ? (
                  <Curve
                    series={shownSeries}
                    label={`${selected.label} for ${metric}`}
                    domain={axis.domain}
                    ticks={axis.ticks}
                    tickFormat={numericAverage ? undefined : (t) => percentTick(t, axis.ticks)}
                    format={numericAverage ? (v) => String(Math.round(v * 100) / 100) : undefined}
                    xLabel={selected.key === 'cumulative_avg' ? 'n' : 'k'}
                  />
                ) : (
                  <CurveTable
                    series={shownSeries}
                    selectedLabel={selected.label}
                    passesAxis={selected.key === 'cumulative_avg'}
                    numeric={numericAverage}
                    valueType={selected.key === 'cumulative_avg' ? model.metricTypes[metric] : 'percentage'}
                    valueDirection={selected.key === 'cumulative_avg' ? direction : 'maximize'}
                  />
                )}
              </ChartCard>
            ) : null}
            {g?.distribution?.length ? (
              // round 25: the compare Overview's card too (one title, one caption, click to filter)
              <PassCountCard
                counts={g.distribution}
                noun="passes"
                rule={boolean ? null : passThresholdLabel(g.threshold ?? committed, direction)}
                selected={
                  api.view.filters.repeat?.metric === metric &&
                  api.view.filters.repeat.threshold === (g.threshold ?? committed)
                    ? api.view.filters.repeat.bucket
                    : null
                }
                onPick={(bucket) =>
                  api.setFilters({
                    repeat: { metric, bucket, samples: model.samples, threshold: g.threshold ?? committed },
                    score: null,
                  })
                }
              />
            ) : null}
          </div>
        </Subsection>
      ) : null}
    </div>
  );
}

/** The curve as a table (the Chart | Table switch of the Across attempts card). */
/**
 * RD7: the curve as a report table on the shared `DataTable` recipe: k (or passes) is a centred number column, each
 * series a centred score column whose value is a `ScoreValue` (plain, band colour from the value and its direction:
 * pass@k and pass^k are rates where higher is better; the running average follows the page metric).
 */
export function CurveTable({
  series,
  selectedLabel,
  passesAxis,
  numeric,
  valueType,
  valueDirection,
}: {
  series: Array<{ name: string; points: CurvePoint[] }>;
  selectedLabel: string;
  passesAxis: boolean;
  numeric: boolean;
  valueType: MetricType | undefined;
  valueDirection: MetricDirection;
}) {
  const rows = (series[0]?.points ?? []).map((p, i) => ({ k: p.k, i }));
  const columns: Column<{ k: number; i: number }>[] = [
    {
      id: 'k',
      header: passesAxis ? 'Passes' : 'k',
      label: passesAxis ? 'Passes' : 'k',
      type: 'number',
      accessor: (r) => r.k,
    },
    ...series.map((sr): Column<{ k: number; i: number }> => ({
      id: sr.name,
      header: sr.name,
      label: sr.name,
      type: 'score',
      align: 'center',
      cell: (r) => {
        const v = sr.points[r.i]?.value;
        if (v == null || !Number.isFinite(v)) return '—';
        return (
          <ScoreValue
            value={v}
            type={valueType}
            direction={valueDirection}
            digits={1}
            variant="plain"
            text={numeric ? String(Math.round(v * 100) / 100) : formatPercent(v, 1)}
          />
        );
      },
    })),
  ];
  return (
    <DataTable<{ k: number; i: number }>
      aria-label={`${selectedLabel} values`}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.k}
      density="compact"
      densityLocked
      columnMenu={false}
      stripe="report"
      variant="embedded"
      stickyHeader={false}
      responsive="scroll"
    />
  );
}

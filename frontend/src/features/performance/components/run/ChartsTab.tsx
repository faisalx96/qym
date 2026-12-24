/** Performance run page, Charts tab: answer time against users, errors by level, p95 by kind. */
import type { PerformanceRunRead, PerformanceTier } from '@/api/performance';
import { EmptyState } from '@/ui';
import { KINDS, KIND_NAME, KIND_SERIES } from '../../lib/format';
import { ErrorBars, Legend, LineChart, LineLegend, PlotCard, type LineSeries } from '../shared';
import type { RunAnswerData } from './answers';
import { hasTimings, levelP99, tierP95 } from './levels';
import styles from './run.module.css';

interface ChartLevel {
  level: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  error_pct: number | null;
  by_kind: Record<PerformanceTier, number | null> | null;
}

/** One point per level that has answers: from the result, or while the run goes on from its last report. */
export function chartLevels(read: RunAnswerData): ChartLevel[] {
  if (read.summary)
    return read.summary.levels.map((item) => {
      const timings = item.has_data && hasTimings(item, read);
      return {
        level: item.level,
        p50_ms: timings ? (item.p50_ms ?? null) : null,
        p95_ms: timings ? (item.p95_ms ?? null) : null,
        p99_ms: item.has_data ? levelP99(item, read) : null,
        error_pct: item.has_data ? item.error_pct : null,
        by_kind: item.has_data ? tierP95(item, read) : null,
      };
    });
  // The live report has no p99 and no p95 by kind: those lines fill in with the result.
  return (read.progress?.levels ?? []).map((item) => {
    const timings = hasTimings(item, read);
    return {
      level: item.level,
      p50_ms: timings ? (item.p50_ms ?? null) : null,
      p95_ms: timings ? (item.p95_ms ?? null) : null,
      p99_ms: null,
      error_pct: item.answers ? (item.error_pct ?? null) : null,
      by_kind: null,
    };
  });
}

const inSeconds = (ms: number | null) => (ms === null ? null : ms / 1000);

export function ChartsTab({ read }: { read: PerformanceRunRead }) {
  const levels = chartLevels(read);
  if (!levels.length)
    return (
      <EmptyState
        compact
        title="No charts yet"
        body={
          read.config.test_type === 'breakpoint'
            ? 'The charts are drawn level by level. They show here once the first level reports.'
            : 'These charts compare levels. This test holds one number of users, so it has none.'
        }
      />
    );
  const xs = levels.map((item) => String(item.level));
  const limit = read.config.plan.limit_ms / 1000;
  const errorLimit = read.config.plan.max_error_rate_pct;
  const limitLine = { value: limit, label: `time limit ${limit}s` };
  const errorLine = { value: errorLimit, label: `error limit ${errorLimit}%` };
  const times: LineSeries[] = [
    { name: 'p50', series: 1, values: levels.map((item) => inSeconds(item.p50_ms)) },
    { name: 'p95', series: 4, values: levels.map((item) => inSeconds(item.p95_ms)) },
    { name: 'p99', series: 8, values: levels.map((item) => inSeconds(item.p99_ms)) },
  ];
  const byKind = KINDS.map((kind) => ({
    name: KIND_NAME[kind],
    series: KIND_SERIES[kind],
    values: levels.map((item) => inSeconds(item.by_kind?.[kind] ?? null)),
  }));
  const errors = levels.map((item) => item.error_pct);
  const live = !read.summary;
  return (
    <div className={styles.chartGrid}>
      <PlotCard
        className={styles.span}
        title="Answer time against users"
        caption={
          live
            ? 'How the answer time grows as users are added. p50, p95, p99: half, 95% and 99% of the answers were faster than this. p99 is added with the result.'
            : 'How the answer time grows as users are added. p50, p95, p99: half, 95% and 99% of the answers were faster than this.'
        }
        legend={<LineLegend series={times} limit={limitLine} />}
      >
        <LineChart
          label="p50, p95 and p99 of the answer time at each level"
          xs={xs}
          xTitle="users"
          unit="s"
          height={240}
          limit={limitLine}
          empty={{
            title: 'No answer times yet',
            body: 'A level’s point is drawn once it has answers.',
          }}
          series={times}
        />
      </PlotCard>
      <PlotCard
        title="Errors by level"
        caption="Share of the answers that failed at each level."
        legend={
          errors.some((value) => value != null) && (
            <Legend items={[{ label: errorLine.label, tone: 'danger', line: true }]} />
          )
        }
      >
        <ErrorBars
          xs={xs}
          values={errors}
          limit={errorLine}
          empty={{ title: 'No errors to draw yet', body: 'A level’s bar is drawn once it has answers.' }}
        />
      </PlotCard>
      <PlotCard
        title="p95 by kind"
        caption={
          live
            ? 'Simple, medium and complex questions apart. Drawn when the run has its result.'
            : 'Simple, medium and complex questions apart.'
        }
        legend={<LineLegend series={byKind} limit={limitLine} />}
      >
        <LineChart
          label="p95 of the answer time at each level, by kind of question"
          xs={xs}
          xTitle="users"
          unit="s"
          height={210}
          limit={limitLine}
          empty={{
            title: live ? 'Drawn with the result' : 'No answer times by kind',
            body: live
              ? 'The runner sends the answer times by kind with its result.'
              : 'The result names no answer time for a kind of question.',
          }}
          series={byKind}
        />
      </PlotCard>
    </div>
  );
}

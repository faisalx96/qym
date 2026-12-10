/**
 * Stats strip, winner breakdown and "how many runs were correct" (brief 05 J4). D13-A (r26, replaces C011): over the
 * items the Items filter keeps, all but the Overview's own Winner and pass-count filters (lib/sectionScope), so a
 * pressed segment or bar keeps its number and the others stay there to press.
 * Round 25: the distribution IS the run page's card (PassCountCard, "Passes correct per item" / "Runs correct per
 * item": one column per bucket, red for none, green for all, amber between, one count per column, click to filter).
 * The winner breakdown is a ChartCard too (the bar, then a legend entry per run with its count and share; r26: the
 * two fill the card height), and the two share the run page's two-up row (2fr and 1fr).
 */
import {
  formatLatency,
  formatMetricValue,
  metricBand,
  passThresholdLabel,
  type MetricDirection,
  type MetricType,
} from '@/lib/metrics';
import type { CSSProperties } from 'react';
import { StatTiles, type StatTile } from '@/ui';
import { repeatCopy } from '@/features/run-detail/lib/repeatCopy';
import { ChartCard } from '@/features/run-detail/components/charts/ChartCard';
import { PassCountCard } from '@/features/run-detail/components/charts/PassCountCard';
import { keepSectionInPlace, scrollToSection } from '../sectionIds';
import { useCompare } from '../../CompareContext';
import { runShortName } from '../../lib/labels';
import { inDisplayOrder } from '../../lib/order';
import { RunTag, useRunMark } from '../RunTag';
import { statRates, type ComparisonStats } from '../../lib/stats';
import styles from './Overview.module.css';

const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1)}%`);

type Band = 1 | 2 | 3 | 4 | 5;

export interface OverviewTilesInput {
  stats: ComparisonStats;
  type: MetricType;
  direction: MetricDirection;
  /** Compared runs or passes (the k of Pass@k). */
  n: number;
  noun: 'runs' | 'passes';
  metric: string;
  isBoolean: boolean;
  /** Pass threshold 0..1. */
  threshold: number;
}

/**
 * The Overview stat tiles (r23): the run page's RepeatTiles rules on the compare stats. A pass rate, Consistency and
 * Reliability are higher-is-better rates; Avg score and Max@k (Min@k) follow the metric's direction; latency is
 * neutral; Errors is red above 0. With no declared direction nothing is coloured (as on the run page). The help texts
 * are the run page's (repeatCopy) where the figure is the same. Exported for tests.
 */
export function overviewTiles({
  stats,
  type,
  direction: dir,
  n,
  noun,
  metric,
  isBoolean,
  threshold,
}: OverviewTilesInput): StatTile[] {
  const copy = repeatCopy(n, isBoolean, Math.round(threshold * 100), dir);
  const rates = statRates(stats);
  const errors = stats.failedCount;
  const rate = (v: number | null): Band | undefined =>
    v === null || !dir ? undefined : (metricBand(v, 'score', 'maximize') ?? undefined);
  const score = (v: number | null): Band | undefined =>
    v === null || !dir ? undefined : (metricBand(v, type, dir) ?? undefined);
  const latency: StatTile = {
    key: 'latency',
    label: 'Avg latency',
    help: copy.avgLatency,
    value: formatLatency(stats.overallAvgLatency),
    meaning: `Mean time per item and ${noun === 'passes' ? 'pass' : 'run'}`,
  };
  const errorTile: StatTile = {
    key: 'errors',
    label: 'Errors',
    help: copy.errors,
    value: String(errors),
    meaning: `Item ${noun} that failed to produce a result`,
    danger: errors > 0,
  };
  if (type === 'numeric')
    return [
      {
        key: 'min',
        label: 'Min',
        help: `The lowest ${metric} value of any item in any of the ${n} ${noun}.`,
        value: formatMetricValue(stats.allScoresMin, type, 1),
        meaning: `Lowest ${metric} value`,
      },
      {
        key: 'avg',
        label: 'Avg',
        help: copy.avgScore,
        value: formatMetricValue(stats.overallAvgScore, type, 1),
        meaning: `Mean of ${metric} over all ${noun}`,
      },
      {
        key: 'max',
        label: 'Max',
        help: `The highest ${metric} value of any item in any of the ${n} ${noun}.`,
        value: formatMetricValue(stats.allScoresMax, type, 1),
        meaning: `Highest ${metric} value`,
      },
      {
        key: 'total',
        label: 'Total',
        help: `The sum of ${metric} over all items and all ${n} ${noun}.`,
        value: formatMetricValue(stats.allScoresTotal, type, 1),
        meaning: `Sum of ${metric} over all ${noun}`,
      },
      latency,
      errorTile,
    ];
  const lower = dir === 'minimize';
  return [
    {
      key: 'pass_at_k',
      label: `Pass@${n}`,
      help: copy.passAtK,
      value: dir ? pct(rates.passAtK) : '—',
      meaning: `Items that passed in at least 1 of ${n} ${noun}`,
      band: rate(rates.passAtK),
    },
    {
      key: 'pass_hat_k',
      label: `Pass^${n}`,
      help: copy.passHatK,
      value: dir ? pct(rates.passHatK) : '—',
      meaning: `Items that passed in all ${n} ${noun}`,
      band: rate(rates.passHatK),
    },
    {
      key: 'max_at_k',
      label: lower ? `Min@${n}` : `Max@${n}`,
      help: `The ${lower ? 'lowest' : 'highest'} score of each item across the ${n} ${noun}, averaged over the items: the score you get by keeping the best ${noun === 'passes' ? 'pass' : 'run'} per item.`,
      value: dir ? pct(rates.maxAtK) : '—',
      meaning: `Best score per item across ${n} ${noun}, averaged`,
      band: score(rates.maxAtK),
    },
    {
      key: 'consistency',
      label: 'Consistency',
      help: copy.consistency,
      value: pct(rates.consistency),
      meaning: `How often the ${n} ${noun} agree on pass or fail`,
      band: rate(rates.consistency),
    },
    {
      key: 'reliability',
      label: 'Reliability',
      help: copy.reliability,
      value: pct(rates.reliability),
      meaning: 'Chance an item passes, over items solved at least once',
      band: rate(rates.reliability),
    },
    {
      key: 'avg',
      label: 'Avg score',
      help: copy.avgScore,
      value: formatMetricValue(stats.overallAvgScore, type, 1),
      meaning: `Mean of ${metric} over all ${noun}`,
      band: score(stats.overallAvgScore),
    },
    latency,
    errorTile,
  ];
}

export function OverviewTab() {
  const { model, metric, ctx, stats, c, order } = useCompare();
  // C058: pass rates, winners and runs-correct need paired items
  if (model.unpaired)
    return (
      <p className={styles.note}>
        Items are not paired across these runs, so there are no winners or pass rates to compare.
      </p>
    );
  const dir = ctx.direction;
  const n = model.runs.length;
  // C215: the passes of one repeat run, alone, are passes, not runs
  const noun = model.runs.some((r) => r.run.pass_only) ? 'passes' : 'runs';
  const tiles = overviewTiles({
    stats,
    type: model.types[metric] ?? 'score',
    direction: dir,
    n,
    noun,
    metric,
    isBoolean: ctx.isBoolean,
    threshold: ctx.threshold,
  });
  const active = c.view.winner;
  const setWinner = (value: string) => {
    const change = () => c.setView({ winner: active === value ? 'any' : value });
    // Setting a filter travels to Items; clearing one stays here, so hold the pressed tile.
    if (active === value) keepSectionInPlace('overview', change);
    else {
      change();
      scrollToSection('items');
    }
  };
  const passRate = c.view.filters.passRate;
  const type = model.types[metric] ?? 'score';
  const setDist = (k: number) => {
    const same = !!passRate && passRate[0] === 'eq' && passRate[1] === k;
    const change = () => c.setView({ filters: { ...c.view.filters, passRate: same ? null : ['eq', k] } });
    if (same) keepSectionInPlace('overview', change);
    else {
      change();
      scrollToSection('items');
    }
  };
  // the share of the judged items (every win and every tie) a run won
  const judged = stats.wins.reduce((a, w) => a + (w ?? 0), 0) + stats.ties;
  const share = (v: number) => (judged ? `${((v / judged) * 100).toFixed(1)}%` : '—');
  return (
    <div className={styles.stack}>
      {/* r23 (owner: "this section is different from the run details"): the run page's stat tiles (RepeatTiles) */}
      <div data-part="stat-grid">
        <StatTiles aria-label="Comparison statistics" items={tiles} />
      </div>
      {dir ? (
        <div className={styles.twoUp}>
          {/* the bar, then its key; r26 (D3 follow-up): they fill the card height (Overview.module.css .winBody). r26 (D3 note):
              the key is a chart legend, not a table: one entry per run or pass (its run tag, once), its count and
              share, baseline first, Ties last; the entries wrap */}
          <ChartCard title="Winner breakdown" slot={false}>
            <div className={styles.winBody}>
              <div
                className={styles.winBar}
                data-part="winner-bar"
                role="group"
                aria-label="Items won by each run"
              >
                {inDisplayOrder(stats.wins, order).map(({ item: w, index: i }) =>
                  w ? (
                    <WinnerSegment
                      key={i}
                      index={i}
                      wins={w}
                      name={runShortName(model.runs[i]!)}
                      pressed={active === `win_${i}`}
                      onPress={() => setWinner(`win_${i}`)}
                    />
                  ) : null,
                )}
                {stats.ties ? (
                  <button
                    type="button"
                    className={styles.winSeg}
                    data-tie
                    style={{ flexGrow: stats.ties }}
                    aria-pressed={active === 'tie'}
                    aria-label={`${stats.ties} ties; filter`}
                    onClick={() => setWinner('tie')}
                  >
                    <span>{stats.ties}</span>
                  </button>
                ) : null}
              </div>
              <ul className={styles.legend} aria-label="Winner legend" data-part="winner-legend">
                {inDisplayOrder(model.runs, order).map(({ item: run, index: i }) => (
                  <li key={run.ref} data-part="winner-entry">
                    <RunTag index={i} name={runShortName(run)} title={run.title} bare />
                    <b>{stats.wins[i] ?? 0}</b>
                    <span className={styles.share}>{share(stats.wins[i] ?? 0)}</span>
                  </li>
                ))}
                <li data-part="winner-entry" data-tie="">
                  <span className={styles.tieName}>Ties</span>
                  <b>{stats.ties}</b>
                  <span className={styles.share}>{share(stats.ties)}</span>
                </li>
              </ul>
            </div>
          </ChartCard>
          {/* round 25: the run page's card (Repeat run analysis), one title and one caption on both pages */}
          <PassCountCard
            counts={stats.correctDistribution}
            noun={noun}
            rule={ctx.isBoolean || type === 'numeric' ? null : passThresholdLabel(ctx.threshold, dir)}
            selected={passRate && passRate[0] === 'eq' ? passRate[1] : null}
            onPick={setDist}
          />
        </div>
      ) : (
        <p className={styles.note}>Winners, passes and Max@K need a declared direction on this metric.</p>
      )}
    </div>
  );
}

function WinnerSegment({
  index,
  wins,
  name,
  pressed,
  onPress,
}: {
  index: number;
  wins: number;
  name: string;
  pressed: boolean;
  onPress: () => void;
}) {
  const mark = useRunMark(index);
  return (
    <button
      type="button"
      className={styles.winSeg}
      style={{ flexGrow: wins, '--run': `var(--chart-${mark['data-series']})` } as CSSProperties}
      aria-pressed={pressed}
      aria-label={`${name} won ${wins} items; filter`}
      onClick={onPress}
      {...mark}
    >
      <span>{wins}</span>
    </button>
  );
}

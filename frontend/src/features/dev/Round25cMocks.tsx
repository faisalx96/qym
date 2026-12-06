/**
 * Round 25 (MOCKC): proposed states for four compare-view decisions, built from the real components and CSS with
 * fixture data copied from the live pages (J5, C, P). Nothing reads the API. /__mock/round25c/<variant>:
 *   d3-a        Overview for different runs: four tiles that hold across runs (2 x 2) beside the distribution card
 *   d3-a-alt    the same four tiles in one row, the distribution card on its own row (the layout that was not picked)
 *   d3-b        Overview: today's eight tiles, the first two renamed; no Winner breakdown for a boolean metric
 *   d6-a        cohort Per-run averages: two side rows with their means, the runs as child rows
 *   d8-a        J5 hero with the Compare | Sweep switch
 *   d8-a-sweep  J5 hero in Sweep with a Candidate picker (the sweep body is composed from the live page)
 *   d8-b        J5 hero with Sweep disabled and its reason
 *   d13-a       P, filter difficulty = hard: Averages and Overview recomputed for the 4 filtered items
 *   d13-b       P, same filter: today's 12-item numbers with a note in each section head; the Items head
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  Card,
  CopyButton,
  DataTable,
  Icon,
  LinkButton,
  ModelTag,
  ReportSection,
  RunStatusBadge,
  ScoreValue,
  SegmentedControl,
  Select,
  StatTiles,
  TaskTag,
  UserName,
  type Column,
  type StatTile,
} from '@/ui';
import { metricBand, type MetricDirection } from '@/lib/metrics';
import { BoltLabel } from '@/features/runs-list/cells';
import { DatasetVersionTag } from '@/features/run-detail/components/DatasetChip';
import { Fact } from '@/features/run-detail/components/RunHero';
import heroStyles from '@/features/run-detail/components/RunHero.module.css';
import { ChartCard } from '@/features/run-detail/components/charts/ChartCard';
import { PassCountCard } from '@/features/run-detail/components/charts/PassCountCard';
import { repeatCopy } from '@/features/run-detail/lib/repeatCopy';
import { CountButtons } from '@/features/compare/components/common';
import { BaselineTag, RunLetter, RunTag } from '@/features/compare/components/RunTag';
import heroCss from '@/features/compare/components/CompareHero.module.css';
import selCss from '@/features/compare/components/SelectionBar.module.css';
import avg from '@/features/compare/components/panel/AveragesMatrix.module.css';
import ov from '@/features/compare/components/panel/Overview.module.css';
import tipCss from '@/ui/Tooltip/Tooltip.module.css';
import styles from './Round25cMocks.module.css';

const noop = () => undefined;
const DIR: MetricDirection = 'maximize';
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const band = (v: number) => metricBand(v, 'score', DIR) ?? undefined;

/* ───────────────────────────── shared pieces ───────────────────────────── */

type Verdict = 'improved' | 'regressed' | 'within_noise';
type LatVerdict = 'faster' | 'slower' | 'flat';

interface Delta {
  text: string;
  verdict: Verdict;
  up: number;
  down: number;
}

interface MetricCell {
  mean: number;
  delta?: Delta;
  /** Side rows: the change against side A, with the noise text of the Sweep. */
  side?: { text: string; verdict: Verdict; noise: string };
}

interface AvgRow {
  key: string;
  kind: 'side' | 'run';
  index: number;
  letter: string;
  name: string;
  /** "3 runs" after a side name. */
  count?: string;
  baseline?: boolean;
  /** A run inside a side (D6): indented one step under its side row. */
  child?: boolean;
  metrics: Record<string, MetricCell>;
  latency: string;
  latencyChange?: { text: string; verdict: LatVerdict };
  median: string;
  errors: number;
  items: number;
}

const GLYPH: Record<Verdict, string> = { improved: '▲', regressed: '▼', within_noise: '≈' };

function stats(d: Delta) {
  return {
    paired: 12,
    counts: { improved: d.up, regressed: d.down, same: 0 },
    mean: 0,
    halfWidth: null,
    pValue: null,
    verdict: d.verdict,
  };
}

/** The averages cell: the AveragesMatrix recipe (value on the centre axis, then the change and the count buttons). */
function MetricValueCell({ cell, metric }: { cell: MetricCell; metric: string }) {
  return (
    <span className={avg.cell} data-split="">
      <span className={avg.value} data-band={band(cell.mean)}>
        <ScoreValue
          value={cell.mean}
          type="score"
          direction={DIR}
          digits={1}
          variant="plain"
          text={pct(cell.mean)}
        />
      </span>
      <span className={avg.after}>
        {cell.delta ? (
          <>
            <span className={avg.change} data-verdict={cell.delta.verdict}>
              {cell.delta.text}
            </span>
            <CountButtons
              stats={stats(cell.delta)}
              direction={DIR}
              label={metric}
              active={null}
              onToggle={noop}
            />
          </>
        ) : null}
        {cell.side ? (
          <>
            <span className={avg.change} data-verdict={cell.side.verdict}>
              {GLYPH[cell.side.verdict]} {cell.side.text}
            </span>
            <span className={styles.noise}>{cell.side.noise}</span>
          </>
        ) : null}
      </span>
    </span>
  );
}

function RunCellMock({ r }: { r: AvgRow }) {
  if (r.kind === 'side')
    return (
      <span className={avg.run}>
        <RunTag index={r.index} letter={r.letter} showName={false} bare />
        <span className={avg.runName}>{r.name}</span>
        <span className={styles.sideCount}>{r.count}</span>
      </span>
    );
  return (
    <span className={r.child ? `${avg.run} ${styles.childRun}` : avg.run}>
      <RunLetter index={r.index} letter={r.letter} />
      <span className={avg.runName}>{r.name}</span>
      {r.baseline ? <BaselineTag /> : null}
    </span>
  );
}

function averagesColumns(metrics: string[], noun: 'Run' | 'Pass'): Column<AvgRow>[] {
  return [
    {
      id: 'run',
      header: noun,
      label: noun,
      pin: 'start',
      hideable: false,
      maxWidth: 320,
      cell: (r) => <RunCellMock r={r} />,
    },
    ...metrics.map((m): Column<AvgRow> => ({
      id: `metric:${m}`,
      header: m,
      label: m,
      align: 'center',
      flex: true,
      minWidth: 230,
      cell: (r) => <MetricValueCell cell={r.metrics[m]!} metric={m} />,
    })),
    {
      id: 'latency',
      header: <BoltLabel label="Avg latency" />,
      label: 'Avg latency',
      align: 'center',
      flex: true,
      minWidth: 160,
      cell: (r) => (
        <span className={avg.cell} data-split="">
          <span className={avg.value}>{r.latency}</span>
          <span className={avg.after}>
            {r.latencyChange ? (
              <span className={avg.change} data-verdict={r.latencyChange.verdict}>
                {r.latencyChange.text}
              </span>
            ) : null}
          </span>
        </span>
      ),
    },
    {
      id: 'median',
      header: <BoltLabel label="Median latency" />,
      label: 'Median latency',
      align: 'center',
      mono: true,
      cell: (r) => r.median,
    },
    {
      id: 'errors',
      header: 'Errors',
      label: 'Errors',
      align: 'center',
      mono: true,
      cell: (r) => (
        <span className={avg.errors} data-tone={r.errors ? 'danger' : undefined}>
          {r.errors}
        </span>
      ),
    },
    { id: 'items', header: 'Items', label: 'Items', align: 'center', mono: true, cell: (r) => r.items },
  ];
}

function AveragesTable({
  rows,
  metrics,
  noun,
  children,
}: {
  rows: AvgRow[];
  metrics: string[];
  noun: 'Run' | 'Pass';
  children?: Record<string, AvgRow[]>;
}) {
  const [open, setOpen] = useState<Set<string | number>>(() => new Set(Object.keys(children ?? {})));
  return (
    <div className={avg.tableCard}>
      <DataTable<AvgRow>
        aria-label={`Per-${noun.toLowerCase()} averages`}
        columns={averagesColumns(metrics, noun)}
        rows={rows}
        rowKey={(r) => r.key}
        density="compact"
        densityLocked
        columnMenu={false}
        stripe="report"
        hoverEdge
        variant="embedded"
        stickyHeader={false}
        responsive="scroll"
        {...(children
          ? {
              expanded: open,
              onExpandedChange: (k: Set<string | number>) => setOpen(new Set(k)),
              canExpand: (r: AvgRow) => r.kind === 'side',
              childRows: (r: AvgRow) =>
                children[r.key] ? { rows: children[r.key]!, detail: false } : undefined,
              childLabel: (r: AvgRow, parent: AvgRow) => `${r.name}, a run of side ${parent.letter}`,
              renderExpanded: () => null,
              expandLabel: (r: AvgRow, isOpen: boolean) =>
                `${isOpen ? 'Collapse' : 'Expand'} side ${r.letter}`,
            }
          : {})}
      />
    </div>
  );
}

function PassToggleMock() {
  return (
    <SegmentedControl<'run' | 'each'>
      label="Repeat run columns"
      value="each"
      onChange={noop}
      options={[
        { value: 'run', label: 'Run average' },
        { value: 'each', label: 'Each pass' },
      ]}
    />
  );
}

interface Winner {
  index: number;
  name: string;
  wins: number;
  share: string;
}

/** The Overview's Winner breakdown card (OverviewTab markup and CSS). */
function WinnerCard({ winners, ties, tieShare }: { winners: Winner[]; ties: number; tieShare: string }) {
  return (
    <ChartCard title="Winner breakdown" slot={false}>
      <div className={ov.winBody}>
        <div className={ov.winBar}>
          {winners.map((w) =>
            w.wins ? (
              <button
                key={w.index}
                type="button"
                className={ov.winSeg}
                style={{ flexGrow: w.wins, '--run': `var(--chart-${w.index + 1})` } as CSSProperties}
              >
                <span>{w.wins}</span>
              </button>
            ) : null,
          )}
          {ties ? (
            <button type="button" className={ov.winSeg} data-tie="" style={{ flexGrow: ties }}>
              <span>{ties}</span>
            </button>
          ) : null}
        </div>
        <ul className={ov.legend}>
          {winners.map((w) => (
            <li key={w.index}>
              <RunTag index={w.index} name={w.name} bare />
              <b>{w.wins}</b>
              <span className={ov.share}>{w.share}</span>
            </li>
          ))}
          <li>
            <span className={ov.tieName}>Ties</span>
            <b>{ties}</b>
            <span className={ov.share}>{tieShare}</span>
          </li>
        </ul>
      </div>
    </ChartCard>
  );
}

function Shot({ children, width = 2344 }: { children: ReactNode; width?: number }) {
  return (
    <div className={styles.page}>
      <div className={styles.shot} data-shot="" style={{ inlineSize: width }}>
        {children}
      </div>
    </div>
  );
}

/* ───────────────────────────── D3: Overview, different runs (J5) ───────────────────────────── */

const J5_COPY = repeatCopy(5, true, 100, DIR);
/** The Max@k help of OverviewTab. */
const MAX_HELP = (noun: 'runs' | 'passes', n: number) =>
  `The highest score of each item across the ${n} ${noun}, averaged over the items: the score you get by keeping the best ${noun === 'passes' ? 'pass' : 'run'} per item.`;

const J5_SHARED: StatTile[] = [
  {
    key: 'pass_at_k',
    label: 'Right in any run',
    help: `${J5_COPY.passAtK} (Pass@5)`,
    value: '100.0%',
    meaning: 'Items that at least 1 of the 5 runs got right',
    band: band(1),
  },
  {
    key: 'pass_hat_k',
    label: 'Right in every run',
    help: `${J5_COPY.passHatK} (Pass^5)`,
    value: '8.3%',
    meaning: 'Items that all 5 runs got right',
    band: band(1 / 12),
  },
  {
    key: 'consistency',
    label: 'Consistency',
    help: J5_COPY.consistency,
    value: '33.3%',
    meaning: 'How often the 5 runs agree on pass or fail',
    band: band(1 / 3),
  },
  {
    key: 'reliability',
    label: 'Reliability',
    help: J5_COPY.reliability,
    value: '61.7%',
    meaning: 'Chance an item passes, over items solved at least once',
    band: band(0.617),
  },
];

const J5_TODAY_REST: StatTile[] = [
  {
    key: 'max_at_k',
    label: 'Max@5',
    help: MAX_HELP('runs', 5),
    value: '100.0%',
    meaning: 'Best score per item across 5 runs, averaged',
    band: band(1),
  },
  J5_SHARED[2]!,
  J5_SHARED[3]!,
  {
    key: 'avg',
    label: 'Avg score',
    help: J5_COPY.avgScore,
    value: '61.7%',
    meaning: 'Mean of correct over all runs',
    band: band(0.617),
  },
  {
    key: 'latency',
    label: 'Avg latency',
    help: J5_COPY.avgLatency,
    value: '1.9s',
    meaning: 'Mean time per item and run',
  },
  {
    key: 'errors',
    label: 'Errors',
    help: J5_COPY.errors,
    value: '0',
    meaning: 'Item runs that failed to produce a result',
  },
];

const J5_DIST = [0, 0, 3, 6, 2, 1];
const D3_DESC = 'Pass rates and how many runs got each item right for correct. Higher is better.';

function J5Dist() {
  return <PassCountCard counts={J5_DIST} noun="runs" selected={null} onPick={noop} />;
}

function D3A() {
  return (
    <Shot>
      <ReportSection id="compare-overview" part="section-overview" title="Overview" description={D3_DESC}>
        <div className={ov.stack}>
          <StatTiles aria-label="Comparison statistics" items={J5_SHARED} />
          <div className={styles.fullChart}>
            <J5Dist />
          </div>
        </div>
      </ReportSection>
    </Shot>
  );
}

function D3ABeside() {
  return (
    <Shot>
      <ReportSection id="compare-overview" part="section-overview" title="Overview" description={D3_DESC}>
        <div className={ov.twoUp}>
          <div className={styles.quad}>
            <StatTiles aria-label="Comparison statistics" items={J5_SHARED} />
          </div>
          <J5Dist />
        </div>
      </ReportSection>
    </Shot>
  );
}

function D3B() {
  return (
    <Shot>
      <ReportSection id="compare-overview" part="section-overview" title="Overview" description={D3_DESC}>
        <div className={ov.stack}>
          <StatTiles
            aria-label="Comparison statistics"
            items={[J5_SHARED[0]!, J5_SHARED[1]!, ...J5_TODAY_REST]}
          />
          <div className={styles.fullChart}>
            <J5Dist />
          </div>
        </div>
      </ReportSection>
    </Shot>
  );
}

/* ───────────────────────────── D6: cohort averages (C) ───────────────────────────── */

const C_METRICS = ['correct', 'table_match'];
const d = (text: string, verdict: Verdict, up: number, down: number): Delta => ({ text, verdict, up, down });
const run = (
  key: string,
  index: number,
  correct: MetricCell,
  tm: MetricCell,
  latency: string,
  median: string,
  latencyChange?: AvgRow['latencyChange'],
  baseline = false,
): AvgRow => ({
  key,
  kind: 'run',
  child: true,
  index,
  letter: key.toUpperCase(),
  name: `seed-json-${key}`,
  baseline,
  metrics: { correct, table_match: tm },
  latency,
  latencyChange,
  median,
  errors: 0,
  items: 12,
});

const C_SIDES: AvgRow[] = [
  {
    key: 'side-a',
    kind: 'side',
    index: 0,
    letter: 'A',
    name: 'seed-json-a',
    count: '3 runs',
    metrics: { correct: { mean: 0.3611 }, table_match: { mean: 0.6042 } },
    latency: '1.9s',
    median: '1.9s',
    errors: 0,
    items: 12,
  },
  {
    key: 'side-b',
    kind: 'side',
    index: 1,
    letter: 'B',
    name: 'seed-json-b',
    count: '3 runs',
    metrics: {
      correct: {
        mean: 0.8333,
        side: { text: '+47.2 pts', verdict: 'improved', noise: 'beyond noise ±19.6' },
      },
      table_match: {
        mean: 0.8611,
        side: { text: '+25.7 pts', verdict: 'improved', noise: 'beyond noise ±20.1' },
      },
    },
    latency: '1.9s',
    latencyChange: { text: '0%', verdict: 'flat' },
    median: '1.9s',
    errors: 0,
    items: 12,
  },
];

const C_RUNS: Record<string, AvgRow[]> = {
  'side-a': [
    run('a1', 0, { mean: 0.5 }, { mean: 0.5625 }, '1.9s', '2.0s', undefined, true),
    run(
      'a2',
      1,
      { mean: 0.5, delta: d('0.0 pts', 'within_noise', 3, 3) },
      { mean: 0.7292, delta: d('+16.7 pts', 'within_noise', 5, 3) },
      '1.8s',
      '1.8s',
      { text: '8% faster', verdict: 'faster' },
    ),
    run(
      'a3',
      2,
      { mean: 0.0833, delta: d('−41.7 pts', 'regressed', 0, 5) },
      { mean: 0.5208, delta: d('−4.2 pts', 'within_noise', 2, 4) },
      '1.9s',
      '2.0s',
      { text: '0%', verdict: 'flat' },
    ),
  ],
  'side-b': [
    run(
      'b1',
      3,
      { mean: 0.9167, delta: d('+41.7 pts', 'improved', 5, 0) },
      { mean: 0.9167, delta: d('+35.4 pts', 'within_noise', 5, 1) },
      '2.0s',
      '1.9s',
      { text: '1% slower', verdict: 'flat' },
    ),
    run(
      'b2',
      4,
      { mean: 0.8333, delta: d('+33.3 pts', 'within_noise', 5, 1) },
      { mean: 0.9167, delta: d('+35.4 pts', 'within_noise', 6, 1) },
      '2.0s',
      '2.0s',
      { text: '2% slower', verdict: 'flat' },
    ),
    run(
      'b3',
      5,
      { mean: 0.75, delta: d('+25.0 pts', 'within_noise', 4, 1) },
      { mean: 0.75, delta: d('+18.8 pts', 'within_noise', 4, 1) },
      '1.7s',
      '1.6s',
      { text: '12% faster', verdict: 'faster' },
    ),
  ],
};

function D6A() {
  return (
    <Shot>
      <ReportSection
        id="compare-averages"
        part="section-averages"
        title="Per-run averages"
        description="Each side, then each of its runs against the baseline. Press a count to filter the items."
      >
        <AveragesTable rows={C_SIDES} metrics={C_METRICS} noun="Run" children={C_RUNS} />
      </ReportSection>
    </Shot>
  );
}

/* ───────────────────────────── D8: the hero of J5 ───────────────────────────── */

const J5_RUNS = [
  'A  seed-json-b3',
  'B  seed-json-b2',
  'C  seed-json-b1',
  'D  seed-json-a3',
  'E  seed-json-a2',
];
const runItems = J5_RUNS.map((label, i) => ({ key: `r${i}`, label }));

function PickRun({ label, value }: { label: string; value: string }) {
  return (
    <span className={selCss.inlineLabel}>
      <span aria-hidden="true">{label}</span>
      <Select
        label={label}
        hideLabel
        value={value}
        onChange={noop}
        items={runItems}
        width="max-content"
        wrapValue
      />
    </span>
  );
}

function J5Hero({
  view,
  candidate = false,
  sweepOff = false,
}: {
  view: 'compare' | 'sweep';
  candidate?: boolean;
  sweepOff?: boolean;
}) {
  return (
    <Card as="section" aria-label="Comparison summary" className={heroStyles.hero} data-part="title-block">
      <div className={heroStyles.heroBody}>
        <div className={`${heroStyles.top} ${heroCss.titleRow}`}>
          <div className={heroStyles.headline}>
            <h1 className={heroStyles.name}>5 runs on seed-sql-json-set</h1>
            <CopyButton text="" label="Copy link to this comparison" icon="link" />
            <span className={heroStyles.status}>
              <RunStatusBadge status="completed" label="completed" />
            </span>
          </div>
          <div className={heroStyles.right}>
            <span className={styles.switchHost}>
              <SegmentedControl<'compare' | 'sweep'>
                label="View"
                value={view}
                onChange={noop}
                options={[
                  { value: 'compare', label: 'Compare' },
                  { value: 'sweep', label: 'Sweep', disabled: sweepOff },
                ]}
              />
              {sweepOff ? (
                <span className={`${tipCss.tooltip} ${styles.tip}`} role="tooltip">
                  Sweep compares two sides. Group the runs into sides, or compare two runs.
                </span>
              ) : null}
            </span>
            <PickRun label="Baseline" value="r4" />
            {candidate ? <PickRun label="Candidate" value="r1" /> : null}
            <LinkButton href="#" size="sm" variant="accent" icon={<Icon name="download" size={12} />}>
              Export HTML
            </LinkButton>
          </div>
        </div>
        <dl className={`${heroStyles.facts} ${heroCss.facts}`} aria-label="Comparison facts">
          <Fact label="Runs">
            <span className={heroStyles.mono}>5</span>
          </Fact>
          <Fact label="Task">
            <TaskTag name="seed_sql_json" />
          </Fact>
          <Fact label="Dataset">
            <DatasetVersionTag name="seed-sql-json-set" />
          </Fact>
          <Fact label="Models">
            <span className={heroCss.tags}>
              <span className={heroCss.tag}>
                <ModelTag name="model-a" series={2} />
              </span>
              <span className={heroCss.tag}>
                <ModelTag name="model-b" series={3} />
              </span>
            </span>
          </Fact>
          <Fact label="Owner">
            <UserName id="dev-user" name="Dev User" email="dev@local" />
          </Fact>
          <Fact label="Project">Run detail seed</Fact>
          <Fact label="Aligned items">
            <span className={heroStyles.mono}>12</span>
          </Fact>
        </dl>
      </div>
    </Card>
  );
}

const D8A = () => (
  <Shot>
    <J5Hero view="compare" />
  </Shot>
);
const D8ASweep = () => (
  <Shot>
    <J5Hero view="sweep" candidate />
  </Shot>
);
const D8B = () => (
  <Shot>
    <div className={styles.tipRoom}>
      <J5Hero view="compare" sweepOff />
    </div>
  </Shot>
);

/* ───────────────────────────── D13: what follows the filter (P, difficulty = hard) ───────────────────────────── */

const P_METRICS = ['accuracy', 'faithfulness'];
const P_COPY = repeatCopy(2, true, 100, DIR);

interface PSet {
  rows: AvgRow[];
  tiles: StatTile[];
  winners: Winner[];
  ties: number;
  tieShare: string;
  dist: number[];
}

function pTiles(v: {
  at: number;
  hat: number;
  max: number;
  cons: number;
  rel: number;
  avg: number;
  lat: string;
  err: number;
}): StatTile[] {
  return [
    {
      key: 'pass_at_k',
      label: 'Pass@2',
      help: P_COPY.passAtK,
      value: pct(v.at),
      meaning: 'Items that passed in at least 1 of 2 passes',
      band: band(v.at),
    },
    {
      key: 'pass_hat_k',
      label: 'Pass^2',
      help: P_COPY.passHatK,
      value: pct(v.hat),
      meaning: 'Items that passed in all 2 passes',
      band: band(v.hat),
    },
    {
      key: 'max_at_k',
      label: 'Max@2',
      help: MAX_HELP('passes', 2),
      value: pct(v.max),
      meaning: 'Best score per item across 2 passes, averaged',
      band: band(v.max),
    },
    {
      key: 'consistency',
      label: 'Consistency',
      help: P_COPY.consistency,
      value: pct(v.cons),
      meaning: 'How often the 2 passes agree',
      band: band(v.cons),
    },
    {
      key: 'reliability',
      label: 'Reliability',
      help: P_COPY.reliability,
      value: pct(v.rel),
      meaning: 'Chance an item passes',
      band: band(v.rel),
    },
    {
      key: 'avg',
      label: 'Avg score',
      help: P_COPY.avgScore,
      value: pct(v.avg),
      meaning: 'Mean of accuracy over all passes',
      band: band(v.avg),
    },
    {
      key: 'latency',
      label: 'Avg latency',
      help: P_COPY.avgLatency,
      value: v.lat,
      meaning: 'Mean time per item and pass',
    },
    {
      key: 'errors',
      label: 'Errors',
      help: P_COPY.errors,
      value: String(v.err),
      meaning: 'Item passes that failed',
      danger: v.err > 0,
    },
  ];
}

const passRow = (
  key: string,
  index: number,
  acc: MetricCell,
  faith: MetricCell,
  latency: string,
  median: string,
  errors: number,
  items: number,
  extra: Partial<AvgRow> = {},
): AvgRow => ({
  key,
  kind: 'run',
  index,
  letter: index === 0 ? 'A' : 'B',
  name: index === 0 ? 'Pass 1' : 'Pass 4',
  metrics: { accuracy: acc, faithfulness: faith },
  latency,
  median,
  errors,
  items,
  ...extra,
});

/** Today's numbers: every one of the 12 aligned items (live page). */
const P_ALL: PSet = {
  rows: [
    passRow('p1', 0, { mean: 0.75 }, { mean: 0.8232 }, '21.6s', '21.8s', 0, 12, { baseline: true }),
    passRow(
      'p4',
      1,
      { mean: 0.5833, delta: d('−16.7 pts', 'within_noise', 1, 3) },
      { mean: 0.7618, delta: d('−6.1 pts', 'within_noise', 3, 9) },
      '18.5s',
      '18.8s',
      1,
      12,
      { latencyChange: { text: '15% faster', verdict: 'faster' } },
    ),
  ],
  tiles: pTiles({
    at: 0.8333,
    hat: 0.5,
    max: 0.8333,
    cons: 0.6667,
    rel: 0.8,
    avg: 0.6667,
    lat: '20.1s',
    err: 1,
  }),
  winners: [
    { index: 0, name: 'Pass 1', wins: 3, share: '25.0%' },
    { index: 1, name: 'Pass 4', wins: 1, share: '8.3%' },
  ],
  ties: 8,
  tieShare: '66.7%',
  dist: [2, 4, 6],
};

/**
 * Recomputed from /api/compare for the 4 hard items (q-006, q-008, q-009, q-011) with the page's formulas: paired
 * diffs, Student's t band (n − 1 = 3 degrees of freedom), counts, latency of completed attempts, overview rates.
 */
const P_HARD: PSet = {
  rows: [
    passRow('p1', 0, { mean: 0.5 }, { mean: 0.7518 }, '20.9s', '20.9s', 0, 4, { baseline: true }),
    passRow(
      'p4',
      1,
      { mean: 0.25, delta: d('−25.0 pts', 'within_noise', 1, 2) },
      { mean: 0.6333, delta: d('−11.8 pts', 'within_noise', 1, 3) },
      '18.0s',
      '18.2s',
      0,
      4,
      { latencyChange: { text: '13% faster', verdict: 'faster' } },
    ),
  ],
  tiles: pTiles({ at: 0.75, hat: 0, max: 0.75, cons: 0.25, rel: 0.5, avg: 0.375, lat: '19.5s', err: 0 }),
  winners: [
    { index: 0, name: 'Pass 1', wins: 2, share: '50.0%' },
    { index: 1, name: 'Pass 4', wins: 1, share: '25.0%' },
  ],
  ties: 1,
  tieShare: '25.0%',
  dist: [1, 3, 0],
};

const P_OV = 'Pass rates, winners and how many passes got each item right for accuracy. Higher is better.';
const P_AVG = 'Each pass against the baseline. Press a count to filter the items.';

function PSections({ set, note, filtered }: { set: PSet; note?: string; filtered?: string }) {
  return (
    <div className={styles.sections}>
      <ReportSection
        id="compare-averages"
        part="section-averages"
        title="Per-pass averages"
        description={filtered ? `${P_AVG} ${filtered}` : P_AVG}
        scopeNote={note}
        aside={<PassToggleMock />}
      >
        <AveragesTable rows={set.rows} metrics={P_METRICS} noun="Pass" />
      </ReportSection>
      <ReportSection
        id="compare-overview"
        part="section-overview"
        title="Overview"
        description={filtered ? `${P_OV} ${filtered}` : P_OV}
        scopeNote={note}
      >
        <div className={ov.stack}>
          <StatTiles aria-label="Comparison statistics" items={set.tiles} />
          <div className={ov.twoUp}>
            <WinnerCard winners={set.winners} ties={set.ties} tieShare={set.tieShare} />
            <PassCountCard counts={set.dist} noun="passes" selected={null} onPick={noop} />
          </div>
        </div>
      </ReportSection>
    </div>
  );
}

const D13A = () => (
  <Shot>
    <PSections set={P_HARD} filtered="Only the 4 filtered items." />
  </Shot>
);

const D13B = () => (
  <Shot>
    <PSections set={P_ALL} note="All 12 items. The filter does not apply to this section." />
    <div className={styles.itemsHead} data-shot-items="">
      <ReportSection
        id="compare-items"
        part="section-items"
        title="Items"
        description="Every aligned item, side by side: inputs, outputs, scores and review metadata. Filters apply to this table and to the sections that say so."
        scopeNote="4 of 12 items"
      />
    </div>
  </Shot>
);

export const ROUND25C_PAGES: Record<string, { Page: () => ReactNode }> = {
  'd3-a': { Page: D3ABeside },
  'd3-a-alt': { Page: D3A },
  'd3-b': { Page: D3B },
  'd6-a': { Page: D6A },
  'd8-a': { Page: D8A },
  'd8-a-sweep': { Page: D8ASweep },
  'd8-b': { Page: D8B },
  'd13-a': { Page: D13A },
  'd13-b': { Page: D13B },
};

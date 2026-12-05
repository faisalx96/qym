/**
 * Round 25 mocks, agent MOCKA (design stage): the parts the J5 compare (5 runs, baseline seed-json-a2) would gain in
 * the proposals D1-A, D2-A and D4-B / D4-C. Each part renders alone at /__mock/round25a/<variant>?w=<px>; the picture
 * scripts copy the rendered part into the live compare page, so the proposal is seen in place. Real components only,
 * fixture data from the live J5 page (Per-run averages and its hover text). Nothing here reads the compare API.
 *
 *   d1-verdict  D1-A: one verdict row per candidate against the baseline, as a band of the compare hero
 *   d2-cells    D2-A: the Averages change with its mark (▲ / ▼ beyond noise, ≈ within) and the muted band
 *   d4-same     D4-C: the "Same for all 5 runs" line (every fact the five cards share)
 *   d4-table    D4-B: the line (Task, Dataset, Owner) and one platform DataTable of the runs
 */
import type { CSSProperties, ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useModelIndex } from '@/api/dashboard';
import { DatasetVersionTag } from '@/features/run-detail/components/DatasetChip';
import heroStyles from '@/features/run-detail/components/RunHero.module.css';
import { formatDurationMs, formatIsoDateTime } from '@/features/run-detail/lib/heroModel';
import { modelSeriesOf } from '@/features/runs-list/model';
import { CountButtons } from '@/features/compare/components/common';
import { RunTag } from '@/features/compare/components/RunTag';
import averages from '@/features/compare/components/panel/AveragesMatrix.module.css';
import { formatBand, formatDelta, type BaselineStats } from '@/features/compare/lib/baseline';
import {
  DataTable,
  IconButton,
  ModelTag,
  RunStatusBadge,
  ScoreValue,
  TaskTag,
  UserName,
  type Column,
} from '@/ui';
import styles from './Round25aMocks.module.css';

const noop = () => undefined;

/* ───────────────────────────── fixture: the J5 compare ───────────────────────────── */

const OWNER = { id: '2f12b377-5755-4acd-8a83-1b095cd6fe62', display_name: 'Dev User', email: 'dev@local' };
const STARTED = '2026-12-02T19:23:54.855392Z';

interface Run {
  /** Model index: the letter and colour of the run (E = 4 is the baseline, URL order). */
  index: number;
  id: string;
  name: string;
  model: string;
  baseline?: boolean;
}

/** In display order: the baseline first, then the URL order. */
const RUNS: Run[] = [
  {
    index: 4,
    id: 'ddf04b7d-5945-4c37-a99d-c78d340a9530',
    name: 'seed-json-a2',
    model: 'model-a',
    baseline: true,
  },
  { index: 0, id: 'c60834ec-2b90-4f90-a3d5-4377108be8cf', name: 'seed-json-b3', model: 'model-b' },
  { index: 1, id: '1fdfc7a5-0cdb-44dc-a9dd-5b8fb8517dc1', name: 'seed-json-b2', model: 'model-b' },
  { index: 2, id: '87ad6b5b-283b-4197-98ae-ac514ad42dce', name: 'seed-json-b1', model: 'model-b' },
  { index: 3, id: '8c05c5dd-85ed-4156-9728-054374bdbd13', name: 'seed-json-a3', model: 'model-a' },
];

function stats(
  mean: number,
  halfWidth: number,
  pValue: number,
  improved: number,
  regressed: number,
): BaselineStats {
  const verdict = Math.abs(mean) <= halfWidth ? 'within_noise' : mean > 0 ? 'improved' : 'regressed';
  return {
    paired: 12,
    counts: { improved, regressed, same: 12 - improved - regressed },
    mean,
    halfWidth,
    pValue,
    verdict,
  };
}

/** Per metric: the baseline mean, then each candidate's mean and paired stats (the live Averages hover text). */
const METRICS = {
  correct: {
    base: 0.5,
    rows: [
      { index: 0, mean: 0.75, s: stats(0.25, 0.55, 0.339, 6, 3) },
      { index: 1, mean: 0.8333, s: stats(0.3333, 0.414, 0.104, 5, 1) },
      { index: 2, mean: 0.9167, s: stats(0.4167, 0.327, 0.017, 5, 0) },
      { index: 3, mean: 0.0833, s: stats(-0.4167, 0.327, 0.017, 0, 5) },
    ],
  },
  table_match: {
    base: 0.729,
    rows: [
      { index: 0, mean: 0.75, s: stats(0.021, 0.471, 0.924, 4, 3) },
      { index: 1, mean: 0.917, s: stats(0.188, 0.366, 0.283, 4, 1) },
      { index: 2, mean: 0.917, s: stats(0.188, 0.339, 0.25, 3, 1) },
      { index: 3, mean: 0.521, s: stats(-0.208, 0.492, 0.372, 3, 5) },
    ],
  },
} as const;

const runOf = (index: number) => RUNS.find((r) => r.index === index)!;

/** The mock's frame: the width of the live container the part goes into (?w=), on the page ground. */
function Frame({ part, children }: { part: string; children: ReactNode }) {
  const [params] = useSearchParams();
  const w = Number(params.get('w')) || 1200;
  return (
    <div className={styles.frame} style={{ inlineSize: `${w}px` } as CSSProperties}>
      <div data-mock={part}>{children}</div>
    </div>
  );
}

/* ───────────────────────────── shared: the mark of a change ───────────────────────────── */

const GLYPH = { improved: '▲', regressed: '▼', within_noise: '≈', changed: 'Δ' } as const;

/** p as the Sweep headline writes it. */
const pText = (p: number) => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);

/* ───────────────────────────── D1-A: verdict rows in the hero ───────────────────────────── */

/**
 * recipe (D1-A): a band of the compare hero under its hairline (RunHero `.context`, as the cohort sides band). A muted
 * head line names the metric, its direction, the paired items and the baseline with its mean; then one row per
 * candidate: RunTag, mean (score colour), change in pts (coloured only beyond noise), the mark with its words, the
 * band and p (muted), and the improved / regressed count buttons. 5 runs = 4 rows of 24px.
 */
export function VerdictBand() {
  const m = METRICS.correct;
  const base = runOf(4);
  return (
    <div className={`${heroStyles.context} ${styles.verdicts}`} data-part="hero-verdicts">
      <p className={styles.verdictHead}>
        <span>correct</span>
        <span aria-hidden>·</span>
        <span>higher is better</span>
        <span aria-hidden>·</span>
        <span>12 paired items</span>
        <span aria-hidden>·</span>
        <span className={styles.verdictBase}>
          baseline
          <RunTag index={base.index} name={base.name} compact bare />
          <ScoreValue value={m.base} type="score" direction="maximize" digits={1} variant="plain" />
        </span>
      </p>
      <div className={styles.verdictRows} role="table" aria-label="Each run against the baseline on correct">
        {m.rows.map((row) => {
          const run = runOf(row.index);
          const v = row.s.verdict ?? 'within_noise';
          return (
            <div key={run.id} className={styles.verdictRow} role="row" data-verdict={v}>
              <span role="cell">
                <RunTag index={run.index} name={run.name} bare />
              </span>
              <span role="cell" className={styles.mean}>
                <ScoreValue value={row.mean} type="score" direction="maximize" digits={1} variant="plain" />
              </span>
              <span role="cell" className={styles.delta}>
                {formatDelta(row.s.mean!, 'score')}
              </span>
              <span role="cell" className={styles.mark}>
                <span aria-hidden>{GLYPH[v]}</span> {v === 'within_noise' ? 'within noise' : 'beyond noise'}
              </span>
              <span role="cell" className={styles.band}>
                noise {formatBand(row.s.halfWidth!, 'score')} · {pText(row.s.pValue!)}
              </span>
              <span role="cell">
                <CountButtons
                  stats={row.s}
                  direction="maximize"
                  label="correct"
                  active={null}
                  onToggle={noop}
                />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────────────────────── D2-A: the Averages change with its mark ───────────────────────────── */

/**
 * recipe (D2-A): the Averages change (AveragesMatrix `Change`) gains its mark and its band on the same line. Beyond
 * the 95% noise band: ▲ / ▼ and the change in the verdict colour; within it: ≈ and the change in the muted grey. The
 * band follows in muted mono ("±55.0"). The cell keeps its line and the row its height.
 */
export function MarkedChange({ s }: { s: BaselineStats }) {
  const v = s.verdict ?? 'within_noise';
  return (
    <span className={`${averages.change} ${styles.marked}`} data-part="averages-delta" data-verdict={v}>
      <span aria-hidden>{GLYPH[v]}</span> {formatDelta(s.mean!, 'score')}
      <span className={styles.changeBand}>{formatBand(s.halfWidth!, 'score')}</span>
    </span>
  );
}

/** The eight metric changes of the J5 table in the live DOM order (row by row: correct, then table_match). */
function ChangeCells() {
  const cells = METRICS.correct.rows.flatMap((row, i) => [row.s, METRICS.table_match.rows[i]!.s]);
  return (
    <div className={styles.cells}>
      {cells.map((s, i) => (
        <MarkedChange key={i} s={s} />
      ))}
    </div>
  );
}

/* ───────────────────────────── D4: what the runs share ───────────────────────────── */

/**
 * recipe (D4-B / D4-C): one quiet line above the runs: "Same for all 5 runs:" then each shared fact as its label
 * (muted) and the hero's tag or value. D4-C also moves the shared Started and Runtime here (the cards then show only
 * what differs); D4-B keeps them as table columns.
 */
export function SameForAll({ withTimes }: { withTimes?: boolean }) {
  return (
    <p className={styles.same} data-part="runs-same">
      <span className={styles.sameLead}>Same for all 5 runs:</span>
      <span className={styles.sameFact}>
        <span className={styles.sameLabel}>Task</span>
        <TaskTag name="seed_sql_json" />
      </span>
      <span className={styles.sep} aria-hidden>
        ·
      </span>
      <span className={styles.sameFact}>
        <span className={styles.sameLabel}>Dataset</span>
        <DatasetVersionTag name="seed-sql-json-set" />
      </span>
      <span className={styles.sep} aria-hidden>
        ·
      </span>
      <span className={styles.sameFact}>
        <span className={styles.sameLabel}>Owner</span>
        <UserName id={OWNER.id} name={OWNER.display_name} email={OWNER.email} />
      </span>
      {withTimes ? (
        <>
          <span className={styles.sep} aria-hidden>
            ·
          </span>
          <span className={styles.sameFact}>
            <span className={styles.sameLabel}>Started</span>
            <span className={styles.sameValue}>{formatIsoDateTime(STARTED)}</span>
          </span>
          <span className={styles.sep} aria-hidden>
            ·
          </span>
          <span className={styles.sameFact}>
            <span className={styles.sameLabel}>Runtime</span>
            <span className={`${styles.sameValue} ${heroStyles.mono}`}>{formatDurationMs(0.004)}</span>
          </span>
        </>
      ) : null}
    </p>
  );
}

/* ───────────────────────────── D4-B: the runs as one DataTable ───────────────────────────── */

/** A value that is the same on every run: muted, so the column that differs reads first. */
const Same = ({ children, mono }: { children: ReactNode; mono?: boolean }) => (
  <span className={styles.sameCell} data-mono={mono ? '' : undefined}>
    {children}
  </span>
);

/**
 * recipe (D4-B): the Runs section as one platform DataTable in the Averages table's card (the By pass recipe): the
 * baseline first with its Baseline tag; Run (RunTag, a link to the run), Model, Status, Items, Completed, Errors,
 * Started, Runtime; then the ⋯ menu and the remove X (the cards' 24px IconButtons). A column whose values are equal on
 * every run is muted; a column that differs keeps full contrast.
 */
function RunsTable() {
  const modelIndex = useModelIndex('rd-seed');
  const columns: Column<Run>[] = [
    {
      id: 'run',
      header: 'Run',
      label: 'Run',
      pin: 'start',
      hideable: false,
      cell: (r) => (
        <Link className={styles.runLink} to={`/projects/rd-seed/runs/${r.id}`} data-row-primary>
          <RunTag index={r.index} name={r.name} baseline={r.baseline} bare />
        </Link>
      ),
    },
    {
      id: 'model',
      header: 'Model',
      label: 'Model',
      cell: (r) => (
        <ModelTag name={r.model} title={r.model} series={modelSeriesOf(modelIndex, r.model, false)} />
      ),
    },
    {
      id: 'status',
      header: 'Status',
      label: 'Status',
      cell: () => (
        <Same>
          <RunStatusBadge status="COMPLETED" label="Completed" />
        </Same>
      ),
    },
    { id: 'items', header: 'Items', label: 'Items', align: 'center', cell: () => <Same mono>12</Same> },
    {
      id: 'completed',
      header: 'Completed',
      label: 'Completed',
      align: 'center',
      cell: () => <Same mono>12</Same>,
    },
    { id: 'errors', header: 'Errors', label: 'Errors', align: 'center', cell: () => <Same mono>0</Same> },
    {
      id: 'started',
      header: 'Started',
      label: 'Started',
      cell: () => <Same>{formatIsoDateTime(STARTED)}</Same>,
    },
    {
      id: 'runtime',
      header: 'Runtime',
      label: 'Runtime',
      align: 'center',
      cell: () => <Same mono>{formatDurationMs(0.004)}</Same>,
    },
    {
      id: 'actions',
      header: '',
      label: 'Actions',
      align: 'end',
      cell: (r) => (
        <span className={styles.rowEnd}>
          <span className={styles.menuSlot}>
            {r.baseline ? null : <IconButton label={`Actions for ${r.name}`} icon="more" />}
          </span>
          <IconButton label={`Remove ${r.name} from the comparison`} icon="close" tone="reject" />
        </span>
      ),
    },
  ];
  return (
    <div className={styles.runsBlock}>
      <SameForAll />
      <div className={averages.tableCard}>
        <DataTable<Run>
          aria-label="Runs in this comparison"
          columns={columns}
          rows={RUNS}
          rowKey={(r) => r.id}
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
    </div>
  );
}

/* ───────────────────────────── pages ───────────────────────────── */

export const ROUND25A_PAGES: Record<string, { Page: () => ReactNode }> = {
  'd1-verdict': {
    Page: () => (
      <Frame part="d1-verdict">
        <VerdictBand />
      </Frame>
    ),
  },
  'd2-cells': {
    Page: () => (
      <Frame part="d2-cells">
        <ChangeCells />
      </Frame>
    ),
  },
  'd4-same': {
    Page: () => (
      <Frame part="d4-same">
        <SameForAll withTimes />
      </Frame>
    ),
  },
  'd4-table': {
    Page: () => (
      <Frame part="d4-table">
        <RunsTable />
      </Frame>
    ),
  },
};

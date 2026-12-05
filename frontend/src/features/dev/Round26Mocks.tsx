/**
 * Round 26 (MOCK2) design-stage mocks: what each Compare entry of the run page does (D5), a simpler Runs section for
 * the compare view (D4) and the Status of a repeated item (D7). Real platform components and the real CSS modules of
 * the run page and the compare view, on fixture data read from the live seed pages. Dev only, at
 * /__mock/round26/<variant>. Nothing here reads an API.
 *
 * D5  d5-menu, d5-menu-disabled          the run hero with the Compare split menu open
 *     d5-ref-hero                        the compare hero when the reference run is the baseline
 *     d5-passes, d5-passes-picked        the pass picker (Dialog + DataTable with row selection)
 *     d5-runs, d5-runs-picked, d5-runs-empty   the run picker
 * D4  d4-D, d4-E (?set=j5|p|s|n2|n8&w=<px>)   the Runs section: simpler cards, or cards merged with the averages
 * D7  d7-current, d7-A, d7-B, d7-C       the Status column of an item with 12 passes
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ActionTile,
  Button,
  Card,
  CopyButton,
  DataTable,
  Dialog,
  DropdownMenu,
  EmptyState,
  Icon,
  IconButton,
  InlineNotice,
  LinkButton,
  ModelTag,
  ReportSection,
  RunStatusBadge,
  ScoreValue,
  SearchField,
  SegmentedControl,
  Select,
  StatStrip,
  StateTag,
  Tag,
  TaskTag,
  Text,
  UserName,
  type CardSeries,
  type Column,
  type MenuItemSpec,
} from '@/ui';
import { AnalysisSpark } from '@/features/runs-list/AnalyzeAction';
import { DatasetVersionTag } from '@/features/run-detail/components/DatasetChip';
import { Fact } from '@/features/run-detail/components/RunHero';
import heroCss from '@/features/run-detail/components/RunHero.module.css';
import pagerCss from '@/features/run-detail/components/RunPager.module.css';
import runItems from '@/features/run-detail/components/ItemsSection.module.css';
import { BaselineTag, RunTag } from '@/features/compare/components/RunTag';
import { CountButtons } from '@/features/compare/components/common';
import cmpHero from '@/features/compare/components/CompareHero.module.css';
import selBar from '@/features/compare/components/SelectionBar.module.css';
import avg from '@/features/compare/components/panel/AveragesMatrix.module.css';
import { formatBand, formatDelta, type BaselineStats } from '@/features/compare/lib/baseline';
import css from './Round26Mocks.module.css';

const noop = () => undefined;
type Key = string | number;

/* ───────────────────────────── seed data ───────────────────────────── */

const RUN_ID = '68a54b96-226f-4c60-a815-a94a36d60df9';
const REF_ID = '0dd55709-65a3-4797-9c2d-05797605b3c9';
const OWNER = { id: '2f12b377-5755-4acd-8a83-1b095cd6fe62', name: 'Dev User', email: 'dev@local' };

/** The 12 passes of RUN (the live Per-pass averages, "Each pass"). */
interface PassRow {
  pass: number;
  accuracy: number;
  faithfulness: number;
  latency: string;
  errors: number;
}
const PASSES: PassRow[] = [
  [0.75, 0.823, '21.6s', 0],
  [0.667, 0.739, '18.4s', 0],
  [0.833, 0.818, '18.6s', 0],
  [0.583, 0.762, '18.5s', 1],
  [0.833, 0.819, '17.9s', 0],
  [0.667, 0.756, '18.2s', 0],
  [0.833, 0.804, '18.1s', 0],
  [0.667, 0.733, '18.3s', 0],
  [0.833, 0.783, '18.5s', 0],
  [0.667, 0.705, '18.3s', 0],
  [0.833, 0.822, '18.4s', 0],
  [0.667, 0.766, '18.9s', 0],
].map(([a, f, l, e], i) => ({
  pass: i + 1,
  accuracy: a as number,
  faithfulness: f as number,
  latency: l as string,
  errors: e as number,
}));

/** Runs of seed_sql_json on seed-sql-json-set, newest first. a2 is "this run". c1 and c2 are fixtures (model-c). */
interface OtherRun {
  id: string;
  name: string;
  model: string;
  series: CardSeries;
  started: string;
  correct: number | null;
  status: 'COMPLETED' | 'RUNNING' | 'FAILED';
  items: string;
  self?: boolean;
}
const THIS_RUN: OtherRun = {
  id: 'ddf04b7d',
  name: 'seed-json-a2',
  model: 'model-a',
  series: 1,
  started: 'Dec 2, 2026, 22:23',
  correct: 0.5,
  status: 'COMPLETED',
  items: '12',
  self: true,
};
const OTHER_RUNS: OtherRun[] = [
  {
    id: 'c2',
    name: 'seed-json-c2',
    model: 'model-c',
    series: 3,
    started: 'Dec 3, 2026, 09:12',
    correct: null,
    status: 'FAILED',
    items: '0 of 12',
  },
  {
    id: 'c1',
    name: 'seed-json-c1',
    model: 'model-c',
    series: 3,
    started: 'Dec 3, 2026, 09:04',
    correct: 0.667,
    status: 'RUNNING',
    items: '9 of 12',
  },
  {
    id: 'c60834ec',
    name: 'seed-json-b3',
    model: 'model-b',
    series: 2,
    started: 'Dec 2, 2026, 22:41',
    correct: 0.75,
    status: 'COMPLETED',
    items: '12',
  },
  {
    id: '1fdfc7a5',
    name: 'seed-json-b2',
    model: 'model-b',
    series: 2,
    started: 'Dec 2, 2026, 22:37',
    correct: 0.833,
    status: 'COMPLETED',
    items: '12',
  },
  {
    id: '87ad6b5b',
    name: 'seed-json-b1',
    model: 'model-b',
    series: 2,
    started: 'Dec 2, 2026, 22:33',
    correct: 0.917,
    status: 'COMPLETED',
    items: '12',
  },
  {
    id: '8c05c5dd',
    name: 'seed-json-a3',
    model: 'model-a',
    series: 1,
    started: 'Dec 2, 2026, 22:29',
    correct: 0.083,
    status: 'COMPLETED',
    items: '12',
  },
  {
    id: 'b42aad43',
    name: 'seed-json-a1',
    model: 'model-a',
    series: 1,
    started: 'Dec 2, 2026, 22:19',
    correct: 0.5,
    status: 'COMPLETED',
    items: '12',
  },
];

const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const pct0 = (v: number) => `${Math.round(v * 100)}%`;

/* ───────────────────────────── D5-1: the run hero, Compare split menu ───────────────────────────── */

function compareEntries(reference: boolean): MenuItemSpec[] {
  return [
    reference
      ? {
          id: 'cmp-reference',
          label: 'With the reference run',
          description: '0dd55709 · approved for end_to_end on Test Set',
          icon: <ActionTile icon="star" />,
        }
      : {
          id: 'cmp-reference',
          label: 'With the reference run',
          description: 'No reference: no approved, official or earlier run of this task and dataset',
          disabled: true,
          disabledReason: 'This task and dataset have no approved, official or earlier run',
          icon: <ActionTile icon="star" />,
        },
    {
      id: 'cmp-passes',
      label: 'Passes of this run…',
      description: 'Pick 2 or more of the 12 passes',
      icon: <ActionTile icon="split" />,
    },
    {
      id: 'cmp-runs',
      label: 'Other runs of this task and dataset…',
      description: '1 other run of end_to_end on Test Set',
      icon: <ActionTile icon="list" />,
    },
  ];
}

function actionsMenu(): MenuItemSpec[] {
  return [
    {
      id: 'analyze',
      label: 'Open auto-analysis',
      tone: 'meta',
      icon: <ActionTile tone="meta" icon={<AnalysisSpark filled={false} />} />,
    },
    { id: 'submit', label: 'Submit', icon: <ActionTile icon="send" /> },
    { id: 'export', label: 'Export HTML', icon: <ActionTile icon="html-file" /> },
  ];
}

function Pager() {
  return (
    <nav className={pagerCss.pager} aria-label="Previous and next run">
      <span className={pagerCss.step}>
        <Icon name="chevron-left" size={12} />
      </span>
      <span className={pagerCss.pos}>
        <span className={pagerCss.num}>11</span> of 54
      </span>
      <span className={pagerCss.step}>
        <Icon name="chevron-right" size={12} />
      </span>
    </nav>
  );
}

function RunHeroMock({ reference }: { reference: boolean }) {
  return (
    <div className={css.heroPage}>
      <Card as="section" aria-label="Run summary" className={heroCss.hero}>
        <div className={heroCss.heroBody}>
          <div className={heroCss.top}>
            <div className={heroCss.headline}>
              <h1 className={heroCss.name} data-id="">
                {RUN_ID}
              </h1>
              <Tag kind="count">×12</Tag>
              <CopyButton text={RUN_ID} label="Copy run id" />
              <span className={heroCss.status}>
                <RunStatusBadge status="COMPLETED" label="Completed" />
              </span>
            </div>
            <div className={heroCss.right}>
              <Button size="sm" variant="neutral" icon={<Icon name="bookmark" size={12} />}>
                Bookmark
              </Button>
              <span className={css.split} data-part="compare-split">
                <Button size="sm" variant="neutral" icon={<Icon name="split" size={12} />}>
                  Compare
                </Button>
                <DropdownMenu
                  label="Compare"
                  isOpen
                  placement="bottom end"
                  trigger={
                    <Button size="sm" variant="neutral" aria-label="Ways to compare">
                      <Icon name="chevron-down" size={12} />
                    </Button>
                  }
                  items={compareEntries(reference)}
                  onAction={noop}
                />
              </span>
              <DropdownMenu
                label="Run actions"
                trigger={
                  <Button size="sm" variant="neutral" icon={<Icon name="more" size={14} />}>
                    Actions
                  </Button>
                }
                items={actionsMenu()}
                onAction={noop}
              />
              <Pager />
            </div>
          </div>
          <dl className={heroCss.facts}>
            <Fact label="Task">
              <TaskTag name="end_to_end" />
            </Fact>
            <Fact label="Dataset">
              <DatasetVersionTag name="Test Set" />
            </Fact>
            <Fact label="Model">
              <ModelTag name="atlas-4-31B" series={1} />
            </Fact>
            <Fact label="Owner">
              <UserName name="Dev User" />
            </Fact>
            <Fact label="Project">Run detail seed</Fact>
            <Fact label="Started">Nov 22, 2026, 19:02</Fact>
            <Fact label="Runtime">
              <span className={heroCss.mono}>58m</span>
            </Fact>
          </dl>
        </div>
      </Card>
    </div>
  );
}

/* ───────────────────────────── D5-2: the compare hero with the reference as baseline ───────────────────────────── */

/**
 * recipe (D5-2): the live CompareHero, plus one InlineNotice in its Notices slot when the baseline is the task's
 * reference run. The notice names the run, why it is the reference (approved / official / the earliest run) and how
 * to change the baseline. Nothing else on the page changes: the baseline card and row keep their Baseline tag.
 */
function CompareHeroRef() {
  return (
    <div className={css.heroPage}>
      <Card as="section" aria-label="Comparison summary" className={heroCss.hero} data-shot="hero">
        <div className={heroCss.heroBody}>
          <div className={`${heroCss.top} ${cmpHero.titleRow}`}>
            <div className={heroCss.headline}>
              <h1 className={heroCss.name}>
                <span className={cmpHero.titleId} data-id="">
                  {RUN_ID}
                </span>{' '}
                vs{' '}
                <span className={cmpHero.titleId} data-id="">
                  {REF_ID}
                </span>
              </h1>
              <CopyButton text={REF_ID} label="Copy link to this comparison" icon="link" />
            </div>
            <div className={heroCss.right}>
              <span className={selBar.inlineLabel}>
                <span aria-hidden="true">Baseline</span>
                <Select
                  label="Baseline"
                  hideLabel
                  value="ref"
                  onChange={noop}
                  items={[
                    { key: 'ref', label: `M  ${REF_ID}` },
                    { key: 'run', label: `A  ${RUN_ID}` },
                  ]}
                  width="max-content"
                  wrapValue
                />
              </span>
              <Button size="sm" variant="accent" icon={<Icon name="download" size={12} />}>
                Export HTML
              </Button>
            </div>
          </div>
          <InlineNotice tone="info" icon="star" lead="Reference run.">
            0dd55709 is the approved run of end_to_end on Test Set, so it is the baseline. To compare against
            this run instead, change Baseline.
          </InlineNotice>
          <dl className={`${heroCss.facts} ${cmpHero.facts}`} aria-label="Comparison facts">
            <Fact label="Runs">
              <span className={heroCss.mono}>2</span>
            </Fact>
            <Fact label="Task">
              <TaskTag name="end_to_end" />
            </Fact>
            <Fact label="Dataset">
              <DatasetVersionTag name="Test Set" />
            </Fact>
            <Fact label="Model">
              <ModelTag name="atlas-4-31B" series={1} />
            </Fact>
            <Fact label="Owner">
              <UserName id={OWNER.id} name={OWNER.name} />
            </Fact>
            <Fact label="Project">Run detail seed</Fact>
            <Fact label="Aligned items">
              <span className={heroCss.mono}>12</span>
            </Fact>
          </dl>
        </div>
      </Card>
    </div>
  );
}

/* ───────────────────────────── D5-3: the pass picker ───────────────────────────── */

/** The dialog alone on a clear page: the picture script lays the page over a dimmed live run page. */
function DialogStage({ children }: { children: ReactNode }) {
  return <div className={css.stage}>{children}</div>;
}

function compareLabel(n: number, noun: 'pass' | 'run'): string {
  const plural = noun === 'pass' ? 'passes' : 'runs';
  return n >= 2 ? `Compare ${n} ${plural}` : `Compare ${plural}`;
}

/** recipe: the picker's footer: Baseline (the compare's BaselineSelect), a guidance text, Cancel, the primary button. */
function PickerFooter({
  noun,
  count,
  baseline,
  options,
  need,
}: {
  noun: 'pass' | 'run';
  count: number;
  baseline: string | null;
  options: { key: string; label: string }[];
  need: string;
}) {
  const ready = count >= 2;
  return (
    <div className={css.footer}>
      <span className={selBar.inlineLabel}>
        <span aria-hidden="true">Baseline</span>
        <Select
          label="Baseline"
          hideLabel
          value={baseline}
          onChange={noop}
          items={options}
          placeholder={noun === 'pass' ? 'First ticked pass' : 'This run'}
          isDisabled={!ready}
          width="max-content"
        />
      </span>
      <Text variant="sm" tone="muted">
        {ready ? `${count} ${noun === 'pass' ? 'passes' : 'runs'} ticked` : need}
      </Text>
      <span className={css.footerEnd}>
        <Button variant="neutral" size="md">
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          icon={<Icon name="split" size={12} />}
          isDisabled={!ready}
          disabledReason={need}
        >
          {compareLabel(count, noun)}
        </Button>
      </span>
    </div>
  );
}

function passColumns(baseline: number | null): Column<PassRow>[] {
  return [
    {
      id: 'pass',
      header: 'Pass',
      width: 200,
      sort: { key: 'pass', first: 'asc', compare: (a, b) => a.pass - b.pass },
      cell: (r) => (
        <span className={css.nameCell}>
          <span>Pass {r.pass}</span>
          {baseline === r.pass ? <BaselineTag /> : null}
        </span>
      ),
    },
    {
      id: 'metric:accuracy',
      header: 'accuracy',
      type: 'score',
      align: 'center',
      flex: true,
      sort: { key: 'accuracy', first: 'desc', compare: (a, b) => a.accuracy - b.accuracy },
      cell: (r) => (
        <ScoreValue
          variant="plain"
          value={r.accuracy}
          type="score"
          direction="higher"
          text={pct1(r.accuracy)}
        />
      ),
    },
    {
      id: 'metric:faithfulness',
      header: 'faithfulness',
      type: 'score',
      align: 'center',
      flex: true,
      sort: { key: 'faithfulness', first: 'desc', compare: (a, b) => a.faithfulness - b.faithfulness },
      cell: (r) => (
        <ScoreValue
          variant="plain"
          value={r.faithfulness}
          type="score"
          direction="higher"
          text={pct1(r.faithfulness)}
        />
      ),
    },
    {
      id: 'latency',
      header: 'Avg latency',
      type: 'duration',
      width: 120,
      cell: (r) => <span>{r.latency}</span>,
    },
    {
      id: 'errors',
      header: 'Errors',
      type: 'number',
      width: 90,
      cell: (r) => <span className={r.errors > 0 ? css.danger : undefined}>{r.errors}</span>,
    },
  ];
}

function PassPicker({ picked }: { picked: number[] }) {
  const [selected, setSelected] = useState<Set<Key>>(new Set(picked));
  const ticked = PASSES.filter((p) => selected.has(p.pass)).map((p) => p.pass);
  const baseline = ticked[0] ?? null;
  return (
    <DialogStage>
      <Dialog
        open
        onOpenChange={noop}
        size="data"
        title="Compare passes of this run"
        description={
          <>
            {RUN_ID.slice(0, 8)} ran end_to_end on Test Set 12 times. Tick the passes to compare; the first
            ticked pass is the baseline.
          </>
        }
        data-testid="pass-picker"
        footer={
          <PickerFooter
            noun="pass"
            count={ticked.length}
            baseline={baseline === null ? null : String(baseline)}
            options={ticked.map((n) => ({ key: String(n), label: `Pass ${n}` }))}
            need="Tick 2 or more passes"
          />
        }
      >
        <DataTable<PassRow>
          aria-label="Passes of this run"
          columns={passColumns(baseline)}
          rows={PASSES}
          rowKey={(r) => r.pass}
          selection={{ selected, onChange: setSelected }}
          selectAllLabel="Select all passes"
          rowLabel={(r) => `Pass ${r.pass}`}
          selectOnRowClick
          groupBand={false}
          density="compact"
          densityLocked
          columnMenu={false}
          stickyHeader={false}
          sort={{ key: 'pass', direction: 'asc' }}
          allowUnsorted
        />
      </Dialog>
    </DialogStage>
  );
}

/* ───────────────────────────── D5-4: the run picker ───────────────────────────── */

function runColumns(): Column<OtherRun>[] {
  return [
    {
      id: 'name',
      header: 'Run',
      flex: true,
      minWidth: 200,
      cell: (r) => (
        <span className={css.nameCell}>
          <span>{r.name}</span>
          {r.self ? <Tag>This run</Tag> : null}
          {r.self ? <BaselineTag /> : null}
        </span>
      ),
    },
    {
      id: 'model',
      header: 'Model',
      width: 130,
      cell: (r) => <ModelTag name={r.model} series={r.series} />,
    },
    {
      id: 'started',
      header: 'Started',
      type: 'date',
      width: 170,
      sort: { key: 'started', first: 'desc' },
      cell: (r) => <span>{r.started}</span>,
    },
    {
      id: 'owner',
      header: 'Owner',
      width: 140,
      cell: () => <UserName id={OWNER.id} name={OWNER.name} />,
    },
    {
      id: 'metric:correct',
      header: 'correct',
      type: 'score',
      align: 'center',
      width: 100,
      cell: (r) =>
        r.correct === null ? (
          <span className={css.muted}>—</span>
        ) : (
          <ScoreValue
            variant="plain"
            value={r.correct}
            type="score"
            direction="higher"
            text={pct1(r.correct)}
          />
        ),
    },
    {
      id: 'items',
      header: 'Items',
      type: 'number',
      width: 80,
      cell: (r) => <span>{r.items}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      width: 120,
      cell: (r) => <RunStatusBadge status={r.status} />,
    },
  ];
}

function RunPicker({ picked, empty = false }: { picked: string[]; empty?: boolean }) {
  const [selected, setSelected] = useState<Set<Key>>(new Set([THIS_RUN.id, ...picked]));
  const rows = empty ? [THIS_RUN] : [THIS_RUN, ...OTHER_RUNS];
  const ticked = rows.filter((r) => selected.has(r.id));
  const base = THIS_RUN.id;
  return (
    <DialogStage>
      <Dialog
        open
        onOpenChange={noop}
        size="wide"
        title="Compare with other runs"
        description={
          empty ? (
            'Runs of seed_sql_json on seed-sql-json-set.'
          ) : (
            <>
              Runs of seed_sql_json on seed-sql-json-set, newest first. This run is always in the compare and
              is the baseline, unless a ticked run is the reference run or you pick another baseline below.
            </>
          )
        }
        data-testid="run-picker"
        footer={
          empty ? (
            <div className={css.footer}>
              <span className={css.footerEnd}>
                <Button variant="neutral" size="md">
                  Close
                </Button>
              </span>
            </div>
          ) : (
            <PickerFooter
              noun="run"
              count={ticked.length}
              baseline={base}
              options={ticked.map((r) => ({
                key: r.id,
                label: r.self ? `${r.name} (this run)` : r.name,
              }))}
              need="Tick 1 or more other runs"
            />
          )
        }
      >
        <div className={css.pickerBody}>
          {empty ? (
            <EmptyState
              compact
              icon={<Icon name="list" size={20} />}
              title="No other runs of seed_sql_json on seed-sql-json-set"
              body="A compare needs a second run of the same task on the same dataset. Start one, or compare runs of other datasets from the runs list."
              action={
                <LinkButton to="/projects/rd-seed/runs" size="sm" variant="neutral">
                  Open the runs list
                </LinkButton>
              }
            />
          ) : (
            <>
              <div className={css.pickerBar}>
                <SearchField label="Search runs" placeholder="Search name, model or owner" width="320px" />
                <Text variant="sm" tone="muted">
                  {OTHER_RUNS.length} other runs
                </Text>
              </div>
              <DataTable<OtherRun>
                aria-label="Runs of this task and dataset"
                columns={runColumns()}
                rows={rows}
                rowKey={(r) => r.id}
                selection={{
                  selected,
                  onChange: (k) => setSelected(new Set([...k, THIS_RUN.id])),
                  isDisabled: (r) => !!r.self || r.status === 'FAILED',
                }}
                selectAllLabel="Select all runs"
                rowLabel={(r) => r.name}
                selectOnRowClick
                groupBand={false}
                density="compact"
                densityLocked
                columnMenu={false}
                stickyHeader={false}
              />
            </>
          )}
        </div>
      </Dialog>
    </DialogStage>
  );
}

/* ───────────────────────────── D4: the Runs section ───────────────────────────── */

interface Cell {
  mean: number;
  s?: BaselineStats;
}
interface CardRun {
  index: number;
  name: string;
  model: string;
  series: CardSeries;
  baseline?: boolean;
  status: 'COMPLETED' | 'RUNNING' | 'FAILED';
  items: number;
  done: number;
  errors: number;
  started?: string;
  metrics: Cell[];
  latency: string;
  rel?: number;
}
interface CardSet {
  noun: 'run' | 'pass';
  metrics: { key: string; dir: 'higher' | null }[];
  /** Facts every card shares and the hero does not show. */
  shared: { label: string; value: ReactNode }[];
  /** Facts that differ, shown on each card. */
  diff: ('model' | 'started')[];
  runs: CardRun[];
}

function st(mean: number, half: number, up: number, down: number, n = 12): BaselineStats {
  const verdict = Math.abs(mean) <= half ? 'within_noise' : mean > 0 ? 'improved' : 'regressed';
  return {
    paired: n,
    counts: { improved: up, regressed: down, same: n - up - down },
    mean,
    halfWidth: half,
    pValue: null,
    verdict,
  };
}

const J5: CardRun[] = [
  {
    index: 4,
    name: 'seed-json-a2',
    model: 'model-a',
    series: 1,
    baseline: true,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [{ mean: 0.5 }, { mean: 0.729 }],
    latency: '1.8s',
  },
  {
    index: 0,
    name: 'seed-json-b3',
    model: 'model-b',
    series: 2,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [
      { mean: 0.75, s: st(0.25, 0.55, 6, 3) },
      { mean: 0.75, s: st(0.021, 0.471, 4, 3) },
    ],
    latency: '1.7s',
    rel: -0.05,
  },
  {
    index: 1,
    name: 'seed-json-b2',
    model: 'model-b',
    series: 2,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [
      { mean: 0.833, s: st(0.333, 0.414, 5, 1) },
      { mean: 0.917, s: st(0.188, 0.366, 4, 1) },
    ],
    latency: '2.0s',
    rel: 0.11,
  },
  {
    index: 2,
    name: 'seed-json-b1',
    model: 'model-b',
    series: 2,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [
      { mean: 0.917, s: st(0.4167, 0.327, 5, 0) },
      { mean: 0.917, s: st(0.188, 0.339, 3, 1) },
    ],
    latency: '2.0s',
    rel: 0.1,
  },
  {
    index: 3,
    name: 'seed-json-a3',
    model: 'model-a',
    series: 1,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [
      { mean: 0.083, s: st(-0.4167, 0.327, 0, 5) },
      { mean: 0.521, s: st(-0.208, 0.492, 3, 5) },
    ],
    latency: '1.9s',
    rel: 0.09,
  },
];

/** n8: J5 plus a1 (real) and two model-c fixtures. */
const EXTRA: CardRun[] = [
  {
    index: 5,
    name: 'seed-json-a1',
    model: 'model-a',
    series: 1,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [
      { mean: 0.5, s: st(0, 0.3, 2, 2) },
      { mean: 0.563, s: st(-0.166, 0.41, 2, 4) },
    ],
    latency: '1.9s',
    rel: 0.06,
  },
  {
    index: 6,
    name: 'seed-json-c1',
    model: 'model-c',
    series: 3,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 0,
    metrics: [
      { mean: 0.667, s: st(0.167, 0.39, 4, 2) },
      { mean: 0.813, s: st(0.084, 0.35, 3, 2) },
    ],
    latency: '2.4s',
    rel: 0.33,
  },
  {
    index: 7,
    name: 'seed-json-c2',
    model: 'model-c',
    series: 3,
    status: 'COMPLETED',
    items: 12,
    done: 12,
    errors: 1,
    metrics: [
      { mean: 0.583, s: st(0.083, 0.42, 3, 2) },
      { mean: 0.708, s: st(-0.021, 0.38, 3, 3) },
    ],
    latency: '2.2s',
    rel: 0.22,
  },
];

const SQL_METRICS = [
  { key: 'correct', dir: 'higher' as const },
  { key: 'table_match', dir: 'higher' as const },
];
const SQL_SHARED = [
  { label: 'Started', value: 'Dec 2, 2026, 22:23' },
  { label: 'Runtime', value: <span className={css.mono}>0ms</span> },
  { label: 'Items', value: <span className={css.mono}>12</span> },
];

const SETS: Record<string, CardSet> = {
  j5: { noun: 'run', metrics: SQL_METRICS, shared: SQL_SHARED, diff: ['model'], runs: J5 },
  n2: { noun: 'run', metrics: SQL_METRICS, shared: SQL_SHARED, diff: ['model'], runs: J5.slice(0, 2) },
  n8: { noun: 'run', metrics: SQL_METRICS, shared: SQL_SHARED, diff: ['model'], runs: [...J5, ...EXTRA] },
  s: {
    noun: 'run',
    metrics: [{ key: 'accuracy', dir: null }],
    shared: [
      { label: 'Runtime', value: <span className={css.mono}>2m 45s</span> },
      { label: 'Items', value: <span className={css.mono}>16</span> },
    ],
    diff: ['model', 'started'],
    runs: [
      {
        index: 0,
        name: 'seed-steps-a',
        model: 'model-a',
        series: 1,
        baseline: true,
        status: 'COMPLETED',
        items: 16,
        done: 16,
        errors: 0,
        started: 'Nov 20, 2026, 12:00',
        metrics: [{ mean: 0.75 }],
        latency: '2.6s',
      },
      {
        index: 1,
        name: 'seed-steps-b',
        model: 'model-b',
        series: 2,
        status: 'COMPLETED',
        items: 16,
        done: 16,
        errors: 0,
        started: 'Nov 20, 2026, 13:00',
        metrics: [{ mean: 0.75, s: st(0, 0.36, 4, 4, 16) }],
        latency: '3.5s',
        rel: 0.35,
      },
      {
        index: 2,
        name: 'seed-steps-c',
        model: 'model-c',
        series: 3,
        status: 'COMPLETED',
        items: 16,
        done: 16,
        errors: 0,
        started: 'Nov 20, 2026, 14:00',
        metrics: [{ mean: 0.75, s: st(0, 0.36, 4, 4, 16) }],
        latency: '2.5s',
        rel: -0.02,
      },
    ],
  },
  p: {
    noun: 'pass',
    metrics: [
      { key: 'accuracy', dir: 'higher' },
      { key: 'faithfulness', dir: 'higher' },
    ],
    shared: [
      { label: 'Run', value: <span className={css.mono}>{RUN_ID}</span> },
      { label: 'Started', value: 'Nov 22, 2026, 19:02' },
      { label: 'Runtime', value: <span className={css.mono}>58m</span> },
      { label: 'Items', value: <span className={css.mono}>12</span> },
    ],
    diff: [],
    runs: [
      {
        index: 0,
        name: 'Pass 1',
        model: 'atlas-4-31B',
        series: 1,
        baseline: true,
        status: 'COMPLETED',
        items: 12,
        done: 12,
        errors: 0,
        metrics: [{ mean: 0.75 }, { mean: 0.823 }],
        latency: '21.6s',
      },
      {
        index: 1,
        name: 'Pass 4',
        model: 'atlas-4-31B',
        series: 1,
        status: 'COMPLETED',
        items: 12,
        done: 11,
        errors: 1,
        metrics: [
          { mean: 0.583, s: st(-0.167, 0.367, 1, 3) },
          { mean: 0.762, s: st(-0.061, 0.12, 3, 9) },
        ],
        latency: '18.5s',
        rel: -0.15,
      },
    ],
  },
};

/** The fewest, most even rows: at most `max` cards a row (5 → 5, 8 at 6 → 4 + 4, 5 at 3 → 3 + 2). */
function rowsOf<T>(list: T[], max: number): T[][] {
  const rows = Math.ceil(list.length / max);
  const per = Math.ceil(list.length / rows);
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += per) out.push(list.slice(i, i + per));
  return out;
}

const GLYPH = { improved: '▲', regressed: '▼', within_noise: '≈', changed: 'Δ' } as const;

/** The Averages change (r26 D2-A): mark, signed change, band; coloured only beyond the noise band. */
function Change({ s, type = 'score' }: { s: BaselineStats; type?: string }) {
  if (s.mean === null) return null;
  const verdict = s.verdict ?? 'within_noise';
  return (
    <span
      className={avg.change}
      data-verdict={verdict}
      data-mark={verdict === 'within_noise' ? 'within' : 'beyond'}
    >
      <span className={avg.mark} aria-hidden>
        {GLYPH[verdict]}
      </span>
      {formatDelta(s.mean, type)}
      {s.halfWidth !== null ? <span className={avg.band}>{formatBand(s.halfWidth, type)}</span> : null}
    </span>
  );
}

function latencyText(rel: number): { text: string; verdict: string } {
  const n = Math.round(Math.abs(rel) * 100);
  return {
    text: `${n}% ${rel > 0 ? 'slower' : 'faster'}`,
    verdict: n <= 2 ? 'flat' : rel > 0 ? 'slower' : 'faster',
  };
}

function CardHead({ run, set }: { run: CardRun; set: CardSet }) {
  return (
    <div className={css.cardHead}>
      <span className={css.cardName}>
        <RunTag index={run.index} name={run.name} baseline={run.baseline} href="#" bare />
        {set.diff.includes('model') ? <ModelTag name={run.model} series={run.series} /> : null}
        {set.diff.includes('started') && run.started ? (
          <span className={css.inlineFact}>
            <span className={css.factLabel}>Started</span>
            {run.started}
          </span>
        ) : null}
      </span>
      <span className={css.cardEnd}>
        <RunStatusBadge status={run.status} />
        <span className={css.menuSlot}>
          {run.baseline ? null : <IconButton label={`Actions for ${run.name}`} icon="more" />}
        </span>
        <IconButton label={`Remove ${run.name} from the comparison`} icon="close" tone="reject" />
      </span>
    </div>
  );
}

/** D4-D: the run page's Overview counts, as today, under the head. */
function CountsStrip({ run, noun, narrow }: { run: CardRun; noun: 'run' | 'pass'; narrow: boolean }) {
  return (
    <StatStrip
      variant={narrow ? 'compact' : 'compact-header'}
      aria-label={`${noun === 'pass' ? 'Pass' : 'Run'} counts`}
      items={[
        { key: 'items', label: 'Items', value: run.items, icon: <Icon name="list" size={12} /> },
        {
          key: 'completed',
          label: 'Completed',
          value: run.done,
          icon: <Icon name="check" size={12} />,
          tone: 'success',
        },
        {
          key: 'errors',
          label: 'Errors',
          value: run.errors,
          icon: <Icon name="close" size={12} />,
          tone: run.errors > 0 ? 'danger' : undefined,
        },
      ]}
    />
  );
}

/** D4-E: one cell per metric, then Avg latency and Errors; value over its change against the baseline. */
function MetricCells({ run, set }: { run: CardRun; set: CardSet }) {
  const lat = run.rel !== undefined ? latencyText(run.rel) : null;
  return (
    <dl className={css.cells} data-count={set.metrics.length + 2}>
      {set.metrics.map((m, i) => {
        const c = run.metrics[i]!;
        return (
          <div key={m.key} className={css.cell}>
            <dt className={css.cellLabel}>{m.key}</dt>
            <dd className={css.cellValue}>
              <ScoreValue
                variant="plain"
                value={c.mean}
                type="score"
                direction={m.dir ?? 'none'}
                text={pct1(c.mean)}
              />
            </dd>
            <dd className={css.cellSub}>
              {c.s ? (
                <>
                  <Change s={c.s} />
                  <CountButtons
                    stats={c.s}
                    active={null}
                    onToggle={noop}
                    label={m.key}
                    direction={m.dir ? 'maximize' : null}
                  />
                </>
              ) : null}
            </dd>
          </div>
        );
      })}
      <div className={css.cell}>
        <dt className={css.cellLabel}>Avg latency</dt>
        <dd className={`${css.cellValue} ${css.mono}`}>{run.latency}</dd>
        <dd className={css.cellSub}>
          {lat ? (
            <span className={avg.change} data-verdict={lat.verdict}>
              {lat.text}
            </span>
          ) : null}
        </dd>
      </div>
      <div className={css.cell}>
        <dt className={css.cellLabel}>Errors</dt>
        <dd className={`${css.cellValue} ${css.mono} ${run.errors > 0 ? css.danger : ''}`}>{run.errors}</dd>
        <dd className={css.cellSub}>
          <span className={css.muted}>
            {run.done} of {run.items} items scored
          </span>
        </dd>
      </div>
    </dl>
  );
}

function SharedLine({ set }: { set: CardSet }) {
  const n = set.runs.length;
  return (
    <p className={css.shared}>
      <span className={css.sharedLead}>
        Same for all {n} {set.noun === 'pass' ? 'passes' : 'runs'}
      </span>
      {set.shared.map((f) => (
        <span key={f.label} className={css.inlineFact}>
          <span className={css.factLabel}>{f.label}</span>
          {f.value}
        </span>
      ))}
    </p>
  );
}

function D4Page({ option }: { option: 'D' | 'E' }) {
  const [params] = useSearchParams();
  const w = Number(params.get('w')) || 2344;
  const set = SETS[params.get('set') ?? 'j5'] ?? SETS.j5!;
  // a card is never narrower than about 22rem: 6 a row at 2576, 3 at 1440
  const max = Math.max(1, Math.floor((w - 32 + 16) / (352 + 16)));
  const rows = rowsOf(set.runs, max);
  const passes = set.noun === 'pass';
  return (
    <div className={css.page}>
      <div style={{ inlineSize: `${w}px` } as CSSProperties} data-shot="d4">
        <ReportSection
          id="runs"
          part="section-runs"
          title={passes ? 'Passes' : 'Runs'}
          description={
            option === 'D'
              ? `Status and counts of the compared ${passes ? 'passes' : 'runs'}. Remove one with the cross; at least two stay.`
              : `Each ${passes ? 'pass' : 'run'} against the baseline. Press a count to filter the items; remove a ${passes ? 'pass' : 'run'} with the cross.`
          }
          aside={
            option === 'E' ? (
              <SegmentedControl
                label="Show as"
                value="cards"
                onChange={noop}
                options={[
                  { value: 'cards', label: 'Cards' },
                  { value: 'table', label: 'Table' },
                ]}
              />
            ) : undefined
          }
        >
          <div className={css.stack}>
            <SharedLine set={set} />
            {rows.map((row, i) => (
              <ul
                key={i}
                className={css.cardRow}
                style={{ '--cols': row.length } as CSSProperties}
                aria-label={i === 0 ? 'Compared runs' : undefined}
              >
                {row.map((run) => (
                  <Card as="li" key={run.name}>
                    <div className={css.tile}>
                      <CardHead run={run} set={set} />
                      {option === 'D' ? (
                        <CountsStrip run={run} noun={set.noun} narrow={(w - 32) / row.length < 440} />
                      ) : (
                        <MetricCells run={run} set={set} />
                      )}
                    </div>
                  </Card>
                ))}
              </ul>
            ))}
          </div>
        </ReportSection>
      </div>
    </div>
  );
}

/* ───────────────────────────── D7: the Status of a repeated item ───────────────────────────── */

const INPUTS = [
  'كم عدد الموظفين في كل قسم؟',
  'ما هو إجمالي المبيعات لكل منطقة في الربع الأخير؟',
  'من هم أعلى خمسة عملاء من حيث الإيرادات هذا العام؟',
  'ما متوسط مدة التوظيف لكل وظيفة؟',
  'كم عدد الطلبات الملغاة في شهر مارس؟',
  'ما هي الأقسام التي تجاوزت ميزانيتها؟',
];
/** Passes that passed, of 12, per item. Item #4 has a scorer error on one pass (its 12th). */
const PASSED = [12, 12, 0, 11, 12, 6];
const ACCURACY = [1, 1, 0, 11 / 12, 1, 0.5];
const FAITH = [0.834, 0.832, 0.584, 0.868, 0.881, 0.66];
const LATENCY = ['18.9s', '18.6s', '19.9s', '17.1s', '17.0s', '19.2s'];
/** Per item, the 12 passes in order: p = passed, f = failed, e = scorer error. */
const STRIPS = [
  'pppppppppppp',
  'pppppppppppp',
  'ffffffffffff',
  'pppppppppppe',
  'pppppppppppp',
  'pfppfpfpfppf',
];

interface ItemRow {
  n: number;
}
const ITEM_ROWS: ItemRow[] = INPUTS.map((_, i) => ({ n: i }));

type D7Option = 'current' | 'A' | 'B' | 'C';

function rateTone(passed: number, of: number): 'success' | 'warning' | 'danger' {
  if (passed === of) return 'success';
  return passed === 0 ? 'danger' : 'warning';
}

/** recipe (D7-C): the word, then one segment per pass in pass order (green passed, red failed, amber scorer error). */
function PassStrip({ strip }: { strip: string }) {
  const passed = [...strip].filter((c) => c === 'p').length;
  const errors = [...strip].filter((c) => c === 'e').length;
  return (
    <span
      className={css.strip}
      role="img"
      aria-label={`${passed} of ${strip.length} passes passed${errors ? `, ${errors} scorer error` : ''}`}
      title={`${passed} of ${strip.length} passes passed${errors ? `; ${errors} pass had a scorer error` : ''}`}
    >
      {[...strip].map((c, i) => (
        <span key={i} className={css.seg} data-kind={c} />
      ))}
    </span>
  );
}

function statusCell(option: D7Option, n: number): ReactNode {
  const k = PASSED[n]!;
  const word = k === 12 ? 'Pass' : 'Fail';
  const tone = k === 12 ? 'success' : 'danger';
  if (option === 'current') return <StateTag tone={tone}>{word}</StateTag>;
  if (option === 'A')
    return (
      <StateTag tone={rateTone(k, 12)} title={`${k} of 12 passes passed`}>
        {k}/12
      </StateTag>
    );
  if (option === 'B')
    return (
      <StateTag tone={tone} title={`${k} of 12 passes passed`}>
        {word} · {k}/12
      </StateTag>
    );
  return (
    <span className={css.statusC}>
      <StateTag tone={tone}>{word}</StateTag>
      <PassStrip strip={STRIPS[n]!} />
    </span>
  );
}

function d7Columns(option: D7Option): Column<ItemRow>[] {
  return [
    {
      id: 'index',
      header: '#',
      type: 'number',
      width: 64,
      sort: { key: 'index', first: 'asc' },
      cell: (r) => <span>#{r.n + 1}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      width: option === 'current' ? 100 : option === 'A' ? 100 : option === 'B' ? 140 : 190,
      cell: (r) => statusCell(option, r.n),
    },
    {
      id: 'input',
      header: 'Input',
      flex: true,
      minWidth: 220,
      wrap: true,
      cell: (r) => <span dir="rtl">{INPUTS[r.n]}</span>,
    },
    {
      id: 'metric:accuracy',
      header: 'accuracy',
      type: 'score',
      align: 'center',
      width: 120,
      sort: { key: 'score', first: 'desc' },
      cell: (r) => {
        const v = ACCURACY[r.n]!;
        const marker = r.n === 3 ? { tone: 'metric' as const, label: '1 pass had a scorer error' } : null;
        return (
          <ScoreValue
            variant="plain"
            value={v}
            type="score"
            direction="higher"
            text={pct0(v)}
            marker={marker}
          />
        );
      },
    },
    {
      id: 'metric:faithfulness',
      header: 'faithfulness',
      type: 'score',
      align: 'center',
      width: 120,
      cell: (r) => {
        const v = FAITH[r.n]!;
        return <ScoreValue variant="plain" value={v} type="score" verdict={v >= 0.7 ? 'pass' : 'fail'} />;
      },
    },
    {
      id: 'latency',
      header: 'Latency',
      type: 'duration',
      width: 110,
      sort: { key: 'latency', first: 'desc' },
      cell: (r) => <span>{LATENCY[r.n]}</span>,
    },
    {
      id: 'trace',
      header: 'Trace',
      hideLabel: true,
      width: 48,
      align: 'center',
      cell: (r) => <IconButton label={`Open trace of item #${r.n + 1}`} icon="trace" tile />,
    },
  ];
}

const D7_DESCRIPTION: Record<D7Option, string> = {
  current:
    'Every input, outcome and metric. An item passes when every pass passes. A metric shows the share of the 12 passes. Filters apply to the table and to every section above.',
  A: 'Every input, outcome and metric. Status shows how many of the 12 passes passed. A metric shows the share of the 12 passes. Filters apply to the table and to every section above.',
  B: 'Every input, outcome and metric. An item passes when every pass passes; the count says how many of the 12 passed. A metric shows the share of the 12 passes. Filters apply to the table and to every section above.',
  C: 'Every input, outcome and metric. An item passes when every pass passes; the strip shows each of the 12 passes in order. A metric shows the share of the 12 passes. Filters apply to the table and to every section above.',
};

function RunFilterBarToday() {
  return (
    <div className={`${runItems.sticky} ${css.toolbar}`} role="search" aria-label="Filter items" data-row="">
      <SearchField
        label="Search inputs and outputs"
        placeholder="Search inputs / outputs"
        width="var(--search-width)"
      />
      <SegmentedControl
        label="Show items"
        value="all"
        onChange={noop}
        options={[
          { value: 'all', label: 'All' },
          { value: 'pass', label: 'Pass' },
          { value: 'fail', label: 'Fail' },
          { value: 'errors', label: 'Errors' },
        ]}
      />
      <Select
        label="Sort"
        triggerVariant="bar"
        showValue="always"
        items={[{ key: 'index', label: 'Index' }]}
        value="index"
        onChange={noop}
      />
      <Button size="sm" variant="neutral" icon={<Icon name="settings" size={12} />}>
        Display
      </Button>
      <Text variant="sm" tone="muted">
        12 of 12 items
      </Text>
      <span className={css.end}>
        <Button size="sm" variant="accent" icon={<Icon name="download" size={12} />}>
          CSV
        </Button>
      </span>
    </div>
  );
}

function D7Page({ option }: { option: D7Option }) {
  return (
    <div className={css.page}>
      <div className={css.column} data-shot="d7">
        <ReportSection id="run-items" title="Items" description={D7_DESCRIPTION[option]}>
          <div className={css.stack}>
            <RunFilterBarToday />
            <DataTable<ItemRow>
              aria-label="Items"
              columns={d7Columns(option)}
              rows={ITEM_ROWS}
              rowKey={(r) => String(r.n)}
              groupBand={false}
              fit="declared"
              density="regular"
              densityLocked
              stripe="report"
              responsive="cards"
              columnMenu={false}
              stickyHeader={false}
              sort={{ key: 'index', direction: 'asc' }}
              allowUnsorted
            />
          </div>
        </ReportSection>
      </div>
    </div>
  );
}

/* ───────────────────────────── registry ───────────────────────────── */

export const ROUND26_PAGES: Record<string, { Page: () => ReactNode }> = {
  'd5-menu': { Page: () => <RunHeroMock reference /> },
  'd5-menu-disabled': { Page: () => <RunHeroMock reference={false} /> },
  'd5-ref-hero': { Page: () => <CompareHeroRef /> },
  'd5-passes': { Page: () => <PassPicker picked={[]} /> },
  'd5-passes-picked': { Page: () => <PassPicker picked={[1, 3, 4]} /> },
  'd5-runs': { Page: () => <RunPicker picked={[]} /> },
  'd5-runs-picked': { Page: () => <RunPicker picked={['c60834ec', '87ad6b5b']} /> },
  'd5-runs-empty': { Page: () => <RunPicker picked={[]} empty /> },
  'd4-D': { Page: () => <D4Page option="D" /> },
  'd4-E': { Page: () => <D4Page option="E" /> },
  'd7-current': { Page: () => <D7Page option="current" /> },
  'd7-A': { Page: () => <D7Page option="A" /> },
  'd7-B': { Page: () => <D7Page option="B" /> },
  'd7-C': { Page: () => <D7Page option="C" /> },
};

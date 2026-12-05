/**
 * Round 25 (MOCKB) design-stage mocks: five decisions that span the run page and the compare view (the owner: "make
 * sure these two pages are consistent and feel like two pieces of the same cloth"). Each page renders one option with
 * the platform components and the real CSS modules of the run page and the compare view, on the seed data of the run
 * page RUN (12 passes) and of P (2 passes of RUN). Dev only, at /__mock/round25b/<variant>.
 *
 * D5  start a compare from the run page (a Compare split button, or a Compare group in Actions)
 * D7  the Status of a repeated item (a pass rate, or Pass/Fail with the count)
 * D10 one list of section names for both sticky navs
 * D11 one Items toolbar
 * D12 one layout for Metrics and Execution in the item drawer
 */
import type { CSSProperties, ReactNode } from 'react';
import {
  ActionTile,
  Button,
  Card,
  CopyButton,
  DataTable,
  DropdownMenu,
  Flag,
  Icon,
  IconButton,
  ModelTag,
  Popover,
  ReportSection,
  RunStatusBadge,
  ScoreValue,
  SearchField,
  SegmentedControl,
  Select,
  StatStrip,
  StateTag,
  Switch,
  Tag,
  TaskTag,
  Text,
  UserName,
  type Column,
  type MenuItemSpec,
} from '@/ui';
import type { NavEntry } from '@/features/run-detail/components/SectionNav';
import { AnalysisSpark } from '@/features/runs-list/AnalyzeAction';
import { DatasetVersionTag } from '@/features/run-detail/components/DatasetChip';
import { Fact } from '@/features/run-detail/components/RunHero';
import heroCss from '@/features/run-detail/components/RunHero.module.css';
import pagerCss from '@/features/run-detail/components/RunPager.module.css';
import { NavMetricControl, SectionNavBar } from '@/features/run-detail/components/SectionNav';
import { PaneSection } from '@/features/run-detail/components/items/pane/blocks';
import p from '@/features/run-detail/components/items/pane/pane.module.css';
import { columnStyle, metricColumns } from '@/features/run-detail/components/items/pane/metrics';
import { withFactIcons } from '@/features/run-detail/components/traces/factIcons';
import { RunTag } from '@/features/compare/components/RunTag';
import runItems from '@/features/run-detail/components/ItemsSection.module.css';
import cmpItems from '@/features/compare/components/items/ItemsSection.module.css';
import cmpList from '@/features/compare/components/items/ItemList.module.css';
import s from '@/features/compare/components/items/pane/comparePane.module.css';
import css from './Round25bMocks.module.css';

const noop = () => undefined;

/* ---------- seed data (read from the live pages of RUN and P) ---------- */

const RUN_ID = '68a54b96-226f-4c60-a815-a94a36d60df9';

const INPUTS = [
  'كم عدد الموظفين في كل قسم؟',
  'ما هو إجمالي المبيعات لكل منطقة في الربع الأخير؟',
  'من هم أعلى خمسة عملاء من حيث الإيرادات هذا العام؟',
  'ما متوسط مدة التوظيف لكل وظيفة؟',
  'كم عدد الطلبات الملغاة في شهر مارس؟',
  'ما هي الأقسام التي تجاوزت ميزانيتها؟',
];

/** Passes that passed, of 12, per item (the drawer chip "n of 12 passed"). */
const PASSED = [12, 12, 0, 11, 12, 6];
/** accuracy per item: the mean over the 12 passes (1 = True, 0 = False). Item #4 has a scorer error on one pass. */
const ACCURACY = [1, 1, 0, 11 / 12, 1, 0.5];
const FAITH = [0.834, 0.832, 0.584, 0.868, 0.881, 0.66];
const LATENCY = ['18.9s', '18.6s', '19.9s', '17.1s', '17.0s', '19.2s'];

interface RunRow {
  n: number;
}
const RUN_ROWS: RunRow[] = INPUTS.map((_, i) => ({ n: i }));

/** P: Pass 1 (Baseline, A) and Pass 4 (B), items #1 to #3. */
const P_ACC: [number, number][] = [
  [1, 1],
  [1, 1],
  [0, 0],
];
const P_FAITH: [number, number][] = [
  [0.78, 0.756],
  [0.766, 0.935],
  [0.669, 0.654],
];

/* ---------- shared bits ---------- */

/** A section of the page at the live width (2344 px: the 2576 px viewport less the sidebar and the gutters). */
function Page({ children, shot }: { children: ReactNode; shot: string }) {
  return (
    <div className={css.page}>
      <div className={css.column} data-shot={shot}>
        {children}
      </div>
    </div>
  );
}

function rateTone(passed: number, of: number): 'success' | 'warning' | 'danger' {
  if (passed === of) return 'success';
  return passed === 0 ? 'danger' : 'warning';
}

function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

/* ---------- D5: start a compare from the run page ---------- */

const COMPARE_ENTRIES: MenuItemSpec[] = [
  {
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

function actionsMenu(withCompare: boolean): MenuItemSpec[] {
  const rest: MenuItemSpec[] = [
    { id: 'submit', label: 'Submit', icon: <ActionTile icon="send" /> },
    { id: 'export', label: 'Export HTML', icon: <ActionTile icon="html-file" /> },
    { id: 'transfer', label: 'Transfer ownership', icon: <ActionTile icon="file" /> },
    {
      id: 'delete',
      label: 'Delete',
      tone: 'danger',
      separatorBefore: true,
      icon: <ActionTile icon="trash" tone="danger" />,
    },
  ];
  const analyze: MenuItemSpec = {
    id: 'analyze',
    label: 'Open auto-analysis',
    tone: 'meta',
    icon: <ActionTile tone="meta" icon={<AnalysisSpark filled={false} />} />,
  };
  if (!withCompare) return [analyze, ...rest];
  return [analyze, ...COMPARE_ENTRIES.map((e) => ({ ...e, group: 'Compare' })), ...rest];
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

/** The Compare split button: the main part opens the first entry that applies (here the passes), the arrow the list. */
function CompareSplit({ open }: { open: boolean }) {
  return (
    <span className={css.split} data-part="compare-split">
      <Button
        size="sm"
        variant="neutral"
        icon={<Icon name="split" size={12} />}
        aria-label="Compare passes of this run"
      >
        Compare
      </Button>
      <DropdownMenu
        label="Compare"
        isOpen={open}
        placement="bottom end"
        trigger={
          <Button size="sm" variant="neutral" aria-label="Ways to compare">
            <Icon name="chevron-down" size={12} />
          </Button>
        }
        items={COMPARE_ENTRIES}
        onAction={noop}
      />
    </span>
  );
}

function Hero({ option, open }: { option: 'A' | 'B'; open: boolean }) {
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
              {option === 'A' ? <CompareSplit open={open} /> : null}
              <DropdownMenu
                label="Run actions"
                isOpen={option === 'B' ? open : false}
                trigger={
                  <Button size="sm" variant="neutral" icon={<Icon name="more" size={14} />}>
                    Actions
                  </Button>
                }
                items={actionsMenu(option === 'B')}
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

/* ---------- D7: the Status of a repeated item ---------- */

function d7Columns(option: 'A' | 'B'): Column<RunRow>[] {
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
      width: option === 'A' ? 110 : 140,
      cell: (r) => {
        const k = PASSED[r.n]!;
        const tone = option === 'A' ? rateTone(k, 12) : k === 12 ? 'success' : 'danger';
        return (
          <StateTag tone={tone} title={`${k} of 12 passes passed`}>
            {option === 'A' ? `${k}/12` : `${k === 12 ? 'Pass' : 'Fail'} · ${k}/12`}
          </StateTag>
        );
      },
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
        if (option === 'A')
          return (
            <ScoreValue
              variant="plain"
              value={v}
              type="score"
              direction="higher"
              text={pct(v)}
              marker={marker}
            />
          );
        const whole = v === 1 || v === 0;
        return (
          <ScoreValue
            variant="plain"
            value={v}
            type="boolean"
            direction="higher"
            text={v === 1 ? 'True' : v === 0 ? 'False' : pct(v)}
            marker={marker}
            verdict={whole ? (v === 1 ? 'pass' : 'fail') : null}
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

const D7_DESCRIPTION = {
  A: 'Every input, outcome and metric. Status shows how many of the 12 passes passed, and a true/false metric shows the share of passes that were true. Filters apply to the table and to every section above.',
  B: 'Every input, outcome and metric. An item passes when every pass passes; the count says how many of the 12 passed. Filters apply to the table and to every section above.',
};

/** The run page's toolbar as it is today (the D7 pictures change only the table and the description). */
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

function D7Page({ option }: { option: 'A' | 'B' }) {
  return (
    <Page shot="d7">
      <ReportSection id="run-items" title="Items" description={D7_DESCRIPTION[option]}>
        <div className={css.stack}>
          <RunFilterBarToday />
          <DataTable<RunRow>
            aria-label="Items"
            columns={d7Columns(option)}
            rows={RUN_ROWS}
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
    </Page>
  );
}

/* ---------- D10: one list of section names ---------- */

interface NavPlan {
  entries: NavEntry<string>[];
  /** The section titles of the page, in order. */
  titles: string[];
  first: { title: string; description: string };
}

const e = (id: string, label: string, count?: number, danger?: boolean): NavEntry<string> => ({
  id,
  label,
  count,
  danger,
});

const D10: Record<'A' | 'B', { run: NavPlan; compare: NavPlan }> = {
  A: {
    run: {
      entries: [
        e('scores', 'Scores'),
        e('consistency', 'Consistency'),
        e('latency', 'Latency and traces'),
        e('correlation', 'Metric correlation'),
        e('categories', 'Categories'),
        e('errors', 'Errors', 1, true),
        e('rootcause', 'Root cause', 0),
        e('items', 'Items', 12),
      ],
      titles: [
        'Scores',
        'Consistency',
        'Latency and traces',
        'Metric correlation',
        'Categories',
        'Errors',
        'Root cause',
        'Items',
      ],
      first: {
        title: 'Scores',
        description: 'Score distributions per metric. Click a bar to filter the items.',
      },
    },
    compare: {
      entries: [
        e('runs', 'Run'),
        e('scores', 'Scores'),
        e('consistency', 'Consistency'),
        e('latency', 'Latency and traces'),
        e('categories', 'Categories'),
        e('errors', 'Errors'),
        e('items', 'Items', 12),
      ],
      titles: [
        'Run',
        'Scores',
        'Consistency',
        'Latency and traces (Trace statistics, Step timings)',
        'Categories',
        'Errors',
        'Items',
      ],
      first: { title: 'Run', description: 'One repeat run. This page compares 2 of its 12 passes.' },
    },
  },
  B: {
    run: {
      entries: [
        e('overview', 'Overview'),
        e('repeat', 'Repeat run analysis'),
        e('latency', 'Latency and traces'),
        e('deep', 'Deep analysis'),
        e('categories', 'Categories'),
        e('errors', 'Errors', 1, true),
        e('rootcause', 'Root cause analysis', 0),
        e('items', 'Items', 12),
      ],
      titles: [
        'Overview',
        'Repeat run analysis',
        'Latency and traces',
        'Deep analysis',
        'Categories',
        'Errors',
        'Root cause analysis',
        'Items',
      ],
      first: {
        title: 'Overview',
        description: 'Score distributions per metric. Click a bar to filter the items.',
      },
    },
    compare: {
      entries: [
        e('runs', 'Run'),
        e('averages', 'Per-pass averages'),
        e('consistency', 'Consistency'),
        e('traces', 'Trace statistics'),
        e('steps', 'Step timings'),
        e('categories', 'Categories'),
        e('errors', 'Errors'),
        e('items', 'Items', 12),
      ],
      titles: [
        'Run',
        'Per-pass averages',
        'Consistency',
        'Trace statistics',
        'Step timings',
        'Categories',
        'Errors',
        'Items',
      ],
      first: { title: 'Run', description: 'One repeat run. This page compares 2 of its 12 passes.' },
    },
  },
};

/** The titles of today's sections, for the strip under the current navs (same look as the options). */
const D10_TODAY = {
  run: [
    'Overview',
    'Repeat run analysis',
    'Latency and traces',
    'Deep analysis',
    'Categories',
    'Errors',
    'Root cause analysis',
    'Items',
  ],
  compare: [
    'Run',
    'Per-pass averages',
    'Overview',
    'Trace statistics',
    'Step timings',
    'Categories',
    'Errors',
    'Items',
  ],
};

function TitleStrip({ titles }: { titles: string[] }) {
  return (
    <p className={css.strip} data-part="title-strip">
      <span className={css.stripLead}>Section titles on the page, in order:</span>
      {titles.map((t, i) => (
        <span key={t} className={css.stripTitle}>
          {i ? <span aria-hidden="true">›</span> : null}
          {t}
        </span>
      ))}
    </p>
  );
}

function NavBlock({ plan, which }: { plan: NavPlan; which: 'run' | 'compare' }) {
  return (
    <div className={css.navBlock} data-shot={`d10-${which}`}>
      <div className={css.navHost}>
        <SectionNavBar<string>
          entries={plan.entries}
          label={which === 'run' ? 'Run sections' : 'Compare sections'}
          identity={null}
          domId={(id) => `${which}-${id}`}
          hash={(id) => `${which}-${id}`}
          heightVars={[]}
          onSection={noop}
          actions={
            <>
              <NavMetricControl names={['accuracy', 'faithfulness']} value="accuracy" onChange={noop} />
              <Button size="sm" variant="neutral" icon={<Icon name="list" size={12} />}>
                Filters
              </Button>
            </>
          }
        />
      </div>
      <ReportSection
        id={`${which}-${plan.entries[0]!.id}`}
        title={plan.first.title}
        description={plan.first.description}
      >
        <div className={css.sectionStub} />
      </ReportSection>
    </div>
  );
}

function D10Page({ option }: { option: 'A' | 'B' }) {
  const plan = D10[option];
  return (
    <Page shot="d10">
      <NavBlock plan={plan.run} which="run" />
      <div data-shot="d10-run-strip">
        <TitleStrip titles={plan.run.titles} />
      </div>
      <NavBlock plan={plan.compare} which="compare" />
      <div data-shot="d10-compare-strip">
        <TitleStrip titles={plan.compare.titles} />
      </div>
    </Page>
  );
}

/** Only the strips of today's titles, laid under the live crops of the two navs. */
function D10TodayStrips() {
  return (
    <Page shot="d10-today">
      <div data-shot="d10-run-strip">
        <TitleStrip titles={D10_TODAY.run} />
      </div>
      <div data-shot="d10-compare-strip">
        <TitleStrip titles={D10_TODAY.compare} />
      </div>
    </Page>
  );
}

/* ---------- D11: one Items toolbar ---------- */

function UnifiedToolbar({
  page,
  metricsButton,
  displayOpen = false,
}: {
  page: 'run' | 'compare';
  metricsButton: boolean;
  displayOpen?: boolean;
}) {
  const outcomes =
    page === 'run'
      ? [
          { value: 'all', label: 'All' },
          { value: 'pass', label: 'Pass' },
          { value: 'fail', label: 'Fail' },
          { value: 'errors', label: 'Errors' },
        ]
      : [
          { value: 'all', label: 'All' },
          { value: 'changed', label: 'Changed' },
          { value: 'fail', label: 'Fail' },
          { value: 'errors', label: 'Errors' },
        ];
  return (
    <div
      className={`${runItems.sticky} ${css.toolbar}`}
      role="search"
      aria-label="Filter items"
      data-part="items-toolbar"
      data-row=""
    >
      <SearchField
        label="Search items"
        placeholder={page === 'run' ? 'Search inputs / outputs' : 'Search inputs / outputs / expected'}
        width="var(--search-width)"
      />
      <SegmentedControl label="Show items" value="all" onChange={noop} options={outcomes} />
      <Button size="sm" variant="neutral" icon={<Icon name="sidebar" size={12} />}>
        Quick filters
      </Button>
      <span className={css.end}>
        <Select
          label="Sort"
          triggerVariant="bar"
          showValue="always"
          items={[{ key: 'index', label: 'Index' }]}
          value="index"
          onChange={noop}
        />
        {metricsButton ? (
          <Button size="sm" variant="neutral" icon={<Icon name="list" size={12} />}>
            Metrics
          </Button>
        ) : null}
        <Popover
          label="Display"
          placement="bottom end"
          isOpen={displayOpen}
          trigger={
            <Button size="sm" variant="neutral" icon={<Icon name="settings" size={12} />}>
              Display
            </Button>
          }
        >
          <div className={css.display}>
            <SegmentedControl
              label="Text"
              value="raw"
              onChange={noop}
              options={[
                { value: 'raw', label: 'Raw' },
                { value: 'rendered', label: 'Rendered' },
              ]}
            />
            {page === 'compare' && !metricsButton ? (
              <fieldset className={css.fields}>
                <legend>
                  <Text variant="sm" tone="muted">
                    Metric columns
                  </Text>
                </legend>
                <Switch defaultSelected>accuracy</Switch>
                <Switch defaultSelected>faithfulness</Switch>
              </fieldset>
            ) : null}
            <fieldset className={css.fields}>
              <legend>
                <Text variant="sm" tone="muted">
                  Item fields
                </Text>
              </legend>
              <Switch defaultSelected>category</Switch>
              <Switch defaultSelected>difficulty</Switch>
            </fieldset>
          </div>
        </Popover>
        <Button size="sm" variant="accent" icon={<Icon name="download" size={12} />}>
          CSV
        </Button>
      </span>
    </div>
  );
}

function runColumnsToday(): Column<RunRow>[] {
  return d7Columns('B').map((c) =>
    c.id === 'status'
      ? {
          ...c,
          header: 'Status',
          width: 110,
          cell: (r: RunRow) => {
            const k = PASSED[r.n]!;
            return <StateTag tone={k === 12 ? 'success' : 'danger'}>{k === 12 ? 'Pass' : 'Fail'}</StateTag>;
          },
        }
      : c,
  );
}

function MetricHead({ index, metric, setStart }: { index: number; metric: string; setStart: boolean }) {
  return (
    <span className={cmpList.colHead} data-set-start={setStart ? '' : undefined}>
      <span className={cmpList.colName}>{metric}</span>
      <RunTag index={index} showName={false} />
    </span>
  );
}

function compareColumns(): Column<RunRow>[] {
  const metric = (m: 'accuracy' | 'faithfulness', side: 0 | 1): Column<RunRow> => ({
    id: `metric:${m}:${side}`,
    header: <MetricHead index={side} metric={m} setStart={m === 'faithfulness' && side === 0} />,
    label: `${m} ${side ? 'B' : 'A'}`,
    type: 'score',
    align: 'center',
    width: m === 'accuracy' ? 104 : 112,
    sort: { key: `${m}-${side}`, first: 'desc' },
    cell: (r) => {
      const v = (m === 'accuracy' ? P_ACC : P_FAITH)[r.n]![side];
      const base = (m === 'accuracy' ? P_ACC : P_FAITH)[r.n]![0];
      const move = side && v !== base ? (v > base ? 'improved' : 'regressed') : null;
      const verdict = m === 'accuracy' ? (v === 1 ? 'pass' : 'fail') : v >= 0.7 ? 'pass' : 'fail';
      return (
        <span
          className={cmpList.cell}
          data-set-start={m === 'faithfulness' && side === 0 ? '' : undefined}
          data-move={move ?? undefined}
        >
          <ScoreValue
            variant="plain"
            value={v}
            type={m === 'accuracy' ? 'boolean' : 'score'}
            verdict={verdict}
            text={m === 'accuracy' ? (v === 1 ? 'True' : 'False') : undefined}
          />
          {move ? (
            <span className={cmpList.move} data-move={move}>
              {move === 'improved' ? '▲' : '▼'}
            </span>
          ) : null}
        </span>
      );
    },
  });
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
      id: 'input',
      header: 'Input',
      flex: true,
      minWidth: 220,
      wrap: true,
      cell: (r) => <span dir="rtl">{INPUTS[r.n]}</span>,
    },
    metric('accuracy', 0),
    metric('accuracy', 1),
    metric('faithfulness', 0),
    metric('faithfulness', 1),
  ];
}

function RunKey() {
  return (
    <ul className={cmpItems.runKey} aria-label="Run colours">
      <li>
        <RunTag index={0} name="Pass 1" baseline />
      </li>
      <li>
        <RunTag index={1} name="Pass 4" />
      </li>
    </ul>
  );
}

const THREE = RUN_ROWS.slice(0, 3);

function D11Page({ option, displayOpen = false }: { option: 'A' | 'B'; displayOpen?: boolean }) {
  return (
    <Page shot="d11">
      <div className={css.pair}>
        <div data-shot="d11-run">
          <ReportSection
            id="run-items"
            title="Items"
            description="Every input, outcome and metric. Filters apply to the table and to every section above."
          >
            <div className={css.stack}>
              <UnifiedToolbar page="run" metricsButton={false} />
              <DataTable<RunRow>
                aria-label="Items"
                columns={runColumnsToday()}
                rows={THREE}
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
        <div data-shot="d11-compare">
          <ReportSection
            id="compare-items"
            title="Items"
            description="Every aligned item, side by side: inputs, outputs, scores and review metadata. Filters apply to the table and to every section above."
          >
            <div className={css.stack}>
              <UnifiedToolbar page="compare" metricsButton={option === 'B'} displayOpen={displayOpen} />
              <RunKey />
              <DataTable<RunRow>
                aria-label="Items"
                columns={compareColumns()}
                rows={THREE}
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
    </Page>
  );
}

/* ---------- D12: one layout for Metrics and Execution in the drawer ---------- */

interface Head {
  key: string;
  name: string;
  /** The compare run's position (letter tile); none on the run page. */
  run?: number;
  baseline?: boolean;
  glyph?: boolean;
}

interface MetricLine {
  metric: string;
  passIf: string;
  type: 'boolean' | 'score';
  values: number[];
  mean: number;
  reason: string;
  /** The change of each column against the baseline (compare only). */
  deltas?: (string | null)[];
}

/** RUN item #1, passes 1 to 3 in view (the run drawer shows at most 3 at a time); the mean is over all 12 passes. */
const RUN_HEADS: Head[] = [
  { key: 'p1', name: 'Pass 1', glyph: true },
  { key: 'p2', name: 'Pass 2', glyph: true },
  { key: 'p3', name: 'Pass 3', glyph: true },
];
const RUN_LINES: MetricLine[] = [
  {
    metric: 'accuracy',
    passIf: '≥100%',
    type: 'boolean',
    values: [1, 1, 1],
    mean: 1,
    reason: 'The result set matches.',
  },
  {
    metric: 'faithfulness',
    passIf: '≥70%',
    type: 'score',
    values: [0.78, 0.831, 0.82],
    mean: 0.834,
    reason: 'Grounded in the retrieved rows.',
  },
];
const RUN_FACTS: { label: string; key: string; values: string[] }[] = [
  { label: 'Latency', key: 'latency', values: ['22.7s', '20.0s', '18.4s'] },
  { label: 'Tokens', key: 'tokens', values: ['8.3K', '8.3K', '8.3K'] },
  { label: 'LLM calls', key: 'llm', values: ['2', '2', '2'] },
  { label: 'Tool calls', key: 'tools', values: ['1', '1', '1'] },
  { label: 'Tool errors', key: 'tool-errors', values: ['0', '0', '0'] },
];

/** P item #1: Pass 1 (Baseline) and Pass 4. */
const P_HEADS: Head[] = [
  { key: 'a', name: 'Pass 1', run: 0, baseline: true },
  { key: 'b', name: 'Pass 4', run: 1 },
];
const P_LINES: MetricLine[] = [
  {
    metric: 'accuracy',
    passIf: '≥100%',
    type: 'boolean',
    values: [1, 1],
    mean: 1,
    reason: 'The result set matches.',
    deltas: [null, null],
  },
  {
    metric: 'faithfulness',
    passIf: '≥70%',
    type: 'score',
    values: [0.78, 0.756],
    mean: 0.768,
    reason: 'Grounded in the retrieved rows.',
    deltas: [null, '▼ −2.4'],
  },
];
const P_FACTS: { label: string; key: string; values: string[]; deltas: string[] }[] = [
  { label: 'Latency', key: 'latency', values: ['22.7s', '18.7s'], deltas: ['', '▼ −18%'] },
  { label: 'Tokens', key: 'tokens', values: ['8.3K', '8.3K'], deltas: ['', '≈ same'] },
  { label: 'LLM calls', key: 'llm', values: ['2', '2'], deltas: ['', '≈ same'] },
  { label: 'Tool calls', key: 'tools', values: ['1', '1'], deltas: ['', '≈ same'] },
  { label: 'Tool errors', key: 'tool-errors', values: ['0', '0'], deltas: ['', '≈ same'] },
];

function verdictOf(line: MetricLine, v: number): 'pass' | 'fail' {
  return line.type === 'boolean' ? (v >= 1 ? 'pass' : 'fail') : v >= 0.7 ? 'pass' : 'fail';
}

// a true/false metric reads True/False as on both live drawers; a share of passes reads as a percent
function boolText(line: MetricLine, v: number): string | undefined {
  if (line.type !== 'boolean') return undefined;
  return v === 1 ? 'True' : v === 0 ? 'False' : pct(v);
}

function HeadName({ head }: { head: Head }) {
  return (
    <span className={s.runHead}>
      <span className={s.runName}>
        {head.run !== undefined ? <RunTag index={head.run} showName={false} /> : null}
        <span className={s.runLink}>{head.name}</span>
        {head.glyph ? (
          <span className={p.passGlyph} data-kind="pass" role="img" aria-label="Passed">
            <Icon name="check" size={12} />
          </span>
        ) : null}
      </span>
      {head.baseline ? (
        <Flag tone="info" icon="star">
          Baseline
        </Flag>
      ) : null}
    </span>
  );
}

/** Option A: the compare recipe (a column per pass or run, the score and its reason in the cell, then Mean). */
function MatrixMetrics({ heads, lines }: { heads: Head[]; lines: MetricLine[] }) {
  const n = heads.length + 1;
  return (
    <PaneSection title="Metrics" part="metrics-section" collapsible>
      <div
        className={s.matrix}
        role="table"
        aria-label="Metrics of each pass"
        style={{ ['--cmp-cols' as string]: `24px minmax(132px, 184px) repeat(${n}, minmax(160px, 1fr))` }}
      >
        <div className={s.mhead} role="row">
          <span role="columnheader" className={s.lead} />
          <span role="columnheader" className={s.colTitle}>
            Metric
          </span>
          {heads.map((h) => (
            <span key={h.key} role="columnheader" className={s.runHead}>
              <HeadName head={h} />
            </span>
          ))}
          <span role="columnheader" className={s.runHead}>
            <span className={s.runName}>
              <span className={s.runLink}>Mean</span>
            </span>
          </span>
        </div>
        {lines.map((line) => (
          <div key={line.metric} className={s.mrow} role="row">
            <span role="cell" className={s.lead}>
              <IconButton label={`Show the details of ${line.metric}`} icon="chevron-right" />
            </span>
            <span role="rowheader" className={s.nameCell}>
              <span className={p.metricName}>{line.metric}</span>
              <span className={s.passIf}>Pass if {line.passIf}</span>
            </span>
            {line.values.map((v, i) => (
              <div key={heads[i]!.key} role="cell" className={s.cell}>
                <div className={s.cellTop}>
                  <ScoreValue
                    variant="plain"
                    value={v}
                    type={line.type}
                    verdict={verdictOf(line, v)}
                    text={boolText(line, v)}
                    className={p.score}
                  />
                  {line.deltas?.[i] ? (
                    <span className={s.delta} data-move="regressed">
                      {line.deltas[i]}
                    </span>
                  ) : null}
                  <span className={s.cellAct}>
                    <IconButton label={`Edit the ${line.metric} score`} icon="edit" tile />
                  </span>
                </div>
                <p className={p.reason}>{line.reason}</p>
              </div>
            ))}
            <div role="cell" className={s.cell}>
              <div className={s.cellTop}>
                <ScoreValue
                  variant="plain"
                  value={line.mean}
                  type={line.type}
                  verdict={verdictOf(line, line.mean)}
                  text={boolText(line, line.mean)}
                  className={p.score}
                />
              </div>
              <p className={p.reason} data-empty="">
                Over all 12 passes
              </p>
            </div>
          </div>
        ))}
      </div>
    </PaneSection>
  );
}

interface FactRow {
  key: string;
  label: string;
  values: string[];
  deltas?: string[];
}

function FactsTable({ heads, facts }: { heads: Head[]; facts: FactRow[] }) {
  const columns: Column<FactRow>[] = [
    {
      id: 'fact',
      header: 'Fact',
      width: 168,
      resizable: false,
      cell: (r) => <span className={s.factName}>{r.label}</span>,
    },
    ...heads.map((h, i): Column<FactRow> => ({
      id: h.key,
      header: <HeadName head={h} />,
      label: h.name,
      align: 'center',
      flex: true,
      minWidth: 160,
      resizable: false,
      cell: (r) => (
        <span className={s.statValue}>
          <span className={s.statNum}>{r.values[i]}</span>
          {r.deltas?.[i] ? (
            <span className={s.delta} data-move={r.deltas[i]!.startsWith('▼') ? 'improved' : 'same'}>
              {r.deltas[i]}
            </span>
          ) : null}
        </span>
      ),
    })),
  ];
  return (
    <PaneSection title="Execution" part="execution" collapsible>
      <div className={s.facts}>
        <DataTable<FactRow>
          aria-label="Execution of each pass"
          columns={columns}
          rows={facts}
          rowKey={(r) => r.key}
          density="regular"
          densityLocked
          columnMenu={false}
          stripe="report"
          stickyHeader={false}
          responsive="scroll"
        />
      </div>
    </PaneSection>
  );
}

/** Option B: the run page recipe (a pill per column, Mean and Pass if, the reason behind the row arrow). */
function PillMetrics({ heads, lines }: { heads: Head[]; lines: MetricLine[] }) {
  const cols = metricColumns({
    multi: true,
    scores: heads.length + 1,
    passIf: true,
    reason: false,
    name: 148,
  });
  return (
    <PaneSection
      title="Metrics"
      part="metrics-section"
      collapsible
      aside={
        <Button size="sm" variant="neutral">
          Expand all
        </Button>
      }
    >
      <section className={p.block} data-tone="neutral" data-part="metrics" aria-label="Metrics">
        <div
          className={p.mgrid}
          data-multi=""
          data-noreason=""
          role="table"
          aria-label="Metrics"
          style={columnStyle(cols)}
        >
          <div className={p.mhead} role="row">
            <span role="columnheader" className={p.leadCell} />
            <span role="columnheader" className={p.mtitle}>
              Metric
            </span>
            {heads.map((h) => (
              <span key={h.key} role="columnheader" data-center="">
                <span className={css.pillHead}>
                  {h.run !== undefined ? <RunTag index={h.run} showName={false} /> : null}
                  {h.name}
                  {h.baseline ? <Icon name="star" size={12} aria-label="Baseline" /> : null}
                </span>
              </span>
            ))}
            <span role="columnheader" data-center="">
              Mean
            </span>
            <span role="columnheader" data-center="">
              Pass if
            </span>
            <span role="columnheader" className={p.actionCell} />
          </div>
          {lines.map((line) => (
            <div key={line.metric} className={p.mrow} role="row" data-expandable="">
              <span role="cell" className={p.leadCell}>
                <IconButton label={`Show the reasons of ${line.metric}`} icon="chevron-right" />
              </span>
              <span role="cell" className={p.nameCell}>
                <span className={p.metricName}>{line.metric}</span>
              </span>
              {line.values.map((v, i) => (
                <span key={heads[i]!.key} role="cell" data-center="">
                  <span className={p.cellScore}>
                    <ScoreValue
                      variant="pill"
                      value={v}
                      type={line.type}
                      verdict={verdictOf(line, v)}
                      text={boolText(line, v)}
                      className={p.score}
                    />
                    {line.deltas?.[i] ? (
                      <span className={s.delta} data-move="regressed">
                        {line.deltas[i]}
                      </span>
                    ) : null}
                  </span>
                </span>
              ))}
              <span role="cell" data-center="">
                <span className={p.cellScore}>
                  <ScoreValue
                    variant="pill"
                    value={line.mean}
                    type={line.type}
                    verdict={verdictOf(line, line.mean)}
                    text={boolText(line, line.mean)}
                    className={p.score}
                  />
                </span>
              </span>
              <span role="cell" data-center="" className={p.passIf}>
                {line.passIf}
              </span>
              <span role="cell" className={p.actionCell}>
                <IconButton label={`Edit the ${line.metric} score`} icon="edit" tile />
              </span>
            </div>
          ))}
        </div>
      </section>
    </PaneSection>
  );
}

/** Option B: the run page's Execution tiles, repeated once per run. */
function TileExecution({ heads, facts }: { heads: Head[]; facts: FactRow[] }) {
  return (
    <PaneSection title="Execution" part="execution" collapsible>
      <div className={css.tileRuns}>
        {heads.map((h, i) => (
          <div key={h.key} className={css.tileRun}>
            <HeadName head={h} />
            <div className={p.stats}>
              <StatStrip
                variant="compact"
                aria-label={`Execution of ${h.name}`}
                items={withFactIcons(
                  facts.map((f) => ({
                    key: f.key,
                    label: f.label,
                    value: f.values[i]!,
                    sub: f.deltas?.[i] ? <span className={s.delta}>{f.deltas[i]}</span> : undefined,
                  })),
                )}
              />
            </div>
          </div>
        ))}
      </div>
    </PaneSection>
  );
}

function Drawer({ width, shot, children }: { width: number; shot: string; children: ReactNode }) {
  return (
    <div className={css.drawerPage}>
      <div className={`${p.body} ${css.drawer}`} style={{ width } as CSSProperties} data-shot={shot}>
        {children}
      </div>
    </div>
  );
}

function D12APage() {
  return (
    <Drawer width={1040} shot="d12-run">
      <MatrixMetrics heads={RUN_HEADS} lines={RUN_LINES} />
      <FactsTable heads={RUN_HEADS} facts={RUN_FACTS} />
    </Drawer>
  );
}

function D12BPage() {
  return (
    <Drawer width={1240} shot="d12-compare">
      <PillMetrics heads={P_HEADS} lines={P_LINES} />
      <TileExecution heads={P_HEADS} facts={P_FACTS} />
    </Drawer>
  );
}

/* ---------- registry ---------- */

export const ROUND25B_PAGES: Record<string, { Page: () => ReactNode }> = {
  'd5-a-rest': { Page: () => <Hero option="A" open={false} /> },
  'd5-a-open': { Page: () => <Hero option="A" open /> },
  'd5-b-open': { Page: () => <Hero option="B" open /> },
  'd7-a': { Page: () => <D7Page option="A" /> },
  'd7-b': { Page: () => <D7Page option="B" /> },
  'd10-today': { Page: () => <D10TodayStrips /> },
  'd10-a': { Page: () => <D10Page option="A" /> },
  'd10-b': { Page: () => <D10Page option="B" /> },
  'd11-a': { Page: () => <D11Page option="A" /> },
  'd11-a-display': { Page: () => <D11Page option="A" displayOpen /> },
  'd11-b': { Page: () => <D11Page option="B" /> },
  'd12-a': { Page: () => <D12APage /> },
  'd12-b': { Page: () => <D12BPage /> },
};

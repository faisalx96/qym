/** The Live area's route skeleton: it is in the main chunk, so it imports no page, chart library or data hook. */
import type { ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { ChartCard } from '@/features/run-detail/components/charts/ChartCard';
import { ShellSubbar } from '@/features/shell/ShellSubbar';
import { fullWidth } from '@/features/shell/layout';
import settingsStyles from '@/features/shell/settings/settings.module.css';
import { INERT } from '@/features/shell/skeletons/parts';
import { formatShortDayKey, zoneToday } from '@/lib/dates';
import {
  BarTrigger,
  Bone,
  Button,
  Card,
  CardTitle,
  Chip,
  ClearFiltersButton,
  DataTable,
  Disclosure,
  HelpMarker,
  Icon,
  IconButton,
  LinkButton,
  MultiSelect,
  PageHeader,
  SearchField,
  SectionHeader,
  SegmentedControl,
  Select,
  SkeletonFrame,
  StatStrip,
  TabPanel,
  Tabs,
  Text,
  Timeline,
  type Column,
  type DataTableProps,
} from '@/ui';
import activityStyles from './activity.module.css';
import judgesStyles from './components/turn/JudgesTab.module.css';
import { DIAGNOSES } from './lib/diagnosis';
import styles from './live.module.css';
import turnStyles from './turn.module.css';
import turnsStyles from './turns.module.css';
import workerStyles from './worker.module.css';

/*
 * Each frame below is the loaded Live page's layout with bones where the data goes, so the hand-off from the route
 * chunk, to the live-sources gate (LiveRoutes), to the page moves nothing. Titles, labels and column specs are copied
 * from the pages and their components: when a page changes its frame, change it here too.
 */

const noop = () => undefined;
const CONTENTS = { display: 'contents' } as const;

/** A bone as tall as a tag (the source name, a state tag). */
const tag = (w: string) => <Bone w={w} h="var(--badge-height)" style={{ verticalAlign: 'middle' }} />;

/** Lines of text as bones, each in its own line box. */
function BoneLines({ rows, widths = ['92%', '84%', '96%', '70%'] }: { rows: number; widths?: string[] }) {
  return (
    <div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i}>
          <Bone w={i === rows - 1 && rows > 1 ? '55%' : widths[i % widths.length]} />
        </div>
      ))}
    </div>
  );
}

type BoneColumn = Omit<Column<unknown>, 'cell'>;

/** The page's real DataTable in its loading form: its header row and bone rows (DataTable `loading`). */
function LoadingTable({
  label,
  columns,
  rows,
  children,
  ...props
}: {
  label: string;
  columns: BoneColumn[];
  rows: number;
  children?: ReactNode;
} & Omit<DataTableProps<unknown>, 'aria-label' | 'columns' | 'rows' | 'rowKey' | 'loading' | 'children'>) {
  return (
    <DataTable<unknown>
      {...props}
      aria-label={label}
      columns={columns}
      rows={[]}
      rowKey={() => ''}
      loading
      skeletonRows={rows}
      columnMenu={false}
    >
      {children}
    </DataTable>
  );
}

/** DataTable.Footer with the pagination still unknown: one control-high bone where the pages go. */
const tableFooter = (layout?: 'spread') => (
  <DataTable.Footer layout={layout} center={<Bone control w="24ch" />} />
);

/** The worker blocks' pagination row (WorkerPagination): "Showing 1 to 5 of N jobs" and the page buttons. */
const workerPagination = (
  <div className={workerStyles.pagination}>
    <span>
      <Bone w="22ch" />
    </span>
    <Bone control w="14ch" />
  </div>
);

/** The source control in the header meta: the source name tag (or a Select when there are several sources). */
const sourceControl = (
  <span key="source" className={styles.source} data-live-block="source">
    {tag('12ch')}
  </span>
);

/** ActivityLine's empty loading line, in the shell strip under the topbar: it reserves the strip's height. */
function ActivitySubbar() {
  return (
    <ShellSubbar>
      <section
        className={activityStyles.line}
        aria-label="Worker activity"
        aria-busy="true"
        data-live-block="activity-line"
        data-state="loading"
      />
    </ShellSubbar>
  );
}

/* ── /live: LiveOverviewPage ─────────────────────────────────────────────────────────────────────────────────── */

function OverviewSkeleton({ slug }: { slug: string }) {
  const [params] = useSearchParams();
  const day = params.get('day');
  const today = zoneToday();
  const period = !day || day === today ? 'today' : `on ${formatShortDayKey(day)}`;
  const trendDays = ['14', '30', '90'].includes(params.get('trend_days') ?? '')
    ? params.get('trend_days')!
    : '14';
  const source = params.get('source');
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <div className={styles.overviewHeader} data-live-block="header">
        <PageHeader
          title="Live evaluation"
          description="Every real user turn, evaluated as it happens"
          meta={[
            <span key="controls" className={styles.headerControls} {...INERT}>
              {sourceControl}
              <span className={styles.inline} data-live-block="day-switcher">
                <IconButton label="Previous day" icon="prev" onPress={noop} />
                <Bone control w="18ch" />
                <IconButton label="Next day" icon="next" isDisabled={!day || day >= today} onPress={noop} />
              </span>
            </span>,
          ]}
          actions={
            <div {...INERT}>
              <LinkButton
                to={`/projects/${encodeURIComponent(slug)}/live/worker${source ? `?${new URLSearchParams({ source })}` : ''}`}
              >
                Manage worker
              </LinkButton>
            </div>
          }
        />
      </div>
      <SkeletonFrame label="Loading live evaluation" style={CONTENTS}>
        <Card compact data-live-block="status">
          <dl className={styles.status}>
            {(
              [
                ['State', tag('8ch')],
                ['Last poll', <Bone key="poll" w="9ch" />],
                ['Last turn', <Bone key="turn" w="9ch" />],
                ['Judges', <Bone key="judges" w="16ch" />],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className={styles.statusItem}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <div className={styles.tiles} data-live-block="tiles" {...INERT}>
          <StatStrip
            aria-label="Day numbers"
            items={[
              { key: 'turns', label: `Turns ${period}`, help: 'Real user turns seen by the worker.' },
              { key: 'evaluated', label: 'Evaluated', help: 'Turns evaluated.' },
              {
                key: 'waiting',
                label: 'Waiting for evaluation',
                help: 'Turns received in qym but not evaluated yet.',
              },
              {
                key: 'primary',
                label: <Bone w="12ch" />,
                help: 'Mean primary metric score for this day. Skipped scores are excluded.',
              },
              {
                key: 'not-ok',
                label: 'Not OK',
                help: 'Turns without an OK diagnosis, including Inconclusive, Needs review, Not verified and Not judged. This is not a count of confirmed problems.',
              },
              { key: 'latency', label: 'Median latency', help: 'Median response latency.' },
            ].map((item) => ({ ...item, value: <Bone w="5ch" /> }))}
          />
        </div>
        <div className={styles.mixRow}>
          <Card
            data-live-block="mix"
            flush
            header={
              <SectionHeader
                title="Diagnosis mix"
                level="lg"
                as="h2"
                aside={
                  <Text variant="sm" tone="muted">
                    <Bone w="4ch" /> turns with a diagnosis {period}
                  </Text>
                }
              />
            }
          >
            <div className={styles.mixContent}>
              <div className={`${styles.mix} ${styles.mixPlot}`} data-live-block="mix-plot">
                <Bone block w="100%" h="100%" />
              </div>
              <LoadingTable
                label="Diagnosis mix"
                variant="embedded"
                edgePadding="card"
                responsive="scroll"
                rows={6}
                columns={[
                  { id: 'label', header: 'Diagnosis', minWidth: 100, flex: true },
                  { id: 'n', header: 'Turns', type: 'number', align: 'end', width: 60 },
                  { id: 'share', header: 'Share', type: 'number', align: 'end', width: 60 },
                  { id: 'view', header: 'View turns', width: 100, align: 'end' },
                ]}
              />
            </div>
          </Card>
          <Card
            data-live-block="means"
            flush
            header={<SectionHeader title={`Average scores ${period}`} level="lg" as="h2" />}
          >
            <LoadingTable
              label={`Average scores ${period}`}
              variant="embedded"
              edgePadding="card"
              responsive="scroll"
              rows={6}
              columns={[
                { id: 'label', header: 'Score', flex: true, minWidth: 100 },
                { id: 'meter', header: 'Score from 0 to 100%', hideLabel: true, flex: true, minWidth: 80 },
                { id: 'mean', header: 'Average', align: 'end', width: 90 },
              ]}
            />
          </Card>
        </div>
        <Card
          data-live-block="services"
          flush
          header={
            <SectionHeader
              level="lg"
              as="h2"
              title={
                <span className={styles.inline} {...INERT}>
                  Services
                  <HelpMarker label="service health">
                    The OK rate is the share of non-skipped numeric service scores meeting the pass threshold
                    for this day. Select a service to see turns where it was not OK.
                  </HelpMarker>
                </span>
              }
              aside={
                <Text variant="sm" tone="muted">
                  Health is the share of {period === 'today' ? "today's" : "that day's"} turns where the
                  service was OK
                </Text>
              }
            />
          }
        >
          <LoadingTable
            label="Services"
            variant="embedded"
            edgePadding="card"
            responsive="scroll"
            rows={7}
            columns={[
              { id: 'label', header: 'Service', flex: true, minWidth: 160 },
              { id: 'meter', header: `Health ${period}`, flex: true, minWidth: 120 },
              { id: 'health', header: 'Health', width: 100, align: 'end' },
              { id: 'canary', header: 'Canary', width: 130 },
              { id: 'latency', header: 'Canary time', width: 110, align: 'end' },
            ]}
          />
        </Card>
        <div data-live-block="trend" {...INERT}>
          <ChartCard
            title="Turns over time"
            headingAs="h2"
            slot={false}
            titleMeta={<Bone w="16ch" />}
            controls={
              <SegmentedControl
                label="Trend period"
                value={trendDays}
                onChange={noop}
                options={['14', '30', '90'].map((value) => ({ value, label: `${value}d` }))}
              />
            }
          >
            <div className={styles.trendContent}>
              <div className={styles.inline} aria-label="Diagnoses">
                {DIAGNOSES.map((item) => (
                  <span key={item.value} className={styles.legendItem}>
                    <span className={styles.swatch} style={{ background: item.color }} aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                ))}
              </div>
              <div className={styles.trendPlot} data-live-block="trend-plot">
                <Text as="h3" variant="sm" weight={600} className={styles.trendTitle}>
                  Turns per day, by diagnosis
                </Text>
                <div className={styles.trendPanel} data-live-panel="turns">
                  <Bone block w="100%" h="100%" card />
                </div>
                <div className={styles.trendXAxis} aria-hidden="true" />
              </div>
            </div>
          </ChartCard>
        </div>
        <Card
          data-live-block="days"
          flush
          header={
            <SectionHeader
              title="Days"
              level="lg"
              as="h2"
              aside={
                <Text variant="sm" tone="muted">
                  Click a day to see its turns
                </Text>
              }
            />
          }
        >
          <LoadingTable
            label="Days"
            variant="embedded"
            edgePadding="card"
            densityLocked
            responsive="scroll"
            fit="declared"
            minWidth={850}
            rows={14}
            columns={[
              { id: 'day', header: 'Day', width: 130, type: 'date' },
              { id: 'turns_seen', header: 'Turns', width: 75, type: 'number', align: 'end' },
              { id: 'evaluated', header: 'Evaluated', width: 90, type: 'number', align: 'end' },
              { id: 'waiting', header: 'Waiting', width: 85, type: 'number', align: 'end' },
              {
                id: 'primary_rate',
                header: <Bone w="10ch" />,
                label: 'Primary rate',
                width: 120,
                align: 'end',
              },
              { id: 'mix', header: 'Diagnosis mix', minWidth: 180, flex: true },
              { id: 'worker', header: 'Worker', width: 110, align: 'end' },
            ]}
          >
            {tableFooter('spread')}
          </LoadingTable>
        </Card>
      </SkeletonFrame>
    </div>
  );
}

/* ── /live/turns: LiveTurnsPage ──────────────────────────────────────────────────────────────────────────────── */

/** The URL filters TurnFilters counts (X07): a date range is one filter, the search text is one. */
const FILTER_GROUPS: string[][] = [
  ['day', 'from', 'to'],
  ['label'],
  ['mode'],
  ['status'],
  ['outcome'],
  ['metric', 'min', 'max'],
  ['service', 'service_status'],
  ['charts'],
  ['user'],
  ['conversation'],
  ['q'],
];
const MORE_GROUPS = ['mode', 'status', 'outcome', 'metric', 'service', 'charts', 'user', 'conversation'];

function TurnsSkeleton() {
  const [params] = useSearchParams();
  const day = params.get('day');
  const ranged = Boolean(params.get('from') || params.get('to'));
  const set = FILTER_GROUPS.filter((group) => group.some((key) => params.get(key)));
  const moreCount = set.filter((group) => MORE_GROUPS.includes(group[0]!)).length;
  // The second row holds a chip per set filter except the date, the diagnoses and the search, then Clear filters.
  const secondary = set.filter((group) => !['day', 'label', 'q'].includes(group[0]!));
  const labels = new Set(params.getAll('label'));
  return (
    <div className={`${fullWidth} ${turnsStyles.page}`}>
      <div data-live-block="header">
        <PageHeader
          title="Turns"
          description={<Bone w="22ch" />}
          meta={[sourceControl]}
          actions={
            <div {...INERT}>
              <LinkButton variant="accent" icon={<Icon name="download" size={12} />} data-live-block="export">
                Export CSV
              </LinkButton>
            </div>
          }
        />
      </div>
      <SkeletonFrame label="Loading turns" style={CONTENTS}>
        <div className={turnsStyles.filterBlock} data-live-block="filters" {...INERT}>
          <div className={turnsStyles.filters} role="group" aria-label="Turn filters">
            <div className={turnsStyles.filterControls} data-live-filter-controls>
              <SearchField
                className={turnsStyles.searchFilter}
                label="Search questions and answers"
                placeholder="Search question or answer"
                width="var(--search-width)"
                shortcut="/"
                value={params.get('q') ?? ''}
                onChange={noop}
              />
              {ranged && !day ? (
                <Bone control w="20ch" />
              ) : (
                <MultiSelect
                  label={day ? `Day: ${formatShortDayKey(day)}` : 'All days'}
                  selectionStyle="neutral"
                  summary={() => ''}
                  triggerVariant="bar"
                  searchable={false}
                  selectAll={false}
                  onlyAction={false}
                  items={[]}
                  value={new Set()}
                  onChange={noop}
                />
              )}
              <BarTrigger
                label="More filters"
                value={moreCount ? String(moreCount) : undefined}
                active={moreCount > 0}
              />
            </div>
            <Chip selectionStyle="neutral" isSelected={labels.size === 0} onChange={noop}>
              All
            </Chip>
            {DIAGNOSES.map((item) => (
              <Chip
                key={item.value}
                selectionStyle="neutral"
                mark={item.tone}
                markSeries={item.series}
                isSelected={labels.has(item.value)}
                onChange={noop}
              >
                {item.label}
              </Chip>
            ))}
          </div>
          {set.length > 0 ? (
            <div className={turnsStyles.filters} role="group" aria-label="Active filters">
              {secondary.map((group) => (
                <Bone key={group[0]} control w="14ch" />
              ))}
              <ClearFiltersButton count={set.length} onClear={noop} />
            </div>
          ) : null}
        </div>
        <div data-live-block="turns-table" className={turnsStyles.table}>
          <LoadingTable
            label="Live turns"
            cellAlign="first-line"
            renderExpanded={() => null}
            responsive="scroll"
            fit="declared"
            rows={12}
            columns={[
              { id: 'turn_at', header: 'Time', width: 120, pin: 'start', type: 'date' },
              { id: 'question', header: 'Question', flex: true, minWidth: 240 },
              { id: 'label', header: 'Diagnosis', width: 220, type: 'status' },
              // The score columns come from the source's metric specs: their count and names are data.
              ...[1, 2, 3].map((n): BoneColumn => ({
                id: `metric:${n}`,
                header: <Bone w="6ch" />,
                label: `Score ${n}`,
                width: 88,
                align: 'end',
                mono: true,
                type: 'number',
              })),
              { id: 'latency_ms', header: 'Latency', width: 88, align: 'end', type: 'number' },
              { id: 'problems', header: 'Problems', width: 220 },
              { id: 'turn', header: 'Turn', width: 64, align: 'end', type: 'number' },
            ]}
          >
            {tableFooter()}
          </LoadingTable>
        </div>
      </SkeletonFrame>
    </div>
  );
}

/* ── /live/worker: LiveWorkerPage ────────────────────────────────────────────────────────────────────────────── */

/** WorkerBlock: a flush Card with the head in its header (a table block) or a Card with the head and a stack. */
function WorkerBlockFrame({
  name,
  title,
  table,
  footer,
  children,
}: {
  name: string;
  title: string;
  table?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const head = <SectionHeader title={title} />;
  return (
    <section id={name === 'problems' ? 'problems' : undefined} data-live-block={`worker-${name}`}>
      {table ? (
        <Card flush header={head} footer={footer}>
          {children}
        </Card>
      ) : (
        <Card footer={footer}>
          {head}
          <div className={workerStyles.stack}>{children}</div>
        </Card>
      )}
    </section>
  );
}

const SETTINGS_SECTIONS = ['Evaluation', 'Models', 'Langfuse', 'Evaluator traces', 'Dataiku', 'Database'];

function WorkerSkeleton() {
  return (
    <div className={`${fullWidth} ${styles.page} ${workerStyles.page}`}>
      <PageHeader
        title="Worker"
        meta={[sourceControl]}
        actions={
          <div {...INERT}>
            <Button variant="primary" icon={<Icon name="plus" size={12} />} onPress={noop}>
              Backfill a day range
            </Button>
            {/* Pause or Resume evaluation: the label follows the worker's state. */}
            <Bone control w="17ch" />
          </div>
        }
      />
      <SkeletonFrame label="Loading the worker" className={workerStyles.grid}>
        <section className={workerStyles.stack} data-live-block="worker-status" aria-label="Worker status">
          <StatStrip
            aria-label="Worker statistics"
            variant="compact"
            items={['State', 'Last poll', 'Last turn', 'Problems, last hour', 'Current job'].map((label) => ({
              key: label,
              label,
              value: <Bone w="8ch" />,
              sub: <Bone w="14ch" />,
            }))}
          />
        </section>
        <WorkerBlockFrame name="problems" title="Problems" table footer={workerPagination}>
          <div className={workerStyles.problemsFilters} {...INERT}>
            <MultiSelect
              label="Component"
              triggerVariant="bar"
              emptyMeansAll
              items={[]}
              value={new Set()}
              onChange={noop}
            />
            <MultiSelect
              label="Level"
              triggerVariant="bar"
              emptyMeansAll
              items={[
                { key: 'error', label: 'Errors' },
                { key: 'warning', label: 'Warnings' },
              ]}
              value={new Set()}
              onChange={noop}
            />
            <ClearFiltersButton count={0} onClear={noop} />
          </div>
          <LoadingTable
            label="Worker problems"
            variant="embedded"
            density="regular"
            verticalAlign="top"
            fit="declared"
            responsive="cards"
            rows={5}
            columns={[
              { id: 'time', header: 'Time', width: 140, priority: 2, type: 'date' },
              { id: 'level', header: 'Level', width: 100, priority: 2, type: 'status' },
              { id: 'component', header: 'Where', width: 140, priority: 2 },
              { id: 'message', header: 'What happened', priority: 1, flex: true, minWidth: 320 },
              { id: 'frequency', header: 'How often', width: 120, align: 'end', priority: 2 },
              { id: 'actions', header: 'Actions', hideLabel: true, width: 48, priority: 2, type: 'actions' },
            ]}
          />
        </WorkerBlockFrame>
        <WorkerBlockFrame name="jobs" title="Jobs" table footer={workerPagination}>
          <LoadingTable
            label="Worker jobs"
            variant="embedded"
            density="regular"
            verticalAlign="top"
            fit="declared"
            responsive="cards"
            rows={5}
            columns={[
              { id: 'kind', header: 'Kind', width: 120, priority: 1 },
              { id: 'range', header: 'Days', width: 120, priority: 2 },
              { id: 'status', header: 'Status', width: 110, priority: 2, type: 'status' },
              { id: 'progress', header: 'Progress', flex: true, minWidth: 180, priority: 2 },
              { id: 'evaluated', header: 'Evaluated', width: 90, align: 'end', priority: 2, type: 'number' },
              { id: 'failed', header: 'Failed', width: 90, align: 'end', priority: 2, type: 'number' },
              {
                id: 'skipped_existing',
                header: 'Already done',
                width: 110,
                align: 'end',
                priority: 2,
                type: 'number',
              },
              { id: 'requested_by', header: 'Started by', width: 150, priority: 2 },
              { id: 'requested_at', header: 'Started', width: 150, priority: 2, type: 'date' },
              { id: 'actions', header: 'Actions', hideLabel: true, width: 140, priority: 2, type: 'actions' },
            ]}
          />
        </WorkerBlockFrame>
        <div className={workerStyles.settingsRow}>
          <WorkerBlockFrame
            name="settings"
            title="Settings"
            footer={
              <div className={settingsStyles.saveFooter} data-save-footer>
                <div className={settingsStyles.saveState}>
                  <Bone w="18ch" />
                </div>
                <div className={settingsStyles.cardAction}>
                  <Bone control w="12ch" />
                </div>
              </div>
            }
          >
            <div className={workerStyles.stack} {...INERT}>
              <Bone w="28ch" />
              <div className={workerStyles.workerKey}>
                <Select
                  label="Worker key"
                  items={[]}
                  value={null}
                  onChange={noop}
                  placeholder=""
                  help="Secrets are delivered to this key only."
                />
              </div>
              {SETTINGS_SECTIONS.map((title) => (
                <section key={title} className={workerStyles.settingsSection} aria-label={title}>
                  <Disclosure layout="columns" title={title} summary={<Bone w="30ch" />} open={false} />
                </section>
              ))}
            </div>
          </WorkerBlockFrame>
          <WorkerBlockFrame name="history" title="Versions">
            <Timeline
              aria-label="Settings history"
              markAlign="start"
              items={[0, 1, 2, 3].map((i) => ({
                key: String(i),
                time: <Bone w="10ch" />,
                icon: 'settings',
                tone: 'neutral',
                title: <Bone w="3ch" />,
                meta: <Bone w={`${10 + (i % 3) * 2}ch`} />,
                detail: <Bone w={`${24 + (i % 2) * 8}ch`} />,
              }))}
            />
          </WorkerBlockFrame>
        </div>
      </SkeletonFrame>
    </div>
  );
}

/* ── /live/turns/:turnId: LiveTurnPage ───────────────────────────────────────────────────────────────────────── */

const TURN_TABS = [
  { id: 'diagnosis', label: 'Diagnosis' },
  { id: 'answer', label: 'Answer and SQL' },
  { id: 'judges', label: 'Judges' },
  { id: 'charts', label: 'Charts' },
  { id: 'services', label: 'Services and tools' },
  { id: 'conversation', label: 'Conversation' },
  { id: 'evaluator', label: 'Evaluator' },
];

/** The cards each tab's loading frame shows (LiveTurnPage's pending branch), with their lines of text. */
const TAB_CARDS: Record<string, [string, number][]> = {
  diagnosis: [
    ['How we got here', 6],
    ['Insightor rules behind this verdict', 1],
    ['What Insightor did', 4],
  ],
  answer: [
    ['Final answer', 5],
    ['SQL comparison', 12],
  ],
  services: [
    ['Services', 8],
    ['Tool calls', 6],
  ],
  conversation: [['Turns in this conversation', 6]],
  evaluator: [
    ['How this turn was evaluated', 8],
    ['Scores', 8],
    ['Problems during evaluation', 2],
    ['Raw evaluation detail', 1],
  ],
};

/** EvidenceCard: a Card with the turn page's h2 CardTitle. */
function EvidenceFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card header={<CardTitle as="h2" className={turnStyles.cardTitle} title={title} />}>{children}</Card>
  );
}

function TurnTabBody({ tab }: { tab: string }) {
  if (tab === 'judges')
    return (
      <div className={judgesStyles.stack}>
        <div className={judgesStyles.columns}>
          {['A', 'B'].map((side) => (
            <Card
              key={side}
              flush
              header={<CardTitle as="h2" className={turnStyles.cardTitle} title={`Judge ${side}`} />}
            >
              {['Scores', 'Reasoning', 'Deviations'].map((facet) => (
                <section key={facet} className={judgesStyles.facet}>
                  <div className={judgesStyles.facetInner}>
                    <Text as="h3" variant="base" weight={600}>
                      {facet}
                    </Text>
                    <BoneLines rows={facet === 'Scores' ? 2 : 4} />
                  </div>
                </section>
              ))}
            </Card>
          ))}
        </div>
      </div>
    );
  if (tab === 'charts')
    return (
      <div className={turnStyles.stack}>
        {[1, 2].map((n) => (
          <EvidenceFrame key={n} title={`Chart ${n}`}>
            <div className={turnStyles.loadingChart}>
              <Bone block w="100%" h="100%" card />
            </div>
            <BoneLines rows={3} />
          </EvidenceFrame>
        ))}
      </div>
    );
  return (
    <>
      {(TAB_CARDS[tab] ?? TAB_CARDS.diagnosis!).map(([title, rows]) => (
        <EvidenceFrame key={title} title={title}>
          <BoneLines rows={rows} />
        </EvidenceFrame>
      ))}
    </>
  );
}

function TurnSkeleton() {
  const [params] = useSearchParams();
  const requested = params.get('tab');
  const tab = TURN_TABS.some((item) => item.id === requested) ? requested! : 'diagnosis';
  const list = params.get('list');
  return (
    <div className={`${fullWidth} ${turnStyles.page}`}>
      <div className={turnStyles.header} data-live-block="turn-header">
        <PageHeader
          title={
            <span className={turnStyles.question}>
              <Bone w="min(48ch, 80%)" />
            </span>
          }
          actions={
            <div className={turnStyles.headerTools} {...INERT}>
              <div className={turnStyles.inline}>
                <Text as="span" variant="sm" tone="muted">
                  Explanations in:
                </Text>
                {/* The saved language is read by the page (ExplanationLanguage); English is the default. */}
                <SegmentedControl
                  label="Explanation language"
                  value="en"
                  onChange={noop}
                  options={[
                    { value: 'en', label: 'English' },
                    {
                      value: 'ar',
                      label: (
                        <span lang="ar" dir="rtl">
                          العربية
                        </span>
                      ),
                    },
                    { value: 'both', label: 'Both' },
                  ]}
                />
              </div>
              {list ? (
                <span className={turnStyles.inline} data-live-block="turn-navigation">
                  <Button variant="neutral" icon={<Icon name="prev" size={12} />} isDisabled onPress={noop}>
                    Previous
                  </Button>
                  <Button
                    variant="neutral"
                    iconEnd={<Icon name="next" size={12} />}
                    isDisabled
                    onPress={noop}
                  >
                    Next
                  </Button>
                </span>
              ) : null}
              <Button variant="neutral" icon={<Icon name="retry" size={12} />} onPress={noop}>
                Re-evaluate
              </Button>
            </div>
          }
        />
        <div className={turnStyles.headerMeta}>
          <span className={turnStyles.time}>
            <Bone w="14ch" />
          </span>
          <span className={turnStyles.metaFact}>
            <span>User</span>
            <Bone w="12ch" />
          </span>
          <span className={turnStyles.metaFact}>
            <span>Conversation</span>
            <Bone w="14ch" />
          </span>
          <span className={turnStyles.time}>
            <Bone w="10ch" />
          </span>
        </div>
      </div>
      <SkeletonFrame label="Loading the turn" style={CONTENTS}>
        <Card compact data-live-block="why">
          <div className={turnStyles.verdictLine}>
            {tag('12ch')}
            <div className={turnStyles.verdictContent}>
              <BoneLines rows={2} />
            </div>
          </div>
        </Card>
        <StatStrip
          variant="compact"
          aria-label="Turn numbers"
          items={['Agent success', 'Compliance A', 'Compliance B', 'Latency', 'Result rows', 'Charts'].map(
            (label) => ({ key: label, label, value: <Bone w="4ch" /> }),
          )}
        />
        <div data-live-block="tabs" {...INERT}>
          <Tabs label="Turn sections" items={TURN_TABS} selected={tab} onSelect={noop}>
            <TabPanel id={tab} className={turnStyles.panel}>
              <TurnTabBody tab={tab} />
            </TabPanel>
          </Tabs>
        </div>
      </SkeletonFrame>
    </div>
  );
}

/* ── Route ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The Live page the URL names, as its loading frame, with the worker activity line's strip under the topbar.
 * Drawn while the account, the project, the Live chunk or the project's live sources load.
 */
export function LiveRouteSkeleton() {
  const { pathname } = useLocation();
  const match = /^\/projects\/([^/]+)\/live(?:\/(.*))?$/.exec(pathname.replace(/\/+$/, ''));
  const slug = match ? decodeURIComponent(match[1]!) : '';
  const rest = match?.[2] ?? '';
  const page = rest.startsWith('turns/') ? (
    <TurnSkeleton />
  ) : rest === 'turns' ? (
    <TurnsSkeleton />
  ) : rest === 'worker' ? (
    <WorkerSkeleton />
  ) : (
    <OverviewSkeleton slug={slug} />
  );
  return (
    <>
      <ActivitySubbar />
      {page}
    </>
  );
}

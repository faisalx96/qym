import {
  useMixedPerformanceRun,
  isPlatformRun,
  type MixedPerformanceRunRow,
} from '@/api/performancePlatform';
import { levelsColumns, useTableSize } from './components/shared/columns';
import { Person } from './components/shared/Name';
import { PlatformRun } from './components/platform/PlatformRun';
/** One performance run, while it goes on and after it ends: header, what happened, numbers, then tabs. */
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchPerformanceQuestions,
  performanceKeys,
  type PerformanceRunRead,
  isPerformanceRunActive,
  isPerformanceSwitchedOff,
} from '@/api/performance';
import { performancePath } from '@/app/routes';
import { useDocumentTitle } from '@/features/shell/hooks';
import { fullWidth } from '@/features/shell/layout';
import { useCrumbLabel } from '@/lib/crumb-label';
import {
  Bone,
  Card,
  CardTitle,
  DataTable,
  EmptyState,
  ErrorState,
  Icon,
  InlineNotice,
  PageHeader,
  Skeleton,
  StaleBanner,
  StatStrip,
  TextLink,
  TabPanel,
  Tabs,
  type Column,
  type StatStripItem,
} from '@/ui';
import { ChatPathCheck, noSuccessfulAnswers } from './components/run/answers';
import { ChartsTab } from './components/run/ChartsTab';
import { LogTab, type LogMode } from './components/run/LogTab';
import { ProgressTab, levelFrameColumns } from './components/run/ProgressTab';
import { QuestionsTab } from './components/run/QuestionsTab';
import { RunHeader } from './components/run/RunHeader';
import { SetupTab } from './components/run/SetupTab';
import { StopDialog } from './components/run/StopDialog';
import { TokenDialog } from './components/run/TokenDialog';
import { useSecondsSince } from './components/run/hooks';
import { finalStrip, liveStrip } from './components/run/numbers';
import { cachedRunRow } from './lib/cached';
import { aroundPerson, runNotice, whereLine, type RunNotice } from './components/run/words';
import { PlotCard } from './components/shared';
import styles from './components/run/run.module.css';

export type RunTab = 'progress' | 'questions' | 'log' | 'charts' | 'setup';
export type RunDialog = 'stop' | 'token';

export interface RunPageProps {
  slug: string;
  runId: string;
  /** This computer's clock, in ms. Passed in so a test or a fixed picture can hold it still. */
  now?: () => number;
  /** What is open when the page mounts. A person always starts on Progress with no dialog. */
  initial?: { tab?: RunTab; dialog?: RunDialog; logMode?: LogMode; question?: number };
}

const frame = `${fullWidth} ${styles.page}`;

const TABS = (questions?: number) => [
  { id: 'progress', label: 'Progress' },
  // An unknown count is not zero (§3.7): the loading frame shows no count.
  { id: 'questions', label: 'Questions', count: questions },
  { id: 'log', label: 'Log' },
  { id: 'charts', label: 'Charts' },
  { id: 'setup', label: 'Setup' },
];

/** The notice text, with the person it names drawn as a UserName (A8). */
function NoticeText({ notice }: { notice: RunNotice }) {
  const split = aroundPerson(notice.text, notice.person);
  if (!split) return <>{notice.text}</>;
  const [before, person, after] = split;
  return (
    <>
      {before}
      <Person id={person.id} name={person.name} />
      {after}
    </>
  );
}

function RunNoticeLine({ slug, read }: { slug: string; read: PerformanceRunRead }) {
  const [check] = useState(() => new ChatPathCheck());
  const received = read.counts.questions_received;
  const candidate =
    received > 0 &&
    !read.counts.questions_dropped &&
    (read.progress?.dropped?.questions ?? 0) === 0 &&
    (noSuccessfulAnswers(read) || (!read.progress && !read.summary));
  const result = useQuery({
    queryKey: [...performanceKeys.runQuestions(slug, read.run.id), 'chat-path', received],
    enabled: candidate,
    queryFn: ({ signal }) =>
      check.allNotFound(received, async (after_seq) => {
        const page = await fetchPerformanceQuestions(slug, read.run.id, {
          after_seq,
          page_size: 200,
          status: ['error'],
        });
        signal.throwIfAborted();
        return page;
      }),
    staleTime: Infinity,
  });
  if (candidate && result.data) {
    const edit = `${performancePath(slug, 'targets')}?edit=${encodeURIComponent(read.config.target.id)}`;
    return (
      <InlineNotice tone="danger" lead="Chat path not found (404)." data-testid="performance-run-notice">
        Every answer so far failed because the target’s chat path was not found.{' '}
        <TextLink to={edit}>Edit target</TextLink>
      </InlineNotice>
    );
  }
  const line = runNotice(read);
  return line ? (
    <InlineNotice tone={line.tone} lead={line.lead} data-testid="performance-run-notice">
      <NoticeText notice={line} />
    </InlineNotice>
  ) : null;
}

/** A bone at the height of a tag, so a skeleton line is as tall as the line it stands for. */
const bone = (width: string, label = 'Loading the run'): ReactNode => (
  <Skeleton kind="value" width={width} height="var(--badge-height)" label={label} />
);

/** A bone in a line of text (a notice, a caption): the text's own height, so the line keeps its line height. */
const textBone = (width: string, label: string): ReactNode => (
  <Skeleton kind="value" width={width} label={label} />
);

const FRAME_CELLS: StatStripItem[] = ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => ({
  key,
  label: bone('5em'),
  value: bone('3em'),
}));

/** A Breakpoint plan's usual six levels: the frame cannot know the count before the read (see the report). */
const FRAME_LEVELS = [1, 2, 3, 4, 5, 6];

/** The Limits card's columns, as the loaded card declares them, with bones in the cells. */
const LIMIT_FRAME_COLUMNS: Column<number>[] = [
  {
    id: 'limit',
    priority: 1,
    header: 'Limit',
    minWidth: 220,
    flex: true,
    primary: true,
    cell: () => textBone('14em', 'Loading the limits'),
  },
  {
    id: 'scope',
    priority: 2,
    header: 'Where',
    width: 120,
    cell: () => textBone('6em', 'Loading the limits'),
  },
  {
    id: 'measured',
    priority: 2,
    header: 'Measured',
    width: 110,
    align: 'center',
    cell: () => textBone('4em', 'Loading the limits'),
  },
  { id: 'result', priority: 1, header: 'Result', width: 110, cell: () => bone('4em', 'Loading the limits') },
];

/** The Questions tab with a bone for its count, so the tab keeps its width when the count arrives. */
const FRAME_TABS = TABS().map((item) =>
  item.id === 'questions'
    ? {
        ...item,
        label: (
          <span className={styles.countLabel}>
            {item.label}
            <Bone block w={18} h={18} />
          </span>
        ),
      }
    : item,
);

/**
 * The loading frame is the loaded layout (§7): the header, one notice line, the compact strip, the five tabs and the
 * Progress tab's plot, Limits and Levels cards, each drawn by the same components with skeleton values. A row of the
 * run in a cached runs list tells the frame the run's number, whether it ended (its result has limits) and its test.
 */
function RunFrame({ row }: { row?: MixedPerformanceRunRow }) {
  const size = useTableSize();
  const ended = row ? !isPerformanceRunActive(row.status) : false;
  const breakpoint = row ? row.test_type === 'breakpoint' : true;
  return (
    <div className={frame} data-performance-block="content" data-performance-frame="" aria-busy="true">
      <PageHeader
        wrap
        title={row ? `Run ${row.number}` : 'Run'}
        // State and verdict, test, target and host, who and when, dataset: as wide as their words, so the line wraps
        // where the loaded one does.
        meta={[bone('13em'), bone('6em'), bone('24em'), bone('24em'), bone('12em')]}
        actions={
          <>
            <Skeleton kind="value" width="7.5em" height="var(--control-height)" label="Loading the actions" />
            <Skeleton
              kind="value"
              width="10.5em"
              height="var(--control-height)"
              label="Loading the actions"
            />
          </>
        }
      />
      <div className={styles.body}>
        <InlineNotice tone="neutral">{textBone('min(40em, 100%)', 'Loading what happened')}</InlineNotice>
        <div data-performance-block="numbers">
          <StatStrip
            variant="compact-header"
            stacked
            pairs
            aria-label="The run in numbers"
            items={FRAME_CELLS}
          />
        </div>
        <Tabs
          fitNarrow
          label="Run sections"
          selected="progress"
          onSelect={() => undefined}
          items={FRAME_TABS}
        >
          <TabPanel id="progress">
            <div className={styles.stack}>
              <PlotCard title="Users over time" legend={bone('min(20em, 100%)', 'Loading the legend')}>
                <Skeleton kind="chart" height={230} label="Loading users over time" />
              </PlotCard>
              {ended ? (
                <Card
                  flush
                  as="section"
                  aria-label="Limits"
                  header={
                    <CardTitle
                      title="Limits"
                      description="One line per limit: what was allowed, what was measured, and the result."
                    />
                  }
                >
                  <DataTable
                    aria-label="Limits"
                    variant="embedded"
                    stripe="report"
                    verticalAlign="first-line-center"
                    fit="declared"
                    density="compact"
                    densityLocked
                    columns={LIMIT_FRAME_COLUMNS}
                    rows={[1]}
                    rowKey={(r) => r}
                  />
                </Card>
              ) : null}
              {breakpoint ? (
                <Card
                  flush
                  as="section"
                  aria-label="Levels"
                  header={
                    <CardTitle
                      title="Levels"
                      description={textBone('min(60em, 100%)', 'Loading the levels')}
                    />
                  }
                >
                  <DataTable
                    aria-label="Levels"
                    variant="embedded"
                    stripe="report"
                    columns={levelsColumns(levelFrameColumns(), size)}
                    rows={FRAME_LEVELS}
                    rowKey={(r) => r}
                    responsive="cards"
                    verticalAlign="first-line-center"
                    fit="declared"
                    stickyHeader={false}
                  />
                </Card>
              ) : null}
            </div>
          </TabPanel>
        </Tabs>
      </div>
    </div>
  );
}

export function RunPage({ slug, runId, now = Date.now, initial }: RunPageProps) {
  const query = useMixedPerformanceRun(slug, runId);
  const client = useQueryClient();
  // A platform run has its own page (PlatformRun); its row would not tell this frame anything.
  const [row] = useState(() => {
    const cached = cachedRunRow(client, slug, runId);
    return cached && !isPlatformRun(cached) ? cached : undefined;
  });
  const read = query.data;
  const [tab, setTab] = useState<RunTab>(initial?.tab ?? 'progress');
  const [dialog, setDialog] = useState<RunDialog | null>(initial?.dialog ?? null);
  const active = isPerformanceRunActive(read?.effective_status);
  const age = useSecondsSince(read?.received_at, active, now);
  useDocumentTitle(read ? `Run ${read.run.number} · Performance` : 'Run · Performance');
  useCrumbLabel(read ? `Run ${read.run.number}` : null);

  // The area is switched off on the platform: every route answers the same 404. Nothing to retry.
  if (isPerformanceSwitchedOff(query.error))
    return (
      <div className={frame} data-performance-block="content" data-performance-state="switched-off">
        <PageHeader wrap title="Run" />
        <div className={styles.body}>
          <EmptyState
            icon={<Icon name="ban" />}
            title="Performance tests are switched off"
            body="An administrator has turned this area off for the platform. Runs and their results show again once it is turned back on."
          />
        </div>
      </div>
    );

  if (!read)
    return query.isError ? (
      <div className={frame} data-performance-block="content">
        <PageHeader wrap title="Run" />
        <div className={styles.body}>
          <ErrorState
            error={query.error}
            title="Couldn’t load this run"
            notFoundMessage="This run is not in qym"
            parent={{ to: performancePath(slug), label: 'Performance' }}
            onRetry={() => void query.refetch()}
          />
        </div>
      </div>
    ) : (
      <RunFrame row={row} />
    );

  if (isPlatformRun(read))
    return (
      <PlatformRun
        slug={slug}
        runId={runId}
        read={read}
        stale={query.isError}
        onRetry={() => void query.refetch()}
        now={now}
      />
    );

  const { run, summary } = read;
  const done = !active;
  const where = done
    ? null
    : whereLine(read, read.seconds_since_report === null ? null : read.seconds_since_report + age);
  // The records the list holds: every question the runner sent, answered or cut off, less any qym could not store.
  const questions = Math.max(0, read.counts.questions_received - read.counts.questions_dropped);
  return (
    <div
      className={frame}
      data-performance-block="content"
      data-performance-run={run.id}
      data-performance-state={read.effective_status}
    >
      <RunHeader
        slug={slug}
        read={read}
        onStop={() => setDialog('stop')}
        onToken={() => setDialog('token')}
      />
      <div className={styles.body}>
        {query.isError ? (
          // A refresh failed after the run was shown: the last read stays, and the banner says how old it is (§3.7).
          <StaleBanner
            since={new Date(read.received_at)}
            now={new Date(now())}
            filtersApplied
            onRetry={() => void query.refetch()}
          />
        ) : null}
        <RunNoticeLine key={run.id} slug={slug} read={read} />
        {where ? (
          // Where the run is, as one line under the header (B22): no card of its own between the header and the tabs.
          <div role="group" aria-label="Where the run is" data-performance-block="status-line">
            <InlineNotice tone="info" lead={where.lead}>
              {where.text}
            </InlineNotice>
          </div>
        ) : null}
        {/* The one compact strip of page-wide numbers between the hero and the tabs (§4 Page anatomy). */}
        <div data-performance-block="numbers">
          <StatStrip
            variant="compact-header"
            stacked
            pairs
            aria-label="The run in numbers"
            live={!done}
            items={summary ? finalStrip(read) : liveStrip(read)}
          />
        </div>
        <Tabs
          fitNarrow
          label="Run sections"
          selected={tab}
          onSelect={(id) => setTab(id as RunTab)}
          items={TABS(questions)}
        >
          <TabPanel id={tab}>
            <div className={styles.stack} data-performance-tab={tab}>
              {tab === 'progress' ? <ProgressTab read={read} /> : null}
              {tab === 'questions' ? (
                <QuestionsTab slug={slug} runId={runId} read={read} initialOpen={initial?.question} />
              ) : null}
              {tab === 'log' ? (
                <LogTab slug={slug} runId={runId} read={read} initialMode={initial?.logMode} />
              ) : null}
              {tab === 'charts' ? <ChartsTab read={read} /> : null}
              {tab === 'setup' ? <SetupTab read={read} /> : null}
            </div>
          </TabPanel>
        </Tabs>
        <StopDialog
          slug={slug}
          runId={runId}
          read={read}
          open={dialog === 'stop'}
          onOpenChange={(open) => setDialog(open ? 'stop' : null)}
        />
        <TokenDialog
          slug={slug}
          runId={runId}
          read={read}
          open={dialog === 'token'}
          onOpenChange={(open) => setDialog(open ? 'token' : null)}
        />
      </div>
    </div>
  );
}

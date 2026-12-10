/**
 * The Live area's route skeleton: it is in the main chunk, so it imports no page, chart library or data hook.
 *
 * Each frame is the frame the Live page draws while its live sources load (LiveRoutes: LiveOverviewSkeleton,
 * LiveTurnsSkeleton, LiveTurnSkeleton and LiveWorkerSkeleton, under ActivityLinePlaceholder), so the hand-off from the
 * route chunk to the sources gate moves and changes nothing. Those frames live in the page modules (each carries its
 * page), so they are mirrored here: when one changes, change it here too.
 */
import type { ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { projectPath } from '@/app/routes';
import { ShellSubbar } from '@/features/shell/ShellSubbar';
import { fullWidth } from '@/features/shell/layout';
import { INERT, TableSkeleton, type SkeletonColumn } from '@/features/shell/skeletons/parts';
import {
  Bone,
  boneWidth,
  Card,
  CardTitle,
  Icon,
  KeyValueGrid,
  LinkButton,
  PageHeader,
  Skeleton,
  SkeletonFrame,
  StatStrip,
  TabPanel,
  Tabs,
  Text,
} from '@/ui';
import activityStyles from './activity.module.css';
import judgesStyles from './components/turn/JudgesTab.module.css';
import { overviewFrames } from './lib/overviewFrames';
import styles from './live.module.css';
import turnStyles from './turn.module.css';
import turnsStyles from './turns.module.css';
import workerStyles from './worker.module.css';

/** ActivityLinePlaceholder (components/ActivityLine.tsx): the line's empty loading frame in the shell strip. */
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

/* ── /live: LiveOverviewSkeleton and OverviewLoading (LiveOverviewPage.tsx) ─────────────────────────────────────── */

function OverviewSkeleton({ slug }: { slug: string }) {
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <div className={styles.overviewHeader} data-live-block="header">
        <PageHeader
          title="Live evaluation"
          description="Every real user turn, evaluated as it happens"
          meta={[
            <span key="controls" className={styles.headerControls}>
              <Bone w="16ch" />
              <Bone control w={190} />
            </span>,
          ]}
          actions={
            <div {...INERT}>
              <LinkButton to={projectPath(slug, 'live/worker')}>Manage worker</LinkButton>
            </div>
          }
        />
      </div>
      <div
        className={styles.loading}
        style={overviewFrames(undefined, 1)}
        data-live-loading="true"
        data-visible="true"
      >
        <Skeleton kind="chart" height="var(--live-status-height)" label="Loading worker status" />
        <Skeleton kind="chart" height="var(--live-tiles-height)" label="Loading day numbers" />
        <div className={styles.mixRow}>
          <Skeleton kind="chart" height="var(--live-mix-height)" label="Loading diagnosis mix" />
          <Skeleton kind="chart" height="var(--live-means-height)" label="Loading average scores" />
        </div>
        <Skeleton
          kind="chart"
          height="var(--live-services-height)"
          label="Loading service health and canaries"
        />
        <Skeleton kind="chart" height="var(--live-trend-height)" label="Loading turns over time" />
        <Skeleton kind="chart" height="var(--live-days-height)" label="Loading days" />
      </div>
    </div>
  );
}

/* ── /live/turns: LiveTurnsSkeleton and TurnsLoading (LiveTurnsPage.tsx) ────────────────────────────────────────── */

const TURNS_COLUMNS: SkeletonColumn[] = [
  { header: '', width: 36 },
  { header: 'Time', width: 120 },
  { header: 'Question', flex: true },
  { header: 'Diagnosis', width: 220 },
  // scoreHeaders(undefined): the score columns before the overview's metric specs are known
  ...['Success', 'Judge A', 'Judge B'].map((header) => ({ header, width: 88, type: 'number' as const })),
  { header: 'Latency', width: 88, type: 'number' },
  { header: 'Problems', width: 220 },
  { header: 'Turn', width: 64, type: 'number' },
];

function TurnsSkeleton() {
  return (
    <div className={`${fullWidth} ${turnsStyles.page}`}>
      <div data-live-block="header">
        <PageHeader
          title="Turns"
          description={<Bone w="18ch" />}
          meta={[<Bone key="source" w="20ch" />]}
          actions={
            <div {...INERT}>
              <LinkButton variant="accent" href="#" icon={<Icon name="download" size={12} />}>
                Export CSV
              </LinkButton>
            </div>
          }
        />
      </div>
      <div className={turnsStyles.filterBlock} {...INERT}>
        <div className={turnsStyles.filters}>
          <div className={turnsStyles.filterControls}>
            <Bone control w={260} />
            <Bone control w={96} />
            <Bone control w={96} />
          </div>
          {[44, 76, 104, 96, 96, 96, 112, 96, 124, 104, 136, 120, 116, 104, 96].map((w, i) => (
            <Bone key={i} control w={w} />
          ))}
        </div>
      </div>
      <div data-live-block="turns-table">
        <TableSkeleton label="Loading live turns" columns={TURNS_COLUMNS} rows={10} density="comfortable" />
      </div>
    </div>
  );
}

/* ── /live/worker: LiveWorkerSkeleton and WorkerLoading (LiveWorkerPage.tsx) ────────────────────────────────────── */

function WorkerSkeleton() {
  return (
    <div className={`${fullWidth} ${styles.page} ${workerStyles.page}`}>
      <PageHeader title="Worker" meta={[<Bone key="source" w="20ch" />]} />
      <div className={workerStyles.grid} data-live-loading="worker">
        {(
          [
            ['status', 180],
            ['problems', 360],
            ['jobs', 260],
            ['settings', 400],
          ] as const
        ).map(([name, height]) => (
          <div key={name} data-live-block={`worker-${name}`}>
            <Skeleton reserve kind="chart" height={height} label={`Loading worker ${name}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── /live/turns/:turnId: LiveTurnSkeleton and TurnLoading (LiveTurnPage.tsx) ───────────────────────────────────── */

const TURN_TABS = [
  { id: 'diagnosis', label: 'Diagnosis' },
  { id: 'answer', label: 'Answer and SQL' },
  { id: 'judges', label: 'Judges' },
  { id: 'charts', label: 'Charts' },
  { id: 'services', label: 'Services and tools' },
  { id: 'conversation', label: 'Conversation' },
  { id: 'evaluator', label: 'Evaluator' },
];

/** EvidenceCard (components/turn/Evidence.tsx): a card under a TurnCardTitle. */
function EvidenceCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card header={<CardTitle as="h2" title={title} className={turnStyles.cardTitle} />}>{children}</Card>
  );
}

/** JudgesLoading (components/turn/JudgesLoading.tsx): one facet's text lines as bones. */
function JudgeLines({ seed, rows }: { seed: number; rows: number }) {
  return (
    <div className={judgesStyles.facetBody}>
      <Text as="div">
        {Array.from({ length: rows }, (_, i) => (
          <Bone
            key={i}
            block
            w={i === rows - 1 ? boneWidth(seed + i, 40, 25) : boneWidth(seed + i, 85, 15)}
          />
        ))}
      </Text>
    </div>
  );
}

/** JudgesLoading (components/turn/JudgesLoading.tsx): the two judge cards in their loading form. */
function JudgesLoading() {
  return (
    <div className={judgesStyles.stack}>
      <div className={judgesStyles.columns}>
        {(['A', 'B'] as const).map((side, s) => (
          <SkeletonFrame key={side} label={`Loading Judge ${side}`}>
            <Card
              flush
              className={judgesStyles.judge}
              header={
                <div className={judgesStyles.aligned}>
                  <CardTitle
                    as="h2"
                    title={`Judge ${side}`}
                    aside={<Bone w="14ch" />}
                    className={turnStyles.cardTitle}
                  />
                </div>
              }
            >
              <section className={judgesStyles.facet}>
                <div className={judgesStyles.facetInner}>
                  <div className={judgesStyles.facetBody}>
                    <KeyValueGrid
                      columns={3}
                      dense
                      items={['SQL', 'Response', 'Overall'].map((label) => ({
                        key: label,
                        label,
                        value: <Bone w="5ch" />,
                      }))}
                    />
                  </div>
                </div>
              </section>
              {['Reasoning', 'Deviations'].map((facet, f) => (
                <section key={facet} className={judgesStyles.facet}>
                  <div className={judgesStyles.facetInner}>
                    <Text as="h3" variant="base" weight={600}>
                      {facet}
                    </Text>
                    <JudgeLines seed={s * 10 + f * 5} rows={facet === 'Reasoning' ? 4 : 2} />
                  </div>
                </section>
              ))}
            </Card>
          </SkeletonFrame>
        ))}
      </div>
    </div>
  );
}

/** The cards of the text tabs (TurnLoading): [title, lines]. */
const TAB_CARDS: Record<string, [string, number][]> = {
  conversation: [['Turns in this conversation', 6]],
  evaluator: [
    ['How this turn was evaluated', 8],
    ['Scores', 8],
    ['Problems during evaluation', 2],
    ['Raw evaluation detail', 1],
  ],
  services: [
    ['Services', 8],
    ['Tool calls', 6],
  ],
  answer: [
    ['Final answer', 5],
    ['SQL comparison', 12],
  ],
};

function TurnTabBody({ tab }: { tab: string }) {
  if (tab === 'charts')
    // LiveTurnSkeleton's chartSlots: 1 on the Charts tab before the turn is known
    return (
      <div data-live-block="charts-loading" data-chart-slots={1}>
        <div className={turnStyles.stack}>
          <EvidenceCard title="Chart 1">
            <div className={turnStyles.loadingChart}>
              <Skeleton kind="chart" height="100%" label="Loading chart screenshot 1" />
            </div>
            <Skeleton kind="lines" rows={3} label="Loading chart evidence 1" />
          </EvidenceCard>
        </div>
      </div>
    );
  if (tab === 'judges') return <JudgesLoading />;
  if (tab === 'diagnosis')
    return (
      <>
        <EvidenceCard title="How we got here">
          <Skeleton kind="lines" rows={6} label="Loading how we got here" />
        </EvidenceCard>
        <EvidenceCard title="Insightor rules behind this verdict">
          <Skeleton kind="lines" rows={1} label="Loading Insightor rules" />
        </EvidenceCard>
        <EvidenceCard title="What Insightor did">
          <Skeleton kind="lines" rows={4} label="Loading turn facts" />
        </EvidenceCard>
      </>
    );
  return (
    <>
      {(TAB_CARDS[tab] ?? TAB_CARDS.answer!).map(([title, rows]) => (
        <EvidenceCard key={title} title={title}>
          <Skeleton kind="lines" rows={rows} label={`Loading ${title.toLowerCase()}`} />
        </EvidenceCard>
      ))}
    </>
  );
}

function TurnSkeleton() {
  const [params] = useSearchParams();
  const selected = params.get('tab') || 'diagnosis';
  const tab = TURN_TABS.some((item) => item.id === selected) ? selected : 'diagnosis';
  return (
    <div className={`${fullWidth} ${turnStyles.page}`}>
      <div className={turnStyles.loading} data-visible="true" aria-busy="true">
        <Skeleton kind="chart" height="var(--turn-header-height)" label="Loading turn header" />
        <Card compact>
          <Skeleton kind="lines" rows={2} label="Loading verdict reason" />
        </Card>
        <StatStrip
          variant="compact"
          aria-label="Loading turn numbers"
          items={['Agent success', 'Compliance A', 'Compliance B', 'Latency', 'Result rows', 'Charts'].map(
            (label) => ({
              key: label,
              label,
              value: <Skeleton kind="value" width="3ch" label={`Loading ${label.toLowerCase()}`} />,
            }),
          )}
        />
        <div data-live-block="tabs" {...INERT}>
          <Tabs label="Turn sections" items={TURN_TABS} selected={tab} onSelect={() => undefined}>
            <TabPanel id={tab} className={turnStyles.panel}>
              <TurnTabBody tab={tab} />
            </TabPanel>
          </Tabs>
        </div>
      </div>
    </div>
  );
}

/* ── Route ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * The Live page the URL names, as its loading frame, with the worker activity line's strip under the topbar.
 * Drawn while the account, the project or the Live chunk loads.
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

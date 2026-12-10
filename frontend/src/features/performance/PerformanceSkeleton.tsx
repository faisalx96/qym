/** The Performance area's route skeleton: it is in the main chunk, so it imports no page, chart or data hook. */
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { performancePath } from '@/app/routes';
import { BarButton, LaunchBar } from '@/features/experiments/launch/review/LaunchBar';
import barStyles from '@/features/experiments/launch/review/launchBar.module.css';
import { fullWidth } from '@/features/shell/layout';
import { SettingsCard } from '@/features/shell/settings/SettingsCard';
import { INERT } from '@/features/shell/skeletons/parts';
import {
  Bone,
  Button,
  Card,
  CardTitle,
  DataTable,
  Icon,
  InlineNotice,
  KeyValueGrid,
  LinkButton,
  MultiSelect,
  PageHeader,
  SearchField,
  Section,
  SectionHeader,
  Select,
  SkeletonFrame,
  StatStrip,
  Stepper,
  TabPanel,
  Tabs,
  Text,
  TextLink,
  type Column,
  type RowAction,
} from '@/ui';
import homeStyles from './components/home/home.module.css';
import newStyles from './components/new/newRun.module.css';
import runStyles from './components/run/run.module.css';
import runnerStyles from './components/runner/runner.module.css';
import sharedStyles from './components/shared/shared.module.css';
import targetsStyles from './components/targets/targets.module.css';
import { KINDS, KIND_NAME, P95_HINT } from './lib/format';

/*
 * Each skeleton below is the page's own loading frame (the `!read` branch of each page), drawn with Bones under one
 * SkeletonFrame, so the hand-off to the page moves nothing. Titles, descriptions, labels and column specs are copied
 * from the pages and their components: when a page changes its frame, change it here too.
 */

const noop = () => undefined;

/** A bone in a line of text. */
const line = (w = '4em') => <Bone w={w} />;
/** A bone as tall as a tag (a StateTag, a dataset tag, a person), centred on its line like the page's shape. */
const tag = (w = '4em') => <Bone w={w} h="var(--badge-height)" style={{ verticalAlign: 'middle' }} />;
/** A bone as tall as a control. */
const control = (w: string) => <Bone control w={w} />;

/* ── Tables: the page's own columns, each placeholder cell a bone (home/placeholders.tsx) ─────────────────── */

type BoneColumn = Omit<Column<number>, 'cell' | 'secondary'> & { shape?: ReactNode; secondary?: ReactNode };

function boneColumns(specs: BoneColumn[]): Column<number>[] {
  return specs.map(({ shape, secondary, ...spec }) => ({
    ...spec,
    cell: () => shape ?? line(),
    secondary: secondary === undefined ? undefined : () => secondary,
  }));
}

/** The placeholder rows a loading table draws when the page does not know the count yet (`loadingRowCount`). */
const ROWS = Array.from({ length: 8 }, (_, i) => i);
const placeholderProps = () => ({ 'data-performance-placeholder': '', 'aria-hidden': 'true' });

/* ── Shared marks ──────────────────────────────────────────────────────────────────────────────────────────── */

/** shared/Plot.tsx PlotCard. */
function PlotCardFrame({
  title,
  caption,
  legend,
  children,
}: {
  title: string;
  caption?: ReactNode;
  legend?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card as="section" aria-label={title} data-performance-plot={title}>
      <div className={sharedStyles.stack}>
        <CardTitle title={title} description={caption} aside={legend} />
        {children}
      </div>
    </Card>
  );
}

/** shared/marks.tsx Legend. */
function LegendFrame({ items }: { items: { label: string; tone: string; line?: boolean }[] }) {
  return (
    <div className={sharedStyles.legend}>
      {items.map((item) => (
        <span key={item.label} className={sharedStyles.legendItem}>
          <span
            className={sharedStyles.swatch}
            data-tone={item.tone}
            data-shape={item.line ? 'line' : undefined}
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}

/* ── Home: /performance ────────────────────────────────────────────────────────────────────────────────────── */

const HOME_DESCRIPTION =
  'Load tests of Insightor: how many users it takes before answers get too slow or start to fail.';

const RUNNER_LABELS = ['Runner', 'Doing', 'Last report', 'Runs in', 'Version'];

/** home/RunnerLine.tsx with no read. */
function RunnerLineFrame({ slug }: { slug: string }) {
  return (
    <div className={homeStyles.runnerLine} data-performance-block="runner-line">
      <StatStrip
        variant="compact"
        pairs
        aria-label="Runner"
        items={RUNNER_LABELS.map((label) => ({
          key: label,
          label,
          value: label === 'Runner' ? tag() : <Bone w="4em" h="1lh" style={{ verticalAlign: 'middle' }} />,
        }))}
      />
      <span className={homeStyles.row} {...INERT}>
        <TextLink to={performancePath(slug, 'targets')}>Targets</TextLink>
        <TextLink to={performancePath(slug, 'runner')}>Runner</TextLink>
      </span>
    </div>
  );
}

const CAPACITY_TITLE = 'Latest capacity result';

/** home/CapacityBlock.tsx CapacityFrame. */
function CapacityFrame() {
  return (
    <Section
      title={CAPACITY_TITLE}
      description="What the last Breakpoint run that gave a result says about one target."
      aria-label={CAPACITY_TITLE}
      data-performance-block="capacity"
      bodyClassName={homeStyles.stack}
      wrap
      actions={
        <div className={homeStyles.aside}>
          {control('16em')}
          {tag('7em')}
          <span {...INERT} style={{ display: 'contents' }}>
            <LinkButton to="">Run on this target</LinkButton>
          </span>
        </div>
      }
    >
      <StatStrip
        aria-label="Capacity"
        pairs
        items={[
          { key: 'safe', label: 'Safe load', value: line(), sub: 'highest level that passed' },
          { key: 'breaks', label: 'Breaks at', value: line(), sub: line() },
          { key: 'recommended', label: 'Recommended maximum', value: line(), sub: '80% of the safe load' },
          { key: 'p95', label: 'p95 at the safe load', help: P95_HINT, value: line(), sub: line() },
          { key: 'measured', label: 'Measured', value: line(), sub: tag() },
        ]}
      />
      <PlotCardFrame
        title="Capacity over time"
        caption={<>{line()} · users · one point per Breakpoint run that gave a result, in date order</>}
        legend={
          <LegendFrame
            items={[
              { label: 'Safe load', tone: 'success' },
              { label: 'Breaks at', tone: 'danger', line: true },
            ]}
          />
        }
      >
        <Bone block w="100%" h={190} />
      </PlotCardFrame>
    </Section>
  );
}

/** home/RunsTable.tsx columns. */
const RUN_COLUMNS = boneColumns([
  { id: 'number', header: 'Run', width: 64, mono: true, primary: true, cardTitle: true, priority: 1 },
  { id: 'started', header: 'Started', width: 124, priority: 1 },
  { id: 'test', header: 'Test', width: 92, priority: 2 },
  { id: 'target', header: 'Target', minWidth: 112, priority: 2 },
  { id: 'questions', header: 'Questions', minWidth: 192, wrap: true, flex: true, priority: 3, shape: tag() },
  {
    id: 'result',
    header: 'Result',
    hint: 'How far the run is, and what the test found.',
    width: 230,
    wrap: true,
    priority: 1,
    shape: tag(),
  },
  {
    id: 'safe',
    header: 'Safe load',
    hint: 'The highest level that passed, in users.',
    width: 88,
    align: 'center',
    mono: true,
    priority: 2,
  },
  {
    id: 'breaks',
    header: 'Breaks at',
    hint: 'The first level that broke a limit, in users.',
    width: 96,
    align: 'center',
    mono: true,
    priority: 2,
  },
  {
    id: 'p95',
    header: 'p95',
    headerCase: 'as-written',
    hint: `${P95_HINT} For a Breakpoint run it is measured at the safe load.`,
    width: 88,
    align: 'center',
    mono: true,
    priority: 2,
  },
  {
    id: 'duration',
    header: 'Length',
    hint: 'How long the run took.',
    width: 96,
    align: 'center',
    priority: 3,
  },
  { id: 'by', header: 'By', priority: 3, shape: tag() },
]);

function RunsTableFrame() {
  return (
    <Section
      title="Runs"
      description="Every run of this project, newest first."
      aria-label="Runs"
      data-performance-block="runs"
    >
      <div {...INERT} style={{ display: 'contents' }}>
        <DataTable
          aria-label="Runs"
          columns={RUN_COLUMNS}
          rows={ROWS}
          rowKey={String}
          rowProps={placeholderProps}
          responsive="cards"
          minWidth={1160}
        >
          <DataTable.Toolbar
            search={
              <SearchField
                label="Search runs"
                placeholder="Search runs"
                width="var(--search-width)"
                shortcut="/"
              />
            }
            filters={
              <>
                <MultiSelect
                  label="Test"
                  triggerVariant="bar"
                  emptyMeansAll
                  items={[
                    { key: 'breakpoint', label: 'Breakpoint' },
                    { key: 'smoke', label: 'Smoke' },
                    { key: 'soak', label: 'Soak' },
                  ]}
                  value={new Set()}
                  onChange={noop}
                />
                <Select
                  label="Target"
                  triggerVariant="bar"
                  items={[{ key: 'all', label: 'All targets' }]}
                  value="all"
                  onChange={noop}
                />
              </>
            }
            trailing={
              <Text variant="sm" tone="muted">
                Updates automatically
              </Text>
            }
          />
          <DataTable.Footer
            pagination={{ total: 0, page: 1, pageSize: 25, noun: 'runs', onPageChange: noop }}
          />
        </DataTable>
      </div>
    </Section>
  );
}

function HomeSkeleton({ slug }: { slug: string }) {
  return (
    <div className={`${fullWidth} ${homeStyles.page}`} data-performance-block="content">
      <PageHeader
        title="Performance"
        description={HOME_DESCRIPTION}
        actions={
          <LinkButton
            variant="primary"
            icon={<Icon name="plus" size={12} />}
            to={performancePath(slug, 'new')}
            isDisabled
            disabledReason="The page is loading"
          >
            New run
          </LinkButton>
        }
      />
      <SkeletonFrame className={homeStyles.body} label="Loading performance tests">
        <RunnerLineFrame slug={slug} />
        <div className={homeStyles.sections}>
          <CapacityFrame />
          <RunsTableFrame />
        </div>
      </SkeletonFrame>
    </div>
  );
}

/* ── New run: /performance/new ─────────────────────────────────────────────────────────────────────────────── */

/** new/model.ts STEPS (labels only) and the first step's about line. */
const STEPS = [
  { id: 'target', label: 'Target and sign-in' },
  { id: 'test', label: 'Test' },
  { id: 'load', label: 'Load' },
  { id: 'questions', label: 'Questions' },
  { id: 'review', label: 'Review and start' },
];
const FIRST_ABOUT = 'Where the questions are sent, and the sign-in the run uses.';
const ADD_ABOUT = 'Another environment: its name and its address.';
const TOKENS_NOTE =
  'Tokens can run out during a long run. The run page then asks for a new one, and the run carries on. A new sign-in by the same person in a browser ends the saved token.';
const WAITING = 'The run settings are still being read';

/** new/TargetStep.tsx Bone: a line as tall as the line it stands for. */
function OptionLine({ w, isTag, className }: { w: string; isTag?: boolean; className?: string }) {
  return (
    <span className={`${newStyles.bone} ${className ?? ''}`} data-tag={isTag ? '' : undefined}>
      {isTag ? tag(w) : <Bone w={w} h="1em" style={{ verticalAlign: 'middle' }} />}
    </span>
  );
}

/** new/TargetStep.tsx Words: one bone per word, so a narrow column breaks the frame where it breaks the text. */
function Words({ words }: { words: (number | 'person')[] }) {
  return (
    <>
      {words.map((word, index) => (
        <span key={index}>
          {index ? ' ' : null}
          {word === 'person' ? (
            tag('9ch')
          ) : (
            <Bone w={`${word}ch`} h="1em" style={{ verticalAlign: 'middle' }} />
          )}
        </span>
      ))}
    </>
  );
}

/** new/TargetStep.tsx TargetStepFrame. */
function TargetStepFrame() {
  return (
    <div className={newStyles.stack}>
      <div className={newStyles.options}>
        {[0, 1].map((index) => (
          <div key={index} className={newStyles.option} data-frame="">
            <OptionLine className={newStyles.optionTitle} w="8em" isTag />
            <OptionLine className={newStyles.host} w="12em" />
            <OptionLine w="8em" isTag />
          </div>
        ))}
        <div className={newStyles.option} data-add="" data-frame="">
          <span className={newStyles.optionTitle}>
            <Icon name="plus" size={12} />
            Add a target
          </span>
          <span>{ADD_ABOUT}</span>
        </div>
      </div>
      <div className={`${newStyles.stack} ${newStyles.rule}`} data-performance-block="sign-in">
        <div className={`${newStyles.row} ${newStyles.between}`}>
          <span className={newStyles.row}>
            <span className={newStyles.label}>Questions go to</span>
            <span className={newStyles.host}>
              <Words words={[8, 8, 8, 8, 8, 7]} />
            </span>
          </span>
          <span {...INERT} style={{ display: 'contents' }}>
            <Button icon={<Icon name="edit" size={12} />}>Edit target</Button>
          </span>
        </div>
        <div className={`${newStyles.row} ${newStyles.between}`}>
          <span className={newStyles.row}>
            {tag('7em')}
            <span>
              <Words words={[7, 5, 4, 2, 5, 5, 3, 3, 5, 2, 'person']} />
            </span>
          </span>
          {control('9em')}
        </div>
        <p className={newStyles.note}>{TOKENS_NOTE}</p>
      </div>
    </div>
  );
}

/** new/ReviewStep.tsx SoFarFrame. */
function SoFarFrame() {
  const later = (at: number) => <span className={newStyles.muted}>Step {at}</span>;
  return (
    <Card
      as="aside"
      aria-label="Your run so far"
      header={<CardTitle title="Your run so far" />}
      data-performance-block="so-far"
    >
      <div className={newStyles.stack}>
        <dl className={newStyles.facts}>
          <dt>Target</dt>
          <dd>
            <Bone w="8em" h="1em" style={{ verticalAlign: 'middle' }} />
          </dd>
          <dt>Sign-in</dt>
          <dd>{tag('7em')}</dd>
          <dt>Test</dt>
          <dd>{later(2)}</dd>
          <dt>Load</dt>
          <dd>{later(3)}</dd>
          <dt>Length</dt>
          <dd>{later(3)}</dd>
          <dt>Answers</dt>
          <dd>{later(3)}</dd>
          <dt>Questions</dt>
          <dd>{later(4)}</dd>
          <dt>Mix</dt>
          <dd>{later(4)}</dd>
        </dl>
      </div>
    </Card>
  );
}

/** NewRunPage StepBar on step 1 while the settings are read. */
function StepBarFrame() {
  return (
    <div className={newStyles.barHost} data-performance-block="step-bar" {...INERT}>
      <LaunchBar>
        <div className={barStyles.start}>
          <BarButton
            part="bar-skip"
            isDisabled
            disabledReason={WAITING}
            aria-label="Skip to review and start"
            onPress={noop}
          >
            Skip<span className={barStyles.long}> to review</span>
          </BarButton>
          <BarButton part="bar-cancel" onPress={noop}>
            Cancel
          </BarButton>
        </div>
        <div className={barStyles.status} data-part="bar-status">
          <Text variant="base" tone="muted">
            Step 1 of 5
          </Text>
        </div>
        <div className={barStyles.end}>
          <BarButton part="bar-back" isDisabled disabledReason={WAITING} onPress={noop}>
            Back
          </BarButton>
          <BarButton
            part="bar-continue"
            data-action="continue"
            className={barStyles.primary}
            isDisabled
            disabledReason={WAITING}
            aria-label={`Continue to ${STEPS[1]!.label}`}
            onPress={noop}
          >
            Continue
          </BarButton>
        </div>
      </LaunchBar>
    </div>
  );
}

function NewRunSkeleton() {
  const first = STEPS[0]!;
  return (
    <div className={fullWidth}>
      <div className={newStyles.page} data-performance-block="content" data-performance-page="new-run">
        <PageHeader
          title="New run"
          description="Set up a load test, look at the plan, then start it. Nothing runs until you confirm."
        />
        <SkeletonFrame className={newStyles.body} label="Loading the run settings">
          <div {...INERT} style={{ display: 'contents' }}>
            <Stepper aria-label="New run steps" steps={STEPS} current={first.id} onSelect={noop} />
          </div>
          <div className={newStyles.wizard}>
            <Card
              as="section"
              aria-label={first.label}
              data-performance-block="step"
              header={<CardTitle title={first.label} description={FIRST_ABOUT} />}
            >
              <TargetStepFrame />
            </Card>
            <SoFarFrame />
          </div>
          <StepBarFrame />
        </SkeletonFrame>
      </div>
    </div>
  );
}

/* ── Run: /performance/runs/:runId ─────────────────────────────────────────────────────────────────────────── */

const RUN_TABS = [
  { id: 'progress', label: 'Progress' },
  { id: 'questions', label: 'Questions' },
  { id: 'log', label: 'Log' },
  { id: 'charts', label: 'Charts' },
  { id: 'setup', label: 'Setup' },
];

const RUN_CELLS = ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => ({
  key,
  label: tag('5em'),
  value: tag('3em'),
  sub: tag('7em'),
}));

/** run/ProgressTab.tsx levelFrameColumns. */
const LEVEL_COLUMNS = (() => {
  const time = 'Answer time, seconds';
  const kinds = 'p95 by kind, seconds';
  const cell = <Bone w="2.5em" h="1em" style={{ verticalAlign: 'middle' }} />;
  const specs: BoneColumn[] = [
    { id: 'level', header: 'Level', hint: 'Users at this level.', width: 60, primary: true },
    { id: 'result', header: 'Result', width: 170, secondary: cell },
    { id: 'answers', header: 'Answers', width: 76, align: 'center' },
    {
      id: 'per-minute',
      header: 'Per minute',
      hint: 'Answers per minute. When it stops rising while users rise, the system is full.',
      width: 96,
      align: 'center',
    },
    { id: 'errors', header: 'Errors', width: 68, align: 'center' },
    { id: 'p50', header: 'p50', headerCase: 'as-written', group: time, width: 64, align: 'center' },
    {
      id: 'p95',
      header: 'p95',
      headerCase: 'as-written',
      hint: `${P95_HINT} The Result says whether it kept the time limit.`,
      group: time,
      width: 72,
      align: 'center',
    },
    {
      id: 'p99',
      header: 'p99',
      headerCase: 'as-written',
      hint: 'Shown for a level with at least 200 answers.',
      group: time,
      width: 64,
      align: 'center',
    },
    {
      id: 'first-byte',
      header: 'First byte',
      hint: 'Time until the first part of the answer arrives; 95% were faster.',
      group: time,
      width: 96,
      align: 'center',
    },
    {
      id: 'quality',
      header: 'Quality',
      hint: 'Average quality of the answers, out of 100.',
      width: 76,
      align: 'center',
    },
    {
      id: 'no-data',
      header: 'No data',
      hint: 'Answers that said no data was available.',
      width: 76,
      align: 'center',
    },
    ...KINDS.map((kind): BoneColumn => ({
      id: kind,
      header: KIND_NAME[kind],
      group: kinds,
      width: 72,
      align: 'center',
    })),
  ];
  return boneColumns(specs.map((spec) => ({ ...spec, shape: cell })));
})();

/** A Breakpoint plan's usual six levels (RunPage FRAME_LEVELS). */
const LEVEL_ROWS = [1, 2, 3, 4, 5, 6];

function RunSkeleton() {
  return (
    <div
      className={`${fullWidth} ${runStyles.page}`}
      data-performance-block="content"
      data-performance-frame=""
    >
      <PageHeader
        title="Run"
        meta={[tag('9em'), tag('5em'), tag('14em'), tag('16em'), tag('9em')]}
        actions={control('8em')}
      />
      <SkeletonFrame className={runStyles.body} label="Loading the run">
        <InlineNotice tone="neutral">
          <Bone w="min(40em, 100%)" h="1em" style={{ verticalAlign: 'middle' }} />
        </InlineNotice>
        <div data-performance-block="numbers">
          <StatStrip variant="compact-header" aria-label="The run in numbers" items={RUN_CELLS} />
        </div>
        <div {...INERT}>
          <Tabs fitNarrow label="Run sections" selected="progress" onSelect={noop} items={RUN_TABS}>
            <TabPanel id="progress">
              <div className={runStyles.stack}>
                <PlotCardFrame title="Users over time" legend={tag('min(20em, 100%)')}>
                  <Bone block w="100%" h={230} />
                </PlotCardFrame>
                <Card
                  flush
                  as="section"
                  aria-label="Levels"
                  header={
                    <CardTitle
                      title="Levels"
                      description={<Bone w="min(30em, 100%)" h="1em" style={{ verticalAlign: 'middle' }} />}
                    />
                  }
                >
                  <DataTable
                    aria-label="Levels"
                    variant="embedded"
                    stripe="report"
                    columns={LEVEL_COLUMNS}
                    rows={LEVEL_ROWS}
                    rowKey={String}
                    responsive="scroll"
                    fit="declared"
                    stickyHeader={false}
                    minWidth={1122}
                  />
                </Card>
              </div>
            </TabPanel>
          </Tabs>
        </div>
      </SkeletonFrame>
    </div>
  );
}

/* ── Runner: /performance/runner ───────────────────────────────────────────────────────────────────────────── */

const RUNNER_DESCRIPTION =
  'The program that sends the load. It asks this project for a run, runs it and reports back.';
const STATE_LABELS = ['Runner', 'Doing', 'Last report', 'Problems in the last hour'];
const FACT_LABELS = [
  'Name',
  'Runs in',
  'Host',
  'Runner version',
  'Test suite version',
  'Connected since',
  'Counts as connected',
  'A run is ended',
  'A queued run waits',
  'A late result is taken',
];

/** runner/StatusCard.tsx StatusFrame. */
function StatusFrame() {
  return (
    <Card
      as="section"
      aria-label="Status"
      header={<CardTitle title="Status" />}
      data-performance-block="runner-status"
    >
      <div className={runnerStyles.stack}>
        <StatStrip
          variant="compact"
          pairs
          aria-label="Runner status"
          items={STATE_LABELS.map((label) => ({
            key: label,
            label,
            value: label === 'Runner' ? tag() : <Bone w="4em" h="1lh" style={{ verticalAlign: 'middle' }} />,
          }))}
        />
        <div className={runnerStyles.rule}>
          <KeyValueGrid
            columns={4}
            aria-label="About the runner"
            items={FACT_LABELS.map((label) => ({
              key: label,
              label,
              value: <Bone w="4em" h="1em" style={{ verticalAlign: 'middle' }} />,
            }))}
          />
        </div>
      </div>
    </Card>
  );
}

/** runner/KeyCard.tsx KeyFrame. */
function KeyFrame() {
  return (
    <div {...INERT} style={{ display: 'contents' }}>
      <SettingsCard
        title="Runner key"
        description="The API key the runner signs in with. Only this key receives the sign-in tokens of the targets. Only a manager can change it."
        data-performance-block="runner-key"
        save={{ dirty: false, onSave: noop, isDisabled: true, disabledReason: 'The page is loading' }}
      >
        <div className={runnerStyles.stack}>
          <div className={runnerStyles.row}>
            <Select
              label="API key"
              width={320}
              items={[]}
              value={null}
              onChange={noop}
              isDisabled
              placeholder=""
            />
            {tag()}
          </div>
          {tag()}
        </div>
      </SettingsCard>
    </div>
  );
}

/** RunnerPage ConnectCard with no read. */
function ConnectFrame() {
  return (
    <Card
      as="section"
      aria-label="Connect a runner"
      data-performance-block="runner-connect"
      header={
        <CardTitle
          title="Connect a runner"
          description="What an operator types into the runner's settings."
        />
      }
    >
      <KeyValueGrid
        columns={2}
        aria-label="Settings for the runner"
        items={[
          { key: 'project', label: 'Project id', value: control('36ch') },
          {
            key: 'path',
            label: 'Address path',
            value: (
              <span className={runnerStyles.column}>
                <span className={runnerStyles.pathBone}>
                  <Bone block w="100%" h="100%" />
                </span>
                <Bone block w="var(--control-height)" h="var(--control-height)" />
              </span>
            ),
          },
        ]}
      />
    </Card>
  );
}

/** runner/EventsTable.tsx columns. */
const EVENT_COLUMNS = boneColumns([
  { id: 'at', header: 'When', width: 132, priority: 1, cardTitle: true },
  { id: 'level', header: 'Level', width: 96, priority: 1, shape: tag() },
  {
    id: 'message',
    header: 'What happened',
    minWidth: 280,
    flex: true,
    wrap: true,
    primary: true,
    priority: 1,
  },
  { id: 'source', header: 'Reported by', width: 110, priority: 2 },
  { id: 'run', header: 'Run', width: 96, priority: 2 },
]);

function EventsFrame() {
  return (
    <section
      className={runnerStyles.stack}
      aria-label="Problems and notes"
      data-performance-block="runner-events"
    >
      <SectionHeader
        title="Problems and notes"
        description="What the runner and this project noted about runs, newest first."
      />
      <div {...INERT} style={{ display: 'contents' }}>
        <DataTable
          aria-label="Problems and notes"
          columns={EVENT_COLUMNS}
          rows={ROWS}
          rowKey={String}
          rowProps={placeholderProps}
          responsive="cards"
          minWidth={760}
        >
          <DataTable.Toolbar
            search={
              <SearchField
                label="Search problems and notes"
                placeholder="Search problems and notes"
                width="var(--search-width)"
                shortcut="/"
              />
            }
            filters={
              <MultiSelect
                label="Level"
                triggerVariant="bar"
                emptyMeansAll
                items={[
                  { key: 'info', label: 'Note' },
                  { key: 'warning', label: 'Warning' },
                  { key: 'error', label: 'Error' },
                ]}
                value={new Set()}
                onChange={noop}
              />
            }
            trailing={
              <Text variant="sm" tone="muted">
                Updates automatically
              </Text>
            }
          />
          <DataTable.Footer
            pagination={{ total: 0, page: 1, pageSize: 10, noun: 'entries', onPageChange: noop }}
          />
        </DataTable>
      </div>
    </section>
  );
}

function RunnerSkeleton() {
  return (
    <div className={`${fullWidth} ${runnerStyles.page}`} data-performance-block="content">
      <PageHeader title="Runner" description={RUNNER_DESCRIPTION} />
      <SkeletonFrame className={runnerStyles.body} label="Loading the runner">
        <StatusFrame />
        <KeyFrame />
        <ConnectFrame />
        <EventsFrame />
      </SkeletonFrame>
    </div>
  );
}

/* ── Targets: /performance/targets ─────────────────────────────────────────────────────────────────────────── */

const TARGETS_DESCRIPTION =
  'The systems a run can test. A project manager adds, changes, archives and restores them.';

/** targets/TargetsTable.tsx columns. */
const TARGET_COLUMNS = boneColumns([
  { id: 'name', header: 'Target', width: 180, maxWidth: 180, wrap: true, primary: true, cardTitle: true },
  { id: 'address', header: 'Address', minWidth: 200, flex: true, wrap: true },
  {
    id: 'limits',
    header: 'Limits',
    hint: 'The most a run may ask of this target. The platform has its own limits on top.',
    width: 130,
    maxWidth: 130,
    wrap: true,
  },
  {
    id: 'sign-in',
    header: 'Sign-in',
    width: 230,
    maxWidth: 230,
    wrap: true,
    // The sign-in tag, then the saved-token line: it runs to two lines, the second with the person's disc.
    shape: (
      <span className={targetsStyles.lines}>
        {tag()}
        <Bone block w="100%" h="calc(1lh + var(--badge-height))" />
      </span>
    ),
  },
  { id: 'last-run', header: 'Last run', width: 120, maxWidth: 120, wrap: true, shape: tag() },
  { id: 'changed', header: 'Added and changed', width: 180, maxWidth: 180, wrap: true },
]);

const TARGET_ACTIONS: RowAction<number>[] = ['edit', 'archive'].map((id) => ({
  id,
  label: id === 'edit' ? 'Edit' : 'Archive',
  icon: id,
  primary: true,
  danger: id === 'archive',
  disabled: true,
  hint: 'The targets are loading',
  onPress: noop,
}));

function TargetsSkeleton() {
  return (
    <div className={`${fullWidth} ${targetsStyles.page}`} data-performance-block="content">
      <PageHeader
        title="Targets"
        description={TARGETS_DESCRIPTION}
        actions={
          <div {...INERT}>
            <Button
              variant="primary"
              icon={<Icon name="plus" size={12} />}
              onPress={noop}
              isDisabled
              disabledReason="The targets are loading"
            >
              Add target
            </Button>
          </div>
        }
      />
      <SkeletonFrame className={targetsStyles.body} label="Loading the targets">
        <div {...INERT} style={{ display: 'contents' }}>
          <DataTable
            aria-label="Targets"
            columns={TARGET_COLUMNS}
            rows={ROWS}
            rowKey={String}
            rowActions={() => TARGET_ACTIONS}
            rowProps={placeholderProps}
            responsive="cards"
            minWidth={1160}
          />
        </div>
        <p className={targetsStyles.note}>
          Whatever a target allows, the platform lets a run reach at most {line()} users and last at most{' '}
          {line()}.
        </p>
      </SkeletonFrame>
    </div>
  );
}

/* ── The area's router ─────────────────────────────────────────────────────────────────────────────────────── */

/** The page skeleton for the current /projects/:slug/performance URL (null for any other URL). */
export function PerformanceRouteSkeleton() {
  const { pathname } = useLocation();
  const match = /^\/projects\/([^/]+)\/performance(?:\/(.*?))?\/*$/.exec(pathname);
  if (!match) return null;
  const slug = safeDecode(match[1]!);
  const rest = match[2] ?? '';
  if (rest === '') return <HomeSkeleton slug={slug} />;
  if (rest === 'new') return <NewRunSkeleton />;
  if (rest === 'runner') return <RunnerSkeleton />;
  if (rest === 'targets') return <TargetsSkeleton />;
  if (/^runs\/[^/]+$/.test(rest)) return <RunSkeleton />;
  return null;
}

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

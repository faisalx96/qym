import { useLocation } from 'react-router-dom';
import newRun from '@/features/performance/components/new/newRun.module.css';
import targets from '@/features/performance/components/targets/targets.module.css';
import { constrained, fullWidth } from '@/features/shell/layout';
import { parseRoute } from '@/features/shell/chrome/nav';
import { INERT, TableSkeleton } from '@/features/shell/skeletons/parts';
import {
  Bone,
  Button,
  Card,
  CardTitle,
  Disclosure,
  Icon,
  PageHeader,
  Row,
  SectionHeader,
  SkeletonFrame,
  Stack,
  StateTag,
  StatStrip,
  TextField,
} from '@/ui';
import { useEnvironmentColumns, useQuestionColumns, useRunColumns } from './components/columns';
import c from './components/chart.module.css';
import shared from './components/shared/shared.module.css';
import { TokenHelp, WorkerHelp } from './components/SetupHelp';
import environments from './components/environments/environments.module.css';
import { WizardFrame } from './components/new/WizardFrame';
import local from './components/new/new.module.css';
import { sections, titles } from './components/settings/form';
import settings from './components/settings/settings.module.css';
import s from './viz.module.css';

const noop = () => undefined;

export function VizNewRunSkeleton() {
  return (
    <SkeletonFrame label="Loading New run" className={`${fullWidth} ${newRun.page}`}>
      <PageHeader
        wrap
        title="New run"
        description="Pick an environment, questions and a judge. Then review."
      />
      <div {...INERT} aria-hidden="true" className={`${newRun.body} ${local.wrap}`}>
        <WizardFrame
          step={0}
          go={noop}
          onCancel={noop}
          onStart={noop}
          facts={
            <dl className={newRun.facts}>
              <dt>Environment</dt>
              <dd>
                <Bone w="8ch" />
              </dd>
              <dt>Questions</dt>
              <dd>Step 2</dd>
              <dt>Judge</dt>
              <dd>Step 3</dd>
              <dt>Estimated time</dt>
              <dd>Step 3</dd>
            </dl>
          }
        >
          <div className={newRun.options}>
            {[1, 2].map((key) => (
              <div key={key} className={`${newRun.option} ${local.loadingOption}`}>
                <span className={`${newRun.optionTitle} ${newRun.bone}`}>
                  <Bone w="55%" />
                </span>
                <span className={newRun.host}>
                  <Bone w="80%" />
                </span>
                <span className={newRun.bone} data-tag="">
                  <Bone w="45%" />
                </span>
              </div>
            ))}
            <div className={newRun.option} data-add="">
              <span className={newRun.optionTitle}>
                <Icon name="plus" size={14} />
                Add environment
              </span>
              <span>Set the name and address, then paste the sign-in tokens.</span>
            </div>
          </div>
        </WizardFrame>
      </div>
    </SkeletonFrame>
  );
}

export function VizEnvironmentsSkeleton() {
  const layout = useEnvironmentColumns();
  return (
    <SkeletonFrame label="Loading Environments" className={`${fullWidth} ${targets.page}`}>
      <PageHeader
        wrap
        title="Environments"
        description="These are the same environments as in Performance. One sign-in works for both."
        actions={
          <div {...INERT}>
            <Button variant="primary" icon={<Icon name="plus" size={12} />}>
              Add environment
            </Button>
          </div>
        }
      />
      <Stack>
        <div className={environments.layout}>
          <TableSkeleton
            label="Environments"
            rows={3}
            density="comfortable"
            columns={Object.values(layout)}
            footer={<Bone w="12ch" />}
          />
          <TokenHelp cookieName={<Bone w="12ch" />} />
        </div>
      </Stack>
    </SkeletonFrame>
  );
}

export function VizSettingsSkeleton() {
  return (
    <SkeletonFrame label="Loading Settings" className={`${constrained} ${settings.page}`}>
      <PageHeader
        wrap
        title="Settings"
        description="Save for the next run. Active runs keep their settings."
      />
      <Stack gap="lg">
        <StatStrip
          pairs
          variant="compact"
          aria-label="Worker"
          items={['Worker', 'Settings in use', 'Saved by', 'This page'].map((label) => ({
            label,
            value: <Bone w="65%" />,
            sub: label === 'Saved by' ? <Bone w="80%" /> : undefined,
          }))}
        />
        <div {...INERT} aria-hidden="true" className={settings.layout}>
          <Stack>
            <Stack gap="sm">
              {sections.map((section) => (
                <Card flush as="section" key={section} aria-label={titles[section]}>
                  <Disclosure
                    layout="columns"
                    className={settings.disclosure}
                    title={titles[section]}
                    summary={
                      section === 'scoring' || section === 'drawing' || section === 'asking' ? (
                        <>
                          <Bone w="27ch" /> <Bone w="24ch" />
                        </>
                      ) : (
                        <Bone w="70%" />
                      )
                    }
                  />
                </Card>
              ))}
            </Stack>
            <Card className={settings.save}>
              <Stack gap="sm">
                <span className={settings.help}>No changes yet.</span>
                <Row wrap justify="flex-end">
                  <TextField
                    className={settings.grow}
                    label="Note"
                    help="Optional. Shown in the version list."
                    placeholder="What changed and why"
                  />
                  <Row gap="sm">
                    <Button isDisabled>Discard</Button>
                    <Button variant="primary">
                      Save as <Bone w="3ch" />
                    </Button>
                  </Row>
                </Row>
              </Stack>
            </Card>
          </Stack>
          <Stack>
            <Card
              as="aside"
              header={
                <CardTitle
                  title="Versions"
                  description="Restore loads an old version here. Save it to use it again."
                />
              }
            >
              <Stack gap="sm">
                {[1, 2].map((key) => (
                  <div className={settings.version} key={key}>
                    <Bone w="3ch" />
                    <Stack gap="xs">
                      <span>
                        <Bone w="65%" />
                      </span>
                      <span className={settings.help}>
                        <Bone w="90%" />
                      </span>
                      {key === 1 && (
                        <span>
                          <StateTag tone="success">In use</StateTag>
                        </span>
                      )}
                    </Stack>
                    {key === 1 ? <span className={settings.help}>Latest</span> : <Button>Restore</Button>}
                  </div>
                ))}
              </Stack>
            </Card>
            <WorkerHelp />
          </Stack>
        </div>
      </Stack>
    </SkeletonFrame>
  );
}

function RunsSkeleton() {
  const layout = useRunColumns();
  return (
    <section className={s.section}>
      <SectionHeader title="Runs" wrap description="Newest first. Select two runs to compare them." />
      <TableSkeleton
        label="Runs"
        rows={4}
        density="comfortable"
        columns={Object.values({ ...layout, select: { ...layout.select, header: '' } }).filter(
          (column) => column !== null,
        )}
        toolbar={<Bone control w={184} />}
        filters={<Bone control w={128} />}
        footer={<Bone control w={160} />}
      />
    </section>
  );
}

function QuestionsSkeleton({ compare }: { compare: boolean }) {
  const layout = useQuestionColumns(compare);
  return (
    <>
      {compare && <Bone block h={28} w="45%" />}
      <div className={s.summary}>
        <div className={s.outcomes}>
          <Card fill>
            <div className={s.headline}>
              <CardTitle title={compare ? 'Did the charts get better?' : 'Which charts did better?'} />
              <div className={s.answer}>
                <Bone w="85%" />
              </div>
              <Bone block w="100%" h={10} />
              <Bone w="50%" />
            </div>
          </Card>
          <StatStrip
            pairs
            items={Array.from({ length: 4 }, () => ({
              label: <Bone w="6ch" />,
              value: <Bone w="5ch" />,
            }))}
          />
        </div>
        <Card>
          <CardTitle
            title="What goes wrong most"
            description="Questions with each fault. Select a row to filter."
          />
          <div className={s.faults}>
            {Array.from({ length: 7 }, (_, i) => (
              <div key={i} className={s.fault} data-pair="true">
                <Bone w="85%" />
                <Bone w="90%" />
                <Bone w="90%" />
              </div>
            ))}
          </div>
        </Card>
      </div>
      <section className={s.section}>
        <SectionHeader
          title="Questions"
          wrap
          description="Worst first. Open a question to see the charts, marks and checks."
        />
        <TableSkeleton
          label="Questions"
          rows={5}
          density="comfortable"
          columns={[
            layout.question,
            { ...layout.side, header: compare ? 'Before' : 'Old' },
            { ...layout.side, header: compare ? 'After' : 'New' },
            ...(layout.change ? [layout.change] : []),
            layout.result,
            ...(layout.reason ? [{ ...layout.reason, header: 'Judge says' }] : []),
            ...(layout.people ? [layout.people] : []),
            ...(layout.links ? [layout.links] : []),
          ]}
          toolbar={<Bone control w="min(100%, var(--search-width))" />}
          filters={compare ? undefined : <Bone control w={140} />}
          footer={<Bone control w={160} />}
        />
      </section>
    </>
  );
}

export function VizRowsSkeleton({ home = false, compare = false }: { home?: boolean; compare?: boolean }) {
  return (
    <SkeletonFrame label="Loading results" className={s.stack}>
      {home ? <RunsSkeleton /> : <QuestionsSkeleton compare={compare} />}
    </SkeletonFrame>
  );
}

function ChartPanelsSkeleton({ compare }: { compare: boolean }) {
  return (
    <>
      <Bone block w="100%" h={36} />
      <div className={s.between}>
        <SectionHeader title={compare ? 'Before and after' : 'Both charts'} level="lg" />
        <Bone control w={140} />
      </div>
      <div className={c.panels}>
        {[1, 2].map((n) => (
          <div key={n} className={c.panel}>
            <Card flush className={c.chart}>
              <div className={c.chartHeader}>
                <Bone w="65%" />
                <Bone w="8ch" />
              </div>
              <div className={c.pictureBlock}>
                <Bone block w="100%" h={280} />
              </div>
              <div className={c.report}>
                <div className={c.intro}>
                  <CardTitle title="What the judge said" />
                  <Bone w="45%" />
                  <Bone block w="100%" h={120} />
                </div>
                <div className={c.judgements}>
                  {['type', 'clear', 'title', 'answers'].map((key) => (
                    <div key={key} data-check={key}>
                      <Bone w="45%" />
                      <Bone w="90%" />
                    </div>
                  ))}
                </div>
                <div className={c.readings}>
                  <Bone block w="100%" h={108} />
                </div>
                <div className={c.faults}>
                  <Bone w="75%" />
                </div>
                <div className={c.checks}>
                  <strong>Checked by code</strong>
                  <Bone w="65%" />
                </div>
              </div>
            </Card>
          </div>
        ))}
      </div>
    </>
  );
}

export function VizRouteSkeleton() {
  const { pathname } = useLocation();
  const { page, label } = parseRoute(pathname);
  if (page === 'viz-new') return <VizNewRunSkeleton />;
  if (page === 'viz-environments') return <VizEnvironmentsSkeleton />;
  if (page === 'viz-settings') return <VizSettingsSkeleton />;
  const detail = page.endsWith('question');
  const compare = page.startsWith('viz-compare');
  const home = page === 'viz-agent';
  return (
    <SkeletonFrame label={`Loading ${label}`} className={`${fullWidth} ${s.page}`}>
      <PageHeader
        wrap
        title={detail ? <Bone w="45vw" /> : label}
        description={
          home
            ? 'Each run checks the charts drawn for your questions. A judge can also read the pictures.'
            : page === 'viz-compare'
              ? 'Choose a run and chart tool for each side.'
              : undefined
        }
        meta={detail || page === 'viz-run' ? [<Bone w="32vw" />] : undefined}
        actions={<Bone control w={home || page === 'viz-compare' ? 84 : 200} />}
      />
      <div className={s.stack}>
        {detail ? (
          <ChartPanelsSkeleton compare={compare} />
        ) : home ? (
          <>
            <div className={shared.stack}>
              <StatStrip
                pairs
                variant="compact"
                items={['Worker', 'Settings in use', 'Doing', 'Last contact', 'Version'].map((label) => ({
                  label,
                  value: <Bone w="65%" />,
                }))}
              />
              <div className={shared.links}>
                <Bone control w="min(100%, 350px)" />
              </div>
            </div>
            <RunsSkeleton />
          </>
        ) : (
          <>
            {compare ? (
              <div className={s.pickers}>
                <Stack gap="xs">
                  Before
                  <Bone control w="100%" />
                </Stack>
                <Bone control w={72} />
                <Stack gap="xs">
                  After
                  <Bone control w="100%" />
                </Stack>
              </div>
            ) : (
              <StatStrip
                pairs
                stacked
                variant="compact-header"
                items={[
                  'Environment',
                  'Questions',
                  'Charts found',
                  'Chart colours',
                  'Judge model',
                  'Started by',
                  'Settings version',
                ].map((label) => ({
                  label,
                  value: <Bone w="65%" />,
                  sub: <Bone w="75%" />,
                }))}
              />
            )}
            <QuestionsSkeleton compare={compare} />
          </>
        )}
      </div>
    </SkeletonFrame>
  );
}

import { useLocation } from 'react-router-dom';
import newRun from '@/features/performance/components/new/newRun.module.css';
import targets from '@/features/performance/components/targets/targets.module.css';
import { constrained, fullWidth } from '@/features/shell/layout';
import { parseRoute } from '@/features/shell/chrome/nav';
import { INERT, SkeletonHeader, TableSkeleton } from '@/features/shell/skeletons/parts';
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
  StatStrip,
  TextField,
} from '@/ui';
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
      <SkeletonHeader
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
  return (
    <SkeletonFrame label="Loading Environments" className={`${fullWidth} ${targets.page}`}>
      <PageHeader
        title="Environments"
        description={
          <span className={environments.intro}>
            These are the same environments as in Performance. One sign-in works for both.
          </span>
        }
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
          <Card flush footer={<Bone w="12ch" />}>
            <TableSkeleton
              label="Environments"
              rows={3}
              columns={[
                { header: 'Name', width: 140, flex: false, priority: 1, cardTitle: true },
                { header: 'Address', minWidth: 150, flex: true, priority: 2 },
                { header: 'Sign-in', width: 190, priority: 2 },
                { header: 'Actions', width: 170, priority: 2 },
              ]}
            />
          </Card>
          <TokenHelp cookieName={<Bone w="12ch" />} />
        </div>
      </Stack>
    </SkeletonFrame>
  );
}

export function VizSettingsSkeleton() {
  return (
    <SkeletonFrame label="Loading Settings" className={`${constrained} ${settings.page}`}>
      <SkeletonHeader
        title="Settings"
        description="Save for the next run. Active runs keep their settings."
      />
      <Stack gap="lg">
        <StatStrip
          pairs
          variant="compact"
          aria-label="Worker"
          items={['Worker', 'Running settings', 'Saved by', 'This page'].map((label) => ({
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
            <Card>
              <Stack>
                <span className={settings.help}>No changes yet.</span>
                <Row wrap align="end">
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

export function VizRowsSkeleton() {
  return (
    <SkeletonFrame label="Loading results" className={s.stack}>
      {Array.from({ length: 6 }, (_, i) => (
        <Bone block h={58} key={i} />
      ))}
    </SkeletonFrame>
  );
}

export function VizRouteSkeleton() {
  const { pathname } = useLocation();
  const { page, label } = parseRoute(pathname);
  if (page === 'viz-new') return <VizNewRunSkeleton />;
  if (page === 'viz-environments') return <VizEnvironmentsSkeleton />;
  if (page === 'viz-settings') return <VizSettingsSkeleton />;
  const detail = page.endsWith('question');
  const report = page === 'viz-run' || page === 'viz-compare';
  const strip = (
    <StatStrip
      pairs
      variant="compact"
      items={Array.from({ length: 4 }, () => ({
        label: <Bone w="60%" />,
        value: <Bone w="75%" />,
      }))}
    />
  );
  return (
    <SkeletonFrame label={`Loading ${label}`} className={fullWidth}>
      <PageHeader
        title={detail ? <Bone w="45vw" /> : label}
        meta={[<Bone w="32vw" />]}
        actions={<Bone control w={154} />}
      />
      <div className={s.stack}>
        {detail ? (
          <>
            <Bone block h={36} />
            <SectionHeader title="Charts" level="lg" aside={<Bone control w={140} />} />
            <div className={s.columns}>
              {[1, 2].map((n) => (
                <Card key={n}>
                  <Bone w="50%" />
                  <Bone block h={320} />
                  <VizRowsSkeleton />
                </Card>
              ))}
            </div>
          </>
        ) : (
          <>
            {strip}
            {page === 'viz-run' && strip}
            {report && (
              <div className={s.columns}>
                <Bone block card h={238} />
                <Bone block card h={238} />
              </div>
            )}
            <SectionHeader title={report ? 'Questions' : 'Runs'} description={<Bone w={220} />} />
            <Card>
              <div className={s.stack}>
                <Bone control w="45%" />
                <VizRowsSkeleton />
              </div>
            </Card>
          </>
        )}
      </div>
    </SkeletonFrame>
  );
}

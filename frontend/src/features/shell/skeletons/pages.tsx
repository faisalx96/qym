/**
 * Route skeletons for every page that has no skeleton module of its own (skeleton redesign). Each one draws the
 * loaded page's frame: its layout container, its real PageHeader text, its real tab strip with the URL's tab
 * selected, and its real table headers with bone rows. Titles, descriptions, tab labels and column headers are
 * copied from the pages; when a page changes its frame, change its entry here too.
 *
 * This module is in the main chunk (the skeletons render before a page's chunk loads), so it imports only '@/ui',
 * the layout classes and small CSS modules.
 */
import { Fragment, useContext, type ComponentType } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Bone,
  Button,
  Card,
  Checkbox,
  Icon,
  IconButton,
  Identicon,
  KeyValueGrid,
  PageHeader,
  SearchField,
  SegmentedControl,
  Section,
  Select,
  SkeletonFrame,
  Stack,
  StatStrip,
  TabPanel,
  Tabs,
  Text,
  TextField,
} from '@/ui';
import adminStyles from '@/features/admin/AdminPage.module.css';
import maintenanceStyles from '@/features/admin/maintenance/maintenance.module.css';
import docsStyles from '@/features/docs/DocsPage.module.css';
import usersStyles from '@/features/admin/users/users.module.css';
import { STATE_OPTIONS } from '@/features/datasets/lib/itemState';
import itemStyles from '@/features/datasets/item/ItemPage.module.css';
import fieldStyles from '@/features/datasets/components/FieldEditor.module.css';
import docsArticleStyles from '@/features/docs/DocsArticle.module.css';
import { FIRST_PAGE, findPage, type DocsPageRef } from '@/features/docs/content';
import { DocsNav } from '@/features/docs/DocsNav';
import projectsStyles from '@/features/shell/projects/ProjectsPage.module.css';
import queueStyles from '@/features/experiments/queue/QueuePage.module.css';
import catalogStyles from '@/features/datasets/catalog/CatalogPage.module.css';
import experimentsStyles from '@/features/experiments/list/ExperimentsPage.module.css';
import experimentStyles from '@/features/experiments/detail/detail.module.css';
import launchStyles from '@/features/experiments/launch/LaunchPage.module.css';
import trashStyles from '@/features/trash/TrashPage.module.css';
import reviewsStyles from '@/features/reviews/ReviewsPage.module.css';
import reviewRowStyles from '@/features/reviews/ReviewRow.module.css';
import { parseDatasetRoute } from '@/features/datasets/lib/route';
import analyzerStyles from '@/features/analyzer/analyzer.module.css';
import { ProjectLanding } from '@/features/analyzer/ProjectLanding';
import { RunAnalyzeSkeleton } from '@/features/analyzer/RunAnalyzeSkeleton';
import { FeedbackListSkeleton } from '@/features/feedback/ListFrame';
import { ChatLoadingFrame, RequestLoadingFrame } from '@/features/feedback/LoadingFrames';
import { NewFeedbackSkeleton } from '@/features/feedback/NewFeedbackSkeleton';
import { LoginSkeleton } from '@/features/shell/login/LoginSkeleton';
import { BookmarksRouteSkeleton } from '@/features/bookmarks/BookmarksSkeleton';
import { FactoryRouteSkeleton } from '@/features/factory/FactorySkeleton';
import { LiveRouteSkeleton } from '@/features/live/LiveSkeleton';
import { PerformanceRouteSkeleton } from '@/features/performance/PerformanceSkeleton';
import { LATENCY_FILTER_LABEL } from '@/features/experiments/copy';
import { FacetRow, SourceControl } from '@/features/reviews/FilterBar';
import { filtersFromParams } from '@/features/reviews/lib/filters';
import { SettingsCard } from '@/features/shell/settings/SettingsCard';
import settingsStyles from '@/features/shell/settings/settings.module.css';
import { AuthContext } from '../AuthContext';
import { readLastShape } from './lastShape';
import { constrained, fullWidth } from '../layout';
import { useMediaQuery } from '../hooks';
import { INERT, SkeletonHeader, SkeletonTabs, TableSkeleton, type SkeletonColumn } from './parts';

export interface PageSkeletonEntry {
  match: RegExp;
  Skeleton: ComponentType;
}

const noop = () => undefined;

/* ── Experiments | Queue | Environments ─────────────────────────────────────────────────────────────── */

type ExperimentsSection = 'experiments' | 'queue' | 'environments';

function ExperimentsTabsSkeleton({ current }: { current: ExperimentsSection }) {
  return (
    <SkeletonTabs
      label="Experiments sections"
      selected={current}
      items={[
        { id: 'experiments', label: 'Experiments' },
        { id: 'queue', label: 'Queue' },
        { id: 'environments', label: 'Environments' },
      ]}
    />
  );
}

function FilterRow({ children }: { children: React.ReactNode }) {
  return (
    <div
      {...INERT}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-sm)' }}
    >
      {children}
    </div>
  );
}

export const EXPERIMENT_COLUMNS: SkeletonColumn[] = [
  { header: 'Name', flex: true, priority: 1 },
  { header: 'Status', type: 'status', width: 120, priority: 1 },
  { header: 'Jobs', width: 190, priority: 2 },
  { header: 'Environments', width: 200, priority: 2 },
  { header: 'Base', width: 130, priority: 3 },
  { header: 'Created by', type: 'text', width: 180, priority: 3 },
  { header: 'Created', type: 'date', width: 120, priority: 2 },
];

function ExperimentsListSkeleton() {
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title="Experiments"
        description="Launch one evaluation across settings and environments, then compare the runs."
        actions={<Bone control w="15ch" />}
        tabs={<ExperimentsTabsSkeleton current="experiments" />}
      />
      <TableSkeleton
        label="Loading experiments"
        columns={EXPERIMENT_COLUMNS}
        rows={8}
        density="regular"
        menus
        toolbar={
          <div {...INERT} className={experimentsStyles.filters}>
            <SearchField
              label="Search experiments"
              placeholder="Search experiments"
              width="var(--search-width)"
            />
            <Select
              label="Status"
              items={[]}
              value={null}
              onChange={noop}
              placeholder="All statuses"
              width={150}
            />
            <Checkbox>Created by me</Checkbox>
            <Checkbox>{LATENCY_FILTER_LABEL}</Checkbox>
          </div>
        }
        footer={<Bone w="12ch" />}
      />
    </div>
  );
}

export const QUEUE_COLUMNS: SkeletonColumn[] = [
  { header: 'Position', type: 'number', width: 90, priority: 2 },
  { header: 'Experiment', flex: true, priority: 1, cardTitle: true },
  { header: 'Environment', width: 140, priority: 2 },
  { header: 'Priority', width: 90, priority: 3 },
  { header: 'Status', type: 'status', width: 130, priority: 1 },
  { header: 'Age', type: 'date', width: 90, priority: 3 },
  { header: 'Elapsed', type: 'duration', width: 90, priority: 2 },
  { header: 'Run progress', width: 170, priority: 2 },
];

/** The Queue page under its header: environment cards, the jobs table, and the remote-queue disclosure. */
export function QueueBodySkeleton() {
  return (
    <SkeletonFrame label="Loading queue">
      <ul className={queueStyles.envCards}>
        {[0, 1].map((i) => (
          <li key={i}>
            <Card as="section" compact className={queueStyles.envCard}>
              <Stack gap="sm">
                <Bone w="14ch" h={20} />
                <Stack direction="row" gap="lg">
                  {['In flight', 'Queued', 'Blocked'].map((l) => (
                    <Stack key={l} gap="xs">
                      <Bone w="3ch" h={24} />
                      <Text variant="sm" tone="muted">
                        {l}
                      </Text>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            </Card>
          </li>
        ))}
      </ul>
      <section className={queueStyles.jobs}>
        <TableSkeleton
          label="Loading jobs"
          columns={QUEUE_COLUMNS}
          rows={6}
          density="regular"
          toolbar={
            <FilterRow>
              <SearchField
                label="Search"
                placeholder="Search experiment or environment"
                width="var(--search-width)"
              />
              <Select
                label="Environment"
                hideLabel
                items={[]}
                value={null}
                onChange={noop}
                placeholder="All environments"
                width={190}
              />
              <Select
                label="Status"
                hideLabel
                items={[]}
                value={null}
                onChange={noop}
                placeholder="All statuses"
                width={160}
              />
              <Select
                label="Experiment"
                hideLabel
                items={[]}
                value={null}
                onChange={noop}
                placeholder="All experiments"
                width={240}
              />
              <Checkbox>Only my jobs</Checkbox>
            </FilterRow>
          }
          footer={<Bone w="10ch" />}
        />
      </section>
    </SkeletonFrame>
  );
}

function QueueSkeleton() {
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title="Queue"
        description="Jobs waiting for or running on this project’s Evaluation Service environments, in dispatch order."
        tabs={<ExperimentsTabsSkeleton current="queue" />}
      />
      <QueueBodySkeleton />
    </div>
  );
}

export const ENVIRONMENT_COLUMNS: SkeletonColumn[] = [
  { header: 'Environment', flex: true, priority: 1 },
  { header: 'URL', width: 230, priority: 3 },
  { header: 'Health', type: 'status', width: 110, priority: 1 },
  { header: 'Schema', width: 130, priority: 2 },
  { header: 'LLM groups', width: 130, priority: 3 },
  { header: 'Default preset', width: 140, priority: 2 },
  { header: 'Priority cap', width: 125, priority: 3 },
];

/** The environments table while it loads (the page and the settings tab share it). */
export function EnvironmentsTableSkeleton() {
  return (
    <TableSkeleton label="Loading environments" columns={ENVIRONMENT_COLUMNS} rows={3} density="regular" />
  );
}

function EnvironmentsSkeleton() {
  const { pathname } = useLocation();
  const detail = /\/environments\/[^/]+/.test(pathname);
  if (detail)
    return (
      <div className={fullWidth}>
        <SkeletonHeader
          title={18}
          description={28}
          tabs={<ExperimentsTabsSkeleton current="environments" />}
        />
        <SkeletonFrame label="Loading environment">
          <Stack gap="xl">
            {['Status', 'Schema', 'LLM model groups'].map((t) => (
              <Section key={t} title={t} level="lg">
                <Bone block w="100%" h={72} card />
              </Section>
            ))}
          </Stack>
        </SkeletonFrame>
      </div>
    );
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title="Environments"
        description="Register Evaluation Service deployments; experiments launch jobs on them."
        actions={<Bone control w="16ch" />}
        tabs={<ExperimentsTabsSkeleton current="environments" />}
      />
      <EnvironmentsTableSkeleton />
    </div>
  );
}

/** An experiment page while it loads: header, job totals, and the selection / matrix / history cards. */
export function ExperimentDetailBodySkeleton() {
  return (
    <>
      <SkeletonHeader title={24} description={48} meta={[10, 8, 10]} />
      <SkeletonFrame label="Loading experiment">
        <Stack gap="lg">
          <Bone block w="100%" h={96} card />
          <StatStrip
            aria-label="Job totals"
            items={[
              { label: 'Jobs', value: <Bone w="3ch" /> },
              { label: 'Succeeded', value: <Bone w="3ch" /> },
              { label: 'Failed', value: <Bone w="3ch" /> },
            ]}
          />
          <Bone block w="100%" h={240} card />
          <Bone block w="100%" h={160} card />
        </Stack>
      </SkeletonFrame>
    </>
  );
}

function ExperimentDetailSkeleton() {
  return (
    <div className={`${fullWidth} ${experimentStyles.page}`}>
      <ExperimentDetailBodySkeleton />
    </div>
  );
}

/** The launch page's environment cards while they load. */
export function LaunchCardsSkeleton() {
  return (
    <SkeletonFrame label="Loading environments">
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
          gap: 'var(--space-md)',
        }}
      >
        {[0, 1, 2].map((i) => (
          <Bone key={i} block w="100%" h={140} card />
        ))}
      </div>
    </SkeletonFrame>
  );
}

function LaunchSkeleton() {
  const narrow = useMediaQuery('(max-width: 760px)');
  return (
    <div className={`${fullWidth} ${launchStyles.page}`}>
      <SkeletonHeader
        title="New experiment"
        description="Pick where it runs and what to start from. You can change anything in Customize."
        actions={
          narrow ? undefined : (
            <Button variant="neutral" icon={<Icon name="prev" size={12} />}>
              All experiments
            </Button>
          )
        }
      />
      <LaunchCardsSkeleton />
    </div>
  );
}

function ExperimentsRouteSkeleton() {
  const { pathname } = useLocation();
  const rest = pathname.replace(/^.*\/experiments\/?/, '').replace(/\/+$/, '');
  if (rest === 'queue') return <QueueSkeleton />;
  if (rest === '') return <ExperimentsListSkeleton />;
  if (rest.startsWith('new')) return <LaunchSkeleton />;
  return <ExperimentDetailSkeleton />;
}

/* ── Datasets ────────────────────────────────────────────────────────────────────────────────────────── */

/** The dataset card grid while it loads (the catalog page uses the same frame). */
/** The dataset cards while they load: the real card's head (identicon chip, name, versions), description, stats and
 * footer lines, so each card has its loaded height. */
export function DatasetGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <SkeletonFrame label="Loading datasets">
      <ul className={catalogStyles.grid}>
        {Array.from({ length: count }, (_, i) => (
          <li key={i}>
            <Card className={catalogStyles.fill}>
              <div className={catalogStyles.stack}>
                <div className={catalogStyles.cardWrap}>
                  <div className={catalogStyles.cardHead}>
                    <span className={catalogStyles.cardIcon}>
                      <Bone block w={68} h={68} />
                    </span>
                    <div className={catalogStyles.cardTitle}>
                      <Text variant="lg" as="span" className={catalogStyles.cardName}>
                        <Bone w={`${10 + (i % 3) * 3}ch`} />
                      </Text>
                      <span className={catalogStyles.state}>
                        <Bone w="12ch" />
                      </span>
                    </div>
                  </div>
                </div>
                <p className={catalogStyles.description}>
                  <Bone w="70%" />
                </p>
                <div className={catalogStyles.stats}>
                  <Bone w="6ch" />
                  <Bone w="8ch" />
                  <Bone w="5ch" />
                </div>
                <div className={catalogStyles.cardFoot}>
                  <span className={catalogStyles.dates}>
                    <Bone w="10ch" />
                  </span>
                  <span className={catalogStyles.dates}>
                    <Bone w="24ch" />
                  </span>
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </SkeletonFrame>
  );
}

/** The catalog header's actions before the list loads: search, sort, Deleted datasets and New dataset. */
export function DatasetCatalogActionsSkeleton() {
  return (
    <>
      <SearchField
        label="Search datasets"
        placeholder="Search datasets"
        width="var(--search-width)"
        shortcut="/"
      />
      <Select
        label="Sort"
        hideLabel
        items={[]}
        value={null}
        onChange={noop}
        placeholder="Last updated"
        width={150}
      />
      <Bone control w="17ch" />
      <Bone control w="14ch" />
    </>
  );
}

const DATASET_TABS = [
  { id: 'items', label: 'Items' },
  { id: 'runs', label: 'Runs' },
  { id: 'lineage', label: 'Lineage' },
  { id: 'access', label: 'Access' },
  { id: 'settings', label: 'Settings' },
];

export const DATASET_ITEM_COLUMNS: SkeletonColumn[] = [
  { header: '#', type: 'number', width: 64, priority: 1 },
  { header: 'Input', flex: true, priority: 1 },
  { header: 'Expected', flex: true, priority: 2 },
  { header: 'Metadata', width: 180, priority: 3 },
  { header: 'Runs', type: 'number', width: 70, priority: 3 },
  { header: 'Latency', type: 'duration', width: 90, priority: 3 },
];

/** A dataset page while the dataset loads: identicon, name, version switcher, tabs, and the items table. */
export function DatasetDetailSkeleton() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const route = parseDatasetRoute(pathname.replace(/^.*?\/datasets\/?/, ''), params);
  const tab = params.get('tab') ?? 'items';
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        leading={<Identicon seed={route.ref} chip />}
        title={route.ref.length || 12}
        description={44}
        actions={
          <Stack direction="row" gap="sm">
            <Bone control w={140} />
            <Bone control w={96} />
          </Stack>
        }
      />
      <SkeletonTabs label="Dataset sections" items={DATASET_TABS} selected={tab}>
        {tab === 'items' ? (
          <TableSkeleton
            label="Loading items"
            columns={DATASET_ITEM_COLUMNS}
            rows={10}
            density="compact"
            menus
            toolbar={
              <SearchField
                label="Search items"
                hideLabel
                placeholder="Search items"
                width="var(--search-width)"
              />
            }
            filters={
              <>
                <Button variant="neutral" size="sm" icon={<Icon name="plus" size={12} />}>
                  Metadata
                </Button>
                <SegmentedControl
                  label="Item state"
                  value="active"
                  onChange={noop}
                  options={STATE_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
                />
              </>
            }
            footer={<Bone w="10ch" />}
          />
        ) : (
          <SkeletonFrame label="Loading dataset">
            <Bone block w="100%" h={240} card />
          </SkeletonFrame>
        )}
      </SkeletonTabs>
    </div>
  );
}

/** A read-only field panel (Input, Expected output, Metadata) with its real head and a few value lines. */
function FieldSkeleton({ label, lines }: { label: string; lines: number[] }) {
  return (
    <section className={fieldStyles.panel}>
      <header className={fieldStyles.head}>
        <div className={fieldStyles.headLeft}>
          <span className={fieldStyles.label}>{label}</span>
          <Bone w="6ch" />
        </div>
        <div className={fieldStyles.headActions} {...INERT}>
          <IconButton label={`Expand ${label}`} icon="expand" />
          <IconButton label={`Copy ${label}`} icon="copy" />
        </div>
      </header>
      <div className={fieldStyles.pre}>
        {lines.map((w, i) => (
          <div key={i}>
            <Bone w={`${w}ch`} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** A dataset item page while the item loads: "Item #N", its tabs, and the input / expected / metadata editors. */
export function DatasetItemSkeleton() {
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title={10}
        meta={[7, 12, 18, 10, 12, 14]}
        actions={
          <Stack direction="row" gap="sm">
            <Bone control w={130} />
            <Bone control w={90} />
            <Bone control w={70} />
          </Stack>
        }
      />
      <SkeletonTabs
        label="Item sections"
        selected="details"
        items={[
          { id: 'details', label: 'Details' },
          { id: 'runs', label: 'Runs' },
          { id: 'history', label: 'History' },
        ]}
      >
        <SkeletonFrame label="Loading item">
          <div className={itemStyles.panels}>
            <div className={itemStyles.mainCol}>
              <FieldSkeleton label="Input" lines={[4, 48, 60, 30, 4]} />
              <FieldSkeleton label="Expected output" lines={[12]} />
            </div>
            <div className={itemStyles.sideCol}>
              <FieldSkeleton label="Metadata" lines={[4, 16, 20, 4]} />
            </div>
          </div>
        </SkeletonFrame>
      </SkeletonTabs>
    </div>
  );
}

function DatasetsSkeleton() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const route = parseDatasetRoute(pathname.replace(/^.*?\/datasets\/?/, ''), params);
  if (route.mode === 'catalog' || route.mode === 'deleted')
    return (
      <div className={fullWidth}>
        <SkeletonHeader
          title={route.mode === 'deleted' ? 'Deleted datasets' : 'Datasets'}
          description="Versioned test sets for this project"
          actions={route.mode === 'catalog' ? <DatasetCatalogActionsSkeleton /> : undefined}
        />
        <DatasetGridSkeleton />
      </div>
    );
  if (route.mode === 'item') return <DatasetItemSkeleton />;
  return <DatasetDetailSkeleton />;
}

/* ── Analysis, Reviews, Settings ─────────────────────────────────────────────────────────────────────── */

function AnalysisSkeleton() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const slug = pathname.split('/')[2] ?? '';
  const scope = params.get('scope') ?? 'run';
  const views = ['run', 'categories', 'rules', 'documents'];
  const runView = scope === 'run' && Boolean(params.get('run'));
  return (
    <div className={`${fullWidth} ${analyzerStyles.page}`}>
      <PageHeader
        title="Auto-analysis"
        // the loaded header's words: with a run, RunShell's line for the tab; without one, AnalyzerPage's
        description={
          !params.get('run')
            ? 'Diagnose failed metric targets, and keep the project guidance the analyzer uses up to date.'
            : runView
              ? 'Diagnose the failed metric targets of one run.'
              : 'Project guidance the analyzer uses for every run: categories, rules and reference documents.'
        }
        meta={params.get('run') ? [<Bone key="run" w="24ch" />] : undefined}
        tabs={
          <div {...INERT}>
            <Tabs
              label="Auto-analysis views"
              selected={views.includes(scope) ? scope : 'run'}
              onSelect={noop}
              items={[
                { id: 'run', label: 'Analyze run' },
                { id: 'categories', label: 'Diagnosis categories' },
                { id: 'rules', label: 'Rules' },
                { id: 'documents', label: 'Documents' },
              ]}
            >
              {views.map((id) => (
                <TabPanel key={id} id={id} className={analyzerStyles.tabPanel} forceMount>
                  {null}
                </TabPanel>
              ))}
            </Tabs>
          </div>
        }
      />
      {scope === 'run' && !params.get('run') ? (
        <ProjectLanding slug={slug} onGuidance={noop} />
      ) : runView ? (
        <RunAnalyzeSkeleton />
      ) : (
        <SkeletonFrame label="Loading analysis">
          <Stack gap="md">
            {[0, 1, 2, 3].map((i) => (
              <Bone key={i} block w="100%" h={56} card />
            ))}
          </Stack>
        </SkeletonFrame>
      )}
    </div>
  );
}

/** Review rows while the list loads: the real list box and ReviewRow grid (check, three text lines, actions). */
export function ReviewRowsSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <SkeletonFrame label="Loading diagnoses">
      <div className={reviewsStyles.layout}>
        <ul className={reviewsStyles.rows}>
          {Array.from({ length: rows }, (_, i) => (
            <li key={i} className={reviewRowStyles.row}>
              <Bone w={16} h={16} />
              <span className={reviewRowStyles.main}>
                <Bone w="18ch" />
                <Bone w={`${40 + ((i * 13) % 35)}ch`} />
                <Bone w="24ch" />
              </span>
              <Stack direction="row" gap="xs">
                <Bone control w={32} />
                <Bone control w={32} />
              </Stack>
            </li>
          ))}
        </ul>
      </div>
    </SkeletonFrame>
  );
}

function ReviewsSkeleton() {
  const [params] = useSearchParams();
  const filters = filtersFromParams(params, null);
  return (
    <div className={fullWidth}>
      <PageHeader
        title="Reviews"
        description="Approve or reject root-cause diagnoses. Approved ones become examples for auto-analysis."
        meta={[
          <span key="q">
            Queue: <strong>–</strong> to review
          </span>,
          <span key="p" className={reviewsStyles.progress}>
            – reviewed
            <span className={reviewsStyles.bar} />
          </span>,
        ]}
      />
      <div {...INERT}>
        <Tabs
          label="Review status"
          selected={filters.status}
          onSelect={noop}
          items={[
            { id: 'pending', label: 'To review' },
            { id: 'approved', label: 'Approved' },
            { id: 'rejected', label: 'Rejected' },
            { id: 'all', label: 'All' },
          ]}
        >
          <TabPanel id={filters.status}>
            <div className={reviewsStyles.toolbar}>
              <Checkbox aria-label="Select all visible diagnoses" hideLabel />
              <SearchField
                label="Search diagnoses"
                placeholder="Search diagnoses"
                hint="/"
                width="var(--search-width)"
              />
              <SourceControl filters={filters} onChange={noop} />
              <span className={reviewsStyles.grow} />
              <Select
                label="Sort"
                hideLabel
                items={[]}
                value={null}
                onChange={noop}
                placeholder="Oldest first"
                width={170}
              />
              <IconButton label="Keyboard shortcuts" icon="info" />
            </div>
            <FacetRow filters={filters} facets={undefined} onChange={noop} onClear={noop} />
            <div className={reviewsStyles.bulk}>
              <Text as="span" variant="sm" tone="muted">
                Select rows with the checkboxes or <kbd>x</kbd> to act on several at once.
              </Text>
            </div>
            <ReviewRowsSkeleton />
          </TabPanel>
        </Tabs>
      </div>
    </div>
  );
}

export const SETTINGS_TABS = [
  { id: 'general', label: 'General' },
  { id: 'members', label: 'Members' },
  { id: 'apikeys', label: 'API keys' },
  { id: 'llm', label: 'LLM connections' },
  { id: 'environments', label: 'Environments' },
];

/** The General tab before the project loads: the same SettingsCards, with the project's values as bones. */
function SettingsGeneralSkeleton({ isAdmin }: { isAdmin: boolean }) {
  const footer = (label: string) => ({ label, dirty: false, saving: false, onSave: noop });
  return (
    <Stack gap="lg">
      {isAdmin ? (
        <SettingsCard
          title="Name"
          description="Shown in the sidebar, breadcrumbs and run pages. The slug does not change."
          save={footer('Save')}
        >
          <div className={settingsStyles.addBar}>
            <TextField label="Project name" hideLabel value="" onChange={noop} width={320} />
          </div>
        </SettingsCard>
      ) : null}
      <SettingsCard
        title="Correction review rules"
        description="Who may approve corrections and whether the author can review their own."
        save={isAdmin ? footer('Save rules') : undefined}
      >
        <div className={settingsStyles.formRow}>
          <Select
            label="Approvers"
            items={[]}
            value={null}
            onChange={noop}
            placeholder="Any member"
            isDisabled
          />
        </div>
        <Checkbox isDisabled>Require a different reviewer than the author</Checkbox>
      </SettingsCard>
      {isAdmin ? (
        <SettingsCard
          title="Danger zone"
          description="Archive or delete this project. Only admins see this section."
        >
          {[
            [
              'Archive this project',
              'Read-only for everyone; API keys stop working; running runs are stopped. Reversible by an admin.',
            ],
            [
              'Delete this project',
              'Permanent. Only possible once the project has no runs (deleted runs included).',
            ],
          ].map(([t, d]) => (
            <div key={t} className={settingsStyles.dangerRow}>
              <div>
                <Text variant="md">{t}</Text>
                <Text variant="sm">{d}</Text>
              </div>
              <Bone control w="9ch" />
            </div>
          ))}
        </SettingsCard>
      ) : null}
    </Stack>
  );
}

function SettingsSkeleton() {
  const [params] = useSearchParams();
  const auth = useContext(AuthContext);
  const isAdmin = auth?.isAdmin ?? readLastShape()?.admin ?? false;
  const tab = params.get('tab') ?? 'general';
  return (
    <div className={constrained}>
      <SkeletonHeader
        leading={<Bone block w={68} h={68} />}
        title={16}
        description="Project settings"
        meta={[6, 6, 9, 7, 18]}
      />
      <div {...INERT}>
        <Tabs
          label="Settings sections"
          items={isAdmin ? [...SETTINGS_TABS, { id: 'prompts', label: 'AI prompts' }] : SETTINGS_TABS}
          selected={tab}
          onSelect={noop}
        >
          <TabPanel id={tab}>
            <SkeletonFrame label="Loading settings">
              {tab === 'general' ? (
                <SettingsGeneralSkeleton isAdmin={isAdmin} />
              ) : (
                <Bone block w="100%" h={240} card />
              )}
            </SkeletonFrame>
          </TabPanel>
        </Tabs>
      </div>
    </div>
  );
}

export const PAGE_SKELETONS: PageSkeletonEntry[] = [
  { match: /^experiments(\/|$)/, Skeleton: ExperimentsRouteSkeleton },
  { match: /^environments(\/|$)/, Skeleton: EnvironmentsSkeleton },
  { match: /^datasets(\/|$)/, Skeleton: DatasetsSkeleton },
  { match: /^analysis$/, Skeleton: AnalysisSkeleton },
  { match: /^reviews$/, Skeleton: ReviewsSkeleton },
  { match: /^settings$/, Skeleton: SettingsSkeleton },
  { match: /^bookmarks(\/|$)/, Skeleton: BookmarksRouteSkeleton },
  { match: /^factory(\/|$)/, Skeleton: FactoryRouteSkeleton },
  { match: /^live(\/|$)/, Skeleton: LiveRouteSkeleton },
  { match: /^performance(\/|$)/, Skeleton: PerformanceRouteSkeleton },
];

/* ── Pages outside a project ─────────────────────────────────────────────────────────────────────────── */

function ProjectsSkeleton() {
  const shape = readLastShape();
  const count = shape ? Math.min(Math.max(shape.projects, 1), 12) : 3;
  return (
    <div className={constrained}>
      <SkeletonHeader
        title="Projects"
        description={22}
        actions={
          <>
            <SearchField
              label="Search projects"
              placeholder="Search projects"
              width="var(--search-width)"
              shortcut="/"
            />
            <Button variant="primary" icon={<Icon name="plus" size={12} />}>
              New project
            </Button>
          </>
        }
      />
      <SkeletonFrame label="Loading projects">
        <ul className={projectsStyles.grid}>
          {Array.from({ length: count }, (_, i) => (
            <li key={i}>
              <Card className={projectsStyles.fill}>
                <div className={projectsStyles.stack}>
                  <div className={projectsStyles.cardHead}>
                    <Bone block w={68} h={68} />
                    <div className={projectsStyles.cardTitle}>
                      <Text variant="md" as="span">
                        <Bone w={`${12 + (i % 3) * 3}ch`} />
                      </Text>
                      <Text variant="sm" as="span">
                        <Bone w="8ch" />
                      </Text>
                    </div>
                  </div>
                  <div className={projectsStyles.cardMeta}>
                    <Bone w="6ch" />
                    <Bone w="9ch" />
                    <Bone w="12ch" />
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </SkeletonFrame>
    </div>
  );
}

function ProfileSkeleton() {
  const shape = readLastShape();
  return (
    <div className={constrained}>
      <SkeletonHeader title="Profile" description="Your account and the projects you belong to." />
      <Section title="Account">
        <SkeletonFrame label="Loading account">
          <Card>
            <KeyValueGrid
              aria-label="Account"
              columns={2}
              items={[
                { key: 'display_name', label: 'Display name', value: <Bone w="10ch" /> },
                { key: 'email', label: 'Email', value: <Bone w="14ch" /> },
                { key: 'role', label: 'Global role', value: <Bone w="6ch" /> },
                { key: 'default', label: 'Default project', value: <Bone w="12ch" /> },
                { key: 'auth', label: 'Sign-in method', value: <Bone w="6ch" /> },
              ]}
            />
          </Card>
        </SkeletonFrame>
      </Section>
      <Section title="Projects" description={<Bone w="9ch" />}>
        <TableSkeleton
          label="Loading projects"
          columns={[
            { header: 'Project', flex: true, priority: 1 },
            { header: 'Slug', type: 'id', width: 160, priority: 2 },
            { header: 'Role', width: 110, priority: 1 },
            { header: 'Runs', type: 'number', width: 80, priority: 2 },
            { header: '', width: 72 },
          ]}
          rows={Math.min(Math.max(shape?.projects ?? 3, 1), 12)}
          density="regular"
        />
      </Section>
    </div>
  );
}

export const ADMIN_TABS = [
  { id: 'runs', label: 'Runs' },
  { id: 'projects', label: 'Projects' },
  { id: 'users', label: 'Users' },
  { id: 'maintenance', label: 'Maintenance' },
  { id: 'feedback', label: 'Feedback assistant' },
];

function adminRunColumns(count: string, date: string): SkeletonColumn[] {
  return [
    { header: 'Run', flex: true, priority: 1 },
    { header: 'Project', width: 170, priority: 2 },
    { header: 'Owner', width: 140, priority: 3 },
    { header: 'Status', type: 'status', width: 130, priority: 1 },
    { header: count, type: 'number', width: 90, priority: 2 },
    { header: date, type: 'date', width: 100, priority: 2 },
  ];
}
export const ADMIN_LIVE_COLUMNS = adminRunColumns('Progress', 'Updated');
export const ADMIN_RECENT_COLUMNS = adminRunColumns('Items', 'Created');
export const ADMIN_PROJECT_COLUMNS: SkeletonColumn[] = [
  { header: 'Project', flex: true, priority: 1 },
  { header: 'Slug', type: 'id', width: 160, priority: 2 },
  { header: 'Members', type: 'number', width: 90, priority: 2 },
  { header: 'Runs', type: 'number', width: 80, priority: 2 },
  { header: 'Created', type: 'date', width: 120, priority: 3 },
  { header: 'Last change', type: 'date', width: 120, priority: 3 },
];
export const ADMIN_USER_COLUMNS: SkeletonColumn[] = [
  { header: 'User', flex: true, priority: 1 },
  { header: 'Email', type: 'id', width: 240, priority: 2 },
  { header: 'Role', width: 110, priority: 2 },
];
export const ADMIN_JOB_COLUMNS: SkeletonColumn[] = [
  { header: 'Kind', type: 'id', width: 220, priority: 1 },
  { header: 'Status', type: 'status', width: 140, priority: 1 },
  { header: 'Progress', flex: true, priority: 2 },
  { header: 'Created', type: 'date', width: 160, priority: 3 },
  { header: 'Finished', type: 'date', width: 160, priority: 3 },
];

const adminSearch = (placeholder: string, width: number) => (
  <SearchField label={placeholder} placeholder={placeholder} width={width} />
);

/** Admin tables while they load: the real headers, toolbars and footers of the loaded tables. */
export const AdminTableSkeleton = {
  Live: () => (
    <TableSkeleton
      label="Loading live runs"
      columns={ADMIN_LIVE_COLUMNS}
      rows={3}
      density="comfortable"
      footer={<Bone w="6ch" />}
    />
  ),
  Recent: () => (
    <TableSkeleton
      label="Loading recent runs"
      columns={ADMIN_RECENT_COLUMNS}
      rows={4}
      density="comfortable"
      toolbar={
        <FilterRow>
          {adminSearch('Search run name or ID', 280)}
          <Select
            label="Project"
            hideLabel
            items={[]}
            value={null}
            onChange={noop}
            placeholder="All projects"
            width={220}
          />
        </FilterRow>
      }
      footer={<Bone w="10ch" />}
    />
  ),
  Projects: () => (
    <TableSkeleton
      label="Loading projects"
      columns={ADMIN_PROJECT_COLUMNS}
      rows={4}
      density="comfortable"
      toolbar={adminSearch('Filter by name or slug', 320)}
      footer={<Bone w="10ch" />}
    />
  ),
  Users: () => (
    <TableSkeleton
      label="Loading users"
      columns={ADMIN_USER_COLUMNS}
      rows={4}
      density="comfortable"
      toolbar={adminSearch('Filter by name or email', 320)}
      footer={<Bone w="8ch" />}
    />
  ),
  Jobs: () => (
    <TableSkeleton
      label="Loading jobs"
      columns={ADMIN_JOB_COLUMNS}
      rows={4}
      density="comfortable"
      footer={<Bone w="6ch" />}
    />
  ),
};

/** The Maintenance tab while it loads: the jobs section (form card + table) and the database section. */
const MAINTENANCE_SUMMARY = [
  'Database size',
  'Event log',
  'Span retention',
  'Deleted runs retention',
  'Span partitions ahead',
  'Role / service',
  'Maintenance mode',
  'Workers (local)',
];

/** The Maintenance tab while it loads: the two sections with their real titles, the job form, the jobs table, the
 * database summary and the table statistics. */
export function AdminMaintenanceSkeleton() {
  return (
    <>
      <Section
        title="Maintenance jobs"
        description="Jobs run in the worker in small committed steps and survive restarts. Irreversible jobs require typing their name."
        bodyClassName={maintenanceStyles.jobsBody}
      >
        <Bone block w="100%" h={88} card />
        <AdminTableSkeleton.Jobs />
      </Section>
      <Section
        title="Database"
        description={<Bone w="26ch" />}
        actions={<Button variant="neutral">Refresh</Button>}
        bodyClassName={maintenanceStyles.dbBody}
      >
        <div className={maintenanceStyles.summaryCard}>
          <KeyValueGrid
            aria-label="Database summary"
            columns={4}
            items={MAINTENANCE_SUMMARY.map((label) => ({ key: label, label, value: <Bone w="8ch" /> }))}
          />
        </div>
        <DbStatsSkeleton />
      </Section>
    </>
  );
}

/** The database statistics while they load: the run-events table over the largest-tables table, as loaded. */
export function DbStatsSkeleton() {
  return (
    <div className={maintenanceStyles.tables}>
      <TableSkeleton
        label="Loading run events"
        columns={[
          { header: 'Event type', type: 'id' },
          { header: 'Rows', type: 'number', width: 90 },
          { header: 'Payload', type: 'number', width: 90 },
        ]}
        rows={6}
        density="comfortable"
      />
      <TableSkeleton
        label="Loading table statistics"
        columns={['Table', 'Total', 'Heap', 'TOAST', 'Indexes', 'Live rows', 'Dead rows']}
        rows={10}
        density="comfortable"
      />
    </div>
  );
}

function AdminTabBody({ tab }: { tab: string }) {
  switch (tab) {
    case 'projects':
      return (
        <Section title="Projects" description={<Bone w="22ch" />} actions={<Bone control w={120} />}>
          <AdminTableSkeleton.Projects />
        </Section>
      );
    case 'users':
      return (
        <Section
          title="Users"
          bodyClassName={usersStyles.body}
          actions={
            <Button variant="primary" icon={<Icon name="plus" size={12} />} {...INERT}>
              Create user
            </Button>
          }
        >
          <AdminTableSkeleton.Users />
        </Section>
      );
    case 'maintenance':
      return <AdminMaintenanceSkeleton />;
    case 'feedback':
      return <FeedbackAgentSkeleton />;
    default:
      return (
        <Stack gap="xl">
          <Section title="Live runs" description={<Bone w="22ch" />}>
            <AdminTableSkeleton.Live />
          </Section>
          <Section title="Most recent runs" description={<Bone w="22ch" />}>
            <AdminTableSkeleton.Recent />
          </Section>
        </Stack>
      );
  }
}

/** The Feedback assistant tab while it loads: its section, the Connection card and the Behaviour card. */
export function FeedbackAgentSkeleton() {
  return (
    <Section title="Feedback assistant" description={<Bone w="30ch" />}>
      <SkeletonFrame label="Loading the feedback assistant">
        <Stack gap="lg">
          <Bone block w="100%" h={220} card />
          <Bone block w="100%" h={160} card />
        </Stack>
      </SkeletonFrame>
    </Section>
  );
}

function AdminSkeleton() {
  const { pathname } = useLocation();
  const tab = pathname.split('/')[2] || 'runs';
  return (
    <div className={constrained}>
      <SkeletonHeader
        title="Admin"
        description="Platform-wide runs, projects, users, maintenance and the feedback assistant."
      />
      <div className={adminStyles.totals}>
        <StatStrip
          aria-label="Platform totals"
          items={[
            { key: 'users', label: 'Users', icon: <Icon name="user" />, value: '—', sub: <Bone w="9ch" /> },
            {
              key: 'projects',
              label: 'Projects',
              icon: <Icon name="folder" />,
              value: '—',
              sub: <Bone w="12ch" />,
            },
            {
              key: 'runs',
              label: 'Runs',
              icon: <Icon name="chart" />,
              tone: 'accent',
              value: '—',
              sub: 'All projects',
              help: 'Sum of every project’s run count, including archived projects. Deleted runs are excluded. The lists below only show active projects.',
            },
          ]}
        />
      </div>
      <SkeletonTabs label="Admin sections" items={ADMIN_TABS} selected={tab}>
        <AdminTabBody tab={tab} />
      </SkeletonTabs>
    </div>
  );
}

export const TRASH_COLUMNS: SkeletonColumn[] = [
  { header: 'Run', flex: true, priority: 1 },
  { header: 'Project', width: 120, priority: 2 },
  { header: 'Deleted', type: 'date', width: 130, priority: 2 },
  { header: 'Status', type: 'status', width: 110, priority: 1 },
  { header: 'Model', width: 130, priority: 3 },
  { header: 'Task', width: 120, priority: 3 },
  { header: 'Dataset', width: 120, priority: 3 },
  { header: '', type: 'actions', width: 44 },
];

function TrashSkeleton() {
  return (
    <div className={fullWidth}>
      <SkeletonHeader title="Deleted runs" description={40} meta={[14, 14, 'Only admins can restore runs']} />
      <div {...INERT} className={trashStyles.toolbar}>
        <SearchField
          label="Search run name or ID"
          placeholder="Search run name or ID"
          width="var(--search-width)"
        />
        <Select
          label="Project"
          hideLabel
          items={[]}
          value={null}
          onChange={noop}
          placeholder="All projects"
          width={260}
        />
      </div>
      <TableSkeleton
        label="Loading deleted runs"
        columns={TRASH_COLUMNS}
        rows={6}
        density="regular"
        footer={<Bone w="12ch" />}
      />
    </div>
  );
}

/** A docs article while it loads: the real eyebrow and title (both come from the IA), then the lead and the first
 * sections as lines in the article's own type. */
export function DocsArticleSkeleton({ page }: { page?: DocsPageRef | null }) {
  return (
    <SkeletonFrame label={page ? `Loading ${page.title}` : 'Loading docs'}>
      <article className={docsArticleStyles.article}>
        {page ? <p className="docs-eyebrow">{page.sectionTitle}</p> : <Bone w="12ch" />}
        <h1>{page ? page.title : <Bone w="16ch" />}</h1>
        <p className="docs-lead">
          <Bone w="100%" />
          <Bone w="100%" />
          <Bone w="40%" />
        </p>
        {[0, 1].map((i) => (
          <Fragment key={i}>
            <h2>
              <Bone w={i ? '12ch' : '18ch'} />
            </h2>
            <p>
              <Bone w="100%" />
              <Bone w="100%" />
              <Bone w="70%" />
            </p>
            <p>
              <Bone w="100%" />
              <Bone w="55%" />
            </p>
          </Fragment>
        ))}
      </article>
    </SkeletonFrame>
  );
}

/** The docs page while its chunk loads: the real nav rail (it is static data), the article and the TOC rail. */
function DocsSkeleton() {
  const { pathname } = useLocation();
  const [, section, page] = pathname.split('/').filter(Boolean);
  const ref = findPage(section, page) ?? FIRST_PAGE;
  return (
    <div className={docsStyles.page}>
      <DocsNav current={ref} railProps={INERT} />
      <div className={docsStyles.main}>
        <DocsArticleSkeleton page={ref} />
      </div>
      <div className={docsStyles.tocRail}>
        <div className={docsStyles.toc}>
          <p className={docsStyles.tocTitle}>On this page</p>
          <Stack gap="sm">
            <Bone w="16ch" />
            <Bone w="11ch" />
            <Bone w="14ch" />
          </Stack>
        </div>
      </div>
    </div>
  );
}

export const ROOT_SKELETONS: PageSkeletonEntry[] = [
  { match: /^\/$/, Skeleton: ProjectsSkeleton },
  { match: /^\/profile\/?$/, Skeleton: ProfileSkeleton },
  { match: /^\/admin(\/|$)/, Skeleton: AdminSkeleton },
  { match: /^\/trash\/?$/, Skeleton: TrashSkeleton },
  { match: /^\/reviews\/?$/, Skeleton: ReviewsSkeleton },
  { match: /^\/docs(\/|$)/, Skeleton: DocsSkeleton },
  { match: /^\/feedback\/?$/, Skeleton: FeedbackListSkeleton },
  { match: /^\/feedback\/new\/?$/, Skeleton: NewFeedbackSkeleton },
  { match: /^\/feedback\/[^/]+\/?$/, Skeleton: FeedbackItemSkeleton },
  { match: /^\/login\/?$/, Skeleton: LoginSkeleton },
];

/** /feedback/:ref: a submitted request (FB-…) or a draft's chat, as the route's own pending branch draws them. */
function FeedbackItemSkeleton() {
  const { pathname } = useLocation();
  return /^\/feedback\/FB-/i.test(pathname) ? <RequestLoadingFrame /> : <ChatLoadingFrame />;
}

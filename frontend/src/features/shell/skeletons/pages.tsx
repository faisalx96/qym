/**
 * Route skeletons for every page that has no skeleton module of its own (skeleton redesign). Each one draws the
 * loaded page's frame: its layout container, its real PageHeader text, its real tab strip with the URL's tab
 * selected, and its real table headers with bone rows. Titles, descriptions, tab labels and column headers are
 * copied from the pages; when a page changes its frame, change its entry here too.
 *
 * This module is in the main chunk (the skeletons render before a page's chunk loads), so it imports only '@/ui',
 * the layout classes and small CSS modules.
 */
import { Fragment, useContext, useLayoutEffect, useRef, type ComponentType, type CSSProperties } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Bone,
  Button,
  Card,
  Checkbox,
  DataTable,
  EmptyState,
  Icon,
  IconButton,
  KeyValueGrid,
  LinkButton,
  PageHeader,
  SearchField,
  Section,
  Select,
  Skeleton,
  SkeletonFrame,
  Stack,
  StatStrip,
  TabPanel,
  Tabs,
  Text,
  type Column,
} from '@/ui';
import docsStyles from '@/features/docs/DocsPage.module.css';
import docsArticleStyles from '@/features/docs/DocsArticle.module.css';
import { FIRST_PAGE, findPage, type DocsPageRef } from '@/features/docs/content';
import { DocsNav } from '@/features/docs/DocsNav';
import projectsStyles from '@/features/shell/projects/ProjectsPage.module.css';
import catalogStyles from '@/features/datasets/catalog/CatalogPage.module.css';
import experimentStyles from '@/features/experiments/detail/detail.module.css';
import launchStyles from '@/features/experiments/launch/LaunchPage.module.css';
import trashStyles from '@/features/trash/TrashPage.module.css';
import reviewsStyles from '@/features/reviews/ReviewsPage.module.css';
import reviewRowStyles from '@/features/reviews/ReviewRow.module.css';
import { parseDatasetRoute } from '@/features/datasets/lib/route';
import { CATALOG_SORTS } from '@/features/datasets/lib/versions';
import { readLastCount } from '@/lib/lastCount';
import analyzerStyles from '@/features/analyzer/analyzer.module.css';
import paneStyles from '@/features/analyzer/blocks/pane.module.css';
import { readPaneWidth } from '@/features/analyzer/paneWidth';
import { ProjectLanding } from '@/features/analyzer/ProjectLanding';
import { parseScope } from '@/features/analyzer/scope';
import type { AnalysisConfig, RunSummary } from '@/api/analysis';
import { RunAnalyzeSkeleton } from '@/features/analyzer/RunAnalyzeSkeleton';
import { FeedbackListSkeleton } from '@/features/feedback/ListFrame';
import { ChatLoadingFrame, RequestLoadingFrame } from '@/features/feedback/LoadingFrames';
import { NewFeedbackSkeleton } from '@/features/feedback/NewFeedbackSkeleton';
import { LoginSkeleton } from '@/features/shell/login/LoginSkeleton';
import { EnvironmentBodySkeleton } from '@/features/environments/EnvironmentSkeletons';
import envStyles from '@/features/environments/EnvironmentPage.module.css';
import { BookmarksRouteSkeleton } from '@/features/bookmarks/BookmarksSkeleton';
import { FactoryRouteSkeleton } from '@/features/factory/FactorySkeleton';
import { LiveRouteSkeleton } from '@/features/live/LiveSkeleton';
import { PerformanceRouteSkeleton } from '@/features/performance/PerformanceSkeleton';
import { VizRouteSkeleton } from '@/features/viz-agent/VizSkeleton';
import { FacetRow, SourceControl } from '@/features/reviews/FilterBar';
import { filtersFromParams } from '@/features/reviews/lib/filters';
import { AuthContext } from '../AuthContext';
import { useOptionalProject } from '../ProjectContext';
import { readLastShape } from './lastShape';
import { constrained, fullWidth } from '../layout';
import { useMediaQuery } from '../hooks';
import { INERT, SkeletonHeader, SkeletonTabs, TableSkeleton, type SkeletonColumn } from './parts';
import {
  SettingsApiKeysSkeleton,
  SettingsEnvironmentsSkeleton,
  SettingsGeneralSkeleton,
  SettingsLlmSkeleton,
  SettingsMembersSkeleton,
  SettingsPromptsSkeleton,
  type SettingsSkeletonRoles,
} from './settings';
import { readOnlySettingsNote } from '../settings/copy';
import { AdminSkeleton } from './admin';
import { ExperimentsTableSkeleton, NewExperimentButtonSkeleton, QueueBodySkeleton } from './experiments';
import { DatasetCompareSkeleton, DatasetDetailSkeleton, DatasetItemSkeleton } from './datasets';

/** The admin tabs import their loading frames from here. */
export {
  AdminMaintenanceSkeleton,
  AdminTableSkeleton,
  DbStatsSkeleton,
  FeedbackAgentSkeleton,
} from './admin';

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

function ExperimentsListSkeleton() {
  const project = useOptionalProject();
  const readOnly = project?.readOnly ?? false;
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title="Experiments"
        description="Launch one evaluation across settings and environments, then compare the runs."
        actions={readOnly ? undefined : <NewExperimentButtonSkeleton />}
        tabs={<ExperimentsTabsSkeleton current="experiments" />}
      />
      <ExperimentsTableSkeleton slug={project?.slug} />
    </div>
  );
}

function QueueSkeleton() {
  const project = useOptionalProject();
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title="Queue"
        description="Jobs waiting for or running on this project’s Evaluation Service environments, in dispatch order."
        tabs={<ExperimentsTabsSkeleton current="queue" />}
      />
      <QueueBodySkeleton projectId={project?.project.id} slug={project?.slug} />
    </div>
  );
}

export const ENVIRONMENT_COLUMNS: SkeletonColumn[] = [
  { header: 'Environment', flex: true, priority: 1 },
  { header: 'Status', type: 'status', width: 110, priority: 1 },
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
  const [params] = useSearchParams();
  const project = useOptionalProject();
  const detail = /\/environments\/[^/]+/.test(pathname);
  const fromSettings = params.get('from') === 'settings';
  if (detail) {
    // EnvironmentPage: the name and URL as bones, the back link, and EnvironmentPanelBody's own loading frame
    const canEdit = Boolean(project?.canManage && !project.readOnly);
    return (
      <div className={fullWidth} data-environment-page>
        <PageHeader
          title={<Bone w="18ch" />}
          description={<Bone w="28ch" />}
          actions={
            <div {...INERT} style={{ display: 'contents' }}>
              <LinkButton
                href="#"
                variant="neutral"
                icon={<Icon name="prev" size={12} />}
                className={envStyles.pageBack}
              >
                {fromSettings ? 'Project settings' : 'All environments'}
              </LinkButton>
            </div>
          }
          tabs={<ExperimentsTabsSkeleton current="environments" />}
        />
        <EnvironmentBodySkeleton canEdit={canEdit} />
      </div>
    );
  }
  // EnvironmentsPage: the description and the Add button follow the role (unknown before the project loads: a manager)
  const canManage = project?.canManage ?? true;
  return (
    <div className={fullWidth}>
      <SkeletonHeader
        title="Environments"
        description={
          canManage
            ? 'Register Evaluation Service deployments; experiments launch jobs on them.'
            : 'Only project managers and admins can add or change environments.'
        }
        actions={
          canManage && !project?.readOnly ? (
            <Button variant="primary" size="md" icon={<Icon name="plus" size={12} />}>
              Add environment
            </Button>
          ) : undefined
        }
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

/** The catalog header's actions before the list loads, in the page's order: sort, search, New dataset, Deleted datasets. */
export function DatasetCatalogActionsSkeleton() {
  const [params] = useSearchParams();
  const readOnly = useOptionalProject()?.readOnly ?? false;
  const sortRaw = params.get('sort') ?? 'updated_desc';
  const sort = CATALOG_SORTS.some((s) => s.key === sortRaw) ? sortRaw : 'updated_desc';
  return (
    <>
      <Select
        label="Sort"
        hideLabel
        items={CATALOG_SORTS.map((s) => ({ key: s.key, label: s.label }))}
        value={sort}
        onChange={noop}
        searchable={false}
        width={150}
      />
      <SearchField
        label="Search datasets"
        placeholder="Search datasets"
        width="var(--search-width)"
        hint="/"
      />
      {readOnly ? null : (
        <Button variant="primary" icon={<Icon name="plus" size={12} />}>
          New dataset
        </Button>
      )}
      <LinkButton to="" variant="neutral">
        Deleted datasets
      </LinkButton>
    </>
  );
}

/* The dataset page and the item page: skeletons/datasets.tsx. The pages import them from here. */
export { DatasetDetailSkeleton, DatasetItemSkeleton };

const DELETED_EMPTY_TITLE = 'No deleted datasets';
const DELETED_EMPTY_BODY = 'Datasets you delete appear here and can be restored.';
const DELETED_COLUMNS: Omit<Column<unknown>, 'cell'>[] = [
  { id: 'name', header: 'Dataset', flex: true, minWidth: 220, pin: 'start', hideable: false, priority: 1 },
  { id: 'deleted_at', header: 'Deleted', type: 'date', width: 130, priority: 2 },
  { id: 'deleted_by', header: 'Deleted by', width: 180, priority: 2 },
  { id: 'latest', header: 'Latest version', type: 'id', width: 150, priority: 3 },
  { id: 'restore', header: 'Restore', type: 'actions', hideLabel: true, width: 110, hideable: false },
];

/**
 * DeletedDatasetsPage before its list loads: the same table, with the rows of the last visit as bones, or (none, or
 * never visited) the empty state's box held invisible, and the same pagination footer.
 */
function DeletedDatasetsSkeleton({ slug }: { slug: string }) {
  const last = readLastCount('datasets-deleted', slug);
  return (
    <div className={constrained}>
      <SkeletonHeader
        title="Deleted datasets"
        description="Deleted datasets keep their versions, items and history until a project manager restores them."
      />
      <div {...INERT} style={{ display: 'contents' }}>
        <DataTable<unknown>
          aria-label="Deleted datasets"
          storageKey="datasets.deleted.v2"
          density="regular"
          rows={[]}
          rowKey={() => ''}
          loading={Boolean(last)}
          skeletonRows={last || undefined}
          empty={
            last ? undefined : (
              <SkeletonFrame label="Loading deleted datasets" style={{ visibility: 'hidden' }}>
                <EmptyState title={DELETED_EMPTY_TITLE} body={DELETED_EMPTY_BODY} />
              </SkeletonFrame>
            )
          }
          columns={DELETED_COLUMNS.map((c) => ({ ...c, cell: () => null }))}
        >
          <DataTable.Footer
            pagination={{ total: 0, page: 1, pageSize: 1, noun: 'deleted datasets', onPageChange: noop }}
          />
        </DataTable>
      </div>
    </div>
  );
}

function DatasetsSkeleton() {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const project = useOptionalProject();
  const route = parseDatasetRoute(pathname.replace(/^.*?\/datasets\/?/, ''), params);
  if (route.mode === 'deleted')
    return <DeletedDatasetsSkeleton slug={project?.slug ?? pathname.split('/')[2] ?? ''} />;
  if (route.mode === 'catalog')
    return (
      <div className={constrained}>
        <SkeletonHeader
          title="Datasets"
          description="Versioned test sets for this project"
          actions={<DatasetCatalogActionsSkeleton />}
        />
        <DatasetGridSkeleton />
      </div>
    );
  if (route.mode === 'item') return <DatasetItemSkeleton />;
  if (route.mode === 'compare') return <DatasetCompareSkeleton />;
  return <DatasetDetailSkeleton />;
}

/* ── Analysis, Reviews, Settings ─────────────────────────────────────────────────────────────────────── */

/** RunShell's PANE_QUERY: from this width the run workspace is full width and shows the prompt pane. */
const ANALYZER_PANE_QUERY = '(min-width: 1500px)';

/**
 * PromptPanePlaceholder (analyzer/blocks/PromptPane.tsx) in its loading state, fitted to the viewport as its
 * useFitHeight does on the first frame (360px at least, 12px above the window's bottom).
 */
function PromptPaneSkeleton() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = Math.max(0, el.getBoundingClientRect().top);
    el.style.setProperty('--pane-height', `${Math.max(360, Math.floor(window.innerHeight - top - 12))}px`);
  }, []);
  return (
    <aside ref={ref} className={paneStyles.pane} aria-label="Prompt preview">
      <header className={paneStyles.head}>
        <div className={paneStyles.titleRow}>
          <Text as="h2" variant="md" weight={650}>
            Prompt preview
          </Text>
        </div>
      </header>
      <div className={paneStyles.scroll}>
        <Skeleton kind="lines" rows={12} label="Building prompt preview" />
      </div>
    </aside>
  );
}

/**
 * The analyzer page (AnalyzerPage, AnalyzerFrame, RunShell). Without a run: the centred page, ProjectLanding on
 * Analyze run. With a run: RunShell's frame, full width with the prompt pane from 1500px, the run's name line, and
 * the run workspace's skeleton. The tab counts come from the analyzer config, as the loaded frame's do: drawn when
 * the config is cached, else absent (the loaded page has none either until the config loads).
 */
function AnalysisSkeleton() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const pane = useMediaQuery(ANALYZER_PANE_QUERY);
  const slug = pathname.split('/')[2] ?? '';
  const runId = params.get('run') || '';
  const tab = parseScope(params.get('scope'));
  // analysisConfigKey and runSummaryKey (api/analysis.ts), copied so that module stays out of the main chunk
  const config = qc.getQueryData<AnalysisConfig>([
    'analysis',
    'config',
    runId ? `run:${runId}` : `project:${slug}`,
  ]);
  const run = runId ? qc.getQueryData<RunSummary>(['run', 'summary', runId])?.run : undefined;
  const wide = Boolean(runId) && pane;
  const paneWidth = wide ? readPaneWidth() : null;
  const guidanceBones = (
    <SkeletonFrame label="Loading analysis">
      <Stack gap="md">
        {[0, 1, 2, 3].map((i) => (
          <Bone key={i} block w="100%" h={56} card />
        ))}
      </Stack>
    </SkeletonFrame>
  );
  return (
    <div
      className={`${wide ? fullWidth : constrained} ${analyzerStyles.page}`}
      data-wide={wide ? '' : undefined}
    >
      <PageHeader
        title="Auto-analysis"
        description={
          !runId
            ? 'Diagnose failed metric targets, and keep the project guidance the analyzer uses up to date.'
            : tab === 'run'
              ? 'Diagnose the failed metric targets of one run.'
              : 'Project guidance the analyzer uses for every run: categories, rules and reference documents.'
        }
        meta={!runId ? undefined : run ? [run.run_name || run.run_id] : [<Bone key="run" w="24ch" />]}
        tabs={
          <div {...INERT}>
            <Tabs
              label="Auto-analysis views"
              selected={tab}
              onSelect={noop}
              items={[
                { id: 'run', label: 'Analyze run' },
                {
                  id: 'categories',
                  label: 'Diagnosis categories',
                  count: config
                    ? (config.category_catalog?.categories ?? config.default_categories).length
                    : undefined,
                },
                { id: 'rules', label: 'Rules' },
                { id: 'documents', label: 'Documents', count: config?.enabled_document_count },
              ]}
            >
              {(['run', 'categories', 'rules', 'documents'] as const).map((id) => (
                <TabPanel key={id} id={id} className={analyzerStyles.tabPanel} forceMount>
                  {null}
                </TabPanel>
              ))}
            </Tabs>
          </div>
        }
      />
      {!runId ? (
        tab === 'run' ? (
          <ProjectLanding slug={slug} onGuidance={noop} />
        ) : (
          guidanceBones
        )
      ) : (
        <div
          className={analyzerStyles.shell}
          data-pane={wide ? '' : undefined}
          style={paneWidth != null ? ({ '--pane-w': `${paneWidth}px` } as CSSProperties) : undefined}
        >
          <div className={analyzerStyles.main}>
            {tab === 'run' ? (
              <RunAnalyzeSkeleton />
            ) : (
              <div className={analyzerStyles.guidance} data-wide={wide ? '' : undefined}>
                {guidanceBones}
              </div>
            )}
          </div>
          {wide ? (
            <div className={analyzerStyles.paneCol}>
              <div className={analyzerStyles.paneStick}>
                <div className={analyzerStyles.paneSlot}>
                  <PromptPaneSkeleton />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Review rows while the list loads: the real list box and ReviewRow grid (check, three text lines, actions). */
export function ReviewRowsSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <SkeletonFrame label="Loading issues">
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

/** ReviewsPage's SORTS. */
const REVIEW_SORTS = [
  { key: 'oldest', label: 'Oldest first' },
  { key: 'confidence', label: 'Lowest confidence' },
  { key: 'newest', label: 'Most recent' },
];

function ReviewsSkeleton() {
  const [params] = useSearchParams();
  const filters = filtersFromParams(params, null);
  return (
    <div className={fullWidth}>
      <PageHeader
        title="Reviews"
        description="Approve or reject root-cause issues. Approved ones become examples for auto-analysis."
        meta={[
          <span key="q">Queue: – to review</span>,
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
              <Checkbox aria-label="Select all visible issues" hideLabel />
              <SearchField
                label="Search issues"
                placeholder="Search issues"
                hint="/"
                width="var(--search-width)"
              />
              <SourceControl filters={filters} onChange={noop} />
              <span className={reviewsStyles.grow} />
              <Select
                label="Sort"
                triggerVariant="bar"
                showValue="always"
                items={REVIEW_SORTS}
                value={filters.sort}
                onChange={noop}
                searchable={false}
              />
              <Text as="span" variant="sm" tone="muted" />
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

/** The settings page: its header, its tab strip, and the URL tab's own frame (skeletons/settings.tsx). */
function SettingsSkeleton() {
  const [params] = useSearchParams();
  const auth = useContext(AuthContext);
  // The project is known when only the page's chunk is still loading: then the roles and counts are the real ones.
  const ctx = useOptionalProject();
  const isAdmin = ctx?.isAdmin ?? auth?.isAdmin ?? readLastShape()?.admin ?? false;
  const roles: SettingsSkeletonRoles = {
    project: ctx?.project,
    isAdmin,
    canManage: ctx?.canManage ?? isAdmin,
    readOnly: ctx?.readOnly ?? false,
  };
  const items = [
    ...SETTINGS_TABS.map((t) => (t.id === 'members' ? { ...t, count: ctx?.project.member_count } : t)),
    ...(roles.canManage ? [{ id: 'prompts', label: 'AI prompts' }] : []),
  ];
  const requested = params.get('tab');
  const tab = requested && items.some((i) => i.id === requested) ? requested : 'general';
  return (
    <div className={constrained}>
      <SkeletonHeader
        leading={<Bone block w={68} h={68} />}
        title={16}
        description="Project settings"
        meta={[6, 6, 9, 7, 18]}
      />
      {roles.readOnly ? (
        <Text variant="sm" as="p">
          {readOnlySettingsNote(roles.canManage, isAdmin)}
        </Text>
      ) : null}
      <div {...INERT}>
        <Tabs label="Settings sections" items={items} selected={tab} onSelect={noop}>
          <TabPanel id={tab}>
            {tab === 'prompts' ? (
              <SettingsPromptsSkeleton readOnly={roles.readOnly} />
            ) : (
              <SkeletonFrame label="Loading settings">
                {tab === 'members' ? (
                  <SettingsMembersSkeleton {...roles} />
                ) : tab === 'apikeys' ? (
                  <SettingsApiKeysSkeleton {...roles} />
                ) : tab === 'llm' ? (
                  <SettingsLlmSkeleton {...roles} />
                ) : tab === 'environments' ? (
                  <SettingsEnvironmentsSkeleton {...roles} table={<EnvironmentsTableSkeleton />} />
                ) : (
                  <SettingsGeneralSkeleton {...roles} />
                )}
              </SkeletonFrame>
            )}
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
  { match: /^viz-agent(\/|$)/, Skeleton: VizRouteSkeleton },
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
      <SkeletonHeader
        title="Deleted runs"
        description={40}
        meta={[
          <>
            Retention <Bone w="8ch" />
          </>,
          '–',
          'Only admins can restore runs',
        ]}
      />
      <div {...INERT} className={trashStyles.toolbar}>
        <SearchField
          label="Search run name or ID"
          placeholder="Search run name or ID"
          width="var(--search-width)"
          hint="/"
        />
        <Select
          label="Project"
          hideLabel
          triggerVariant="bar"
          items={[{ key: '', label: 'All projects' }]}
          value=""
          onChange={noop}
        />
        <span className={trashStyles.grow} />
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
  const ref = pathname.replace(/^\/feedback\//, '').replace(/\/$/, '');
  return /^FB-/i.test(ref) ? <RequestLoadingFrame refId={ref} /> : <ChatLoadingFrame />;
}

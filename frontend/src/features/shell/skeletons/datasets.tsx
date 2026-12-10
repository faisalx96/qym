/**
 * Route skeletons for a dataset page and a dataset item page (nav polish). Each draws the loaded page's frame:
 * features/datasets/detail/DatasetDetailPage.tsx with its Items tab (ItemsWorkspace › ItemsTab: the real DataTable with
 * its storage key, columns, two toolbar rows and pager), and features/datasets/item/ItemPage.tsx with its FieldEditor
 * panels. What the query cache already holds (the dataset and its versions, from an earlier visit) is drawn as the
 * page draws it; the rest is a bone. When those pages change, change this.
 *
 * In the main chunk: '@/ui', CSS modules and the datasets' pure helpers only. The query keys are copied from
 * api/datasets.ts (`dsKeys`) and api/evalCommon.ts, so the datasets API module stays out of the chunk.
 */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useSearchParams } from 'react-router-dom';
import type { CompareKind, Dataset, DatasetVersion } from '@/api/datasets';
import type { EvalEnvironment } from '@/api/evalCommon';
import { evalEnvironmentsKey } from '@/api/evalKeys';
import {
  Bone,
  Button,
  ClearFiltersButton,
  CopyButton,
  DataTable,
  EmptyState,
  Flag,
  HelpMarker,
  Icon,
  IconButton,
  Identicon,
  LinkButton,
  MultiSelect,
  PageHeader,
  RelativeTime,
  SearchField,
  SegmentedControl,
  Select,
  SkeletonFrame,
  StatusMark,
  TabPanel,
  Tabs,
  Tag,
  Text,
  BarTrigger,
  type Column,
} from '@/ui';
import { STATE_OPTIONS } from '@/features/datasets/lib/itemState';
import { formatDate } from '@/features/datasets/lib/formatDate';
import { parseMetaFilters } from '@/features/datasets/lib/metaFilterParse';
import {
  ITEM_PAGE_SIZES,
  parseDatasetRoute,
  parseItemSort,
  type DatasetRoute,
} from '@/features/datasets/lib/route';
import { isProduction, resolveActiveVersion } from '@/features/datasets/lib/activeVersion';
import { UserPill } from '@/features/datasets/components/UserPill';
import detailStyles from '@/features/datasets/detail/DatasetDetailPage.module.css';
import itemsStyles from '@/features/datasets/detail/ItemsTab.module.css';
import workspaceStyles from '@/features/datasets/detail/ItemsWorkspace.module.css';
import switcherStyles from '@/features/datasets/components/VersionSwitcher.module.css';
import itemStyles from '@/features/datasets/item/ItemPage.module.css';
import fieldStyles from '@/features/datasets/components/FieldEditor.module.css';
import compareStyles from '@/features/datasets/compare/DatasetComparePage.module.css';
import { useOptionalProject } from '../ProjectContext';
import { fullWidth } from '../layout';
import { INERT, SkeletonTabs } from './parts';

const noop = () => undefined;
const NO_ROWS: unknown[] = [];
const NO_SELECTION = new Set<string>();

type Col = Omit<Column<unknown>, 'cell'>;

/** A tab count that is data: a bone in the count's box (18px high, after the tab's gap). */
function CountBone() {
  return (
    <Bone
      w={24}
      h={18}
      style={{
        marginInlineStart: 'var(--space-xs)',
        verticalAlign: 'middle',
        borderRadius: 'var(--control-radius)',
      }}
    />
  );
}

/** A person as UserPill draws one (UserName: a 20px initials disc, then the name), in bones. */
function PersonBone() {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
      <Bone round w={20} h={20} />
      <Bone w="10ch" />
    </span>
  );
}

/** The URL's dataset route, and what the query cache holds for it (DatasetDetailPage's queries). */
function useCachedDataset(): {
  route: DatasetRoute;
  dataset?: Dataset;
  versions?: DatasetVersion[];
  active: DatasetVersion | null;
  /** DetailBody's `archived`: the project is read-only for this person */
  archived: boolean;
  /** DetailBody's `readOnly`; true while the dataset is unknown (edit controls are the exception) */
  readOnly: boolean;
  projectId?: string;
} {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const project = useOptionalProject();
  const qc = useQueryClient();
  const route = parseDatasetRoute(pathname.replace(/^.*?\/datasets\/?/, ''), params);
  const slug = project?.slug ?? pathname.split('/')[2] ?? '';
  // dsKeys.dataset / dsKeys.versions (api/datasets.ts): the raw responses, before the hooks' `select`
  const dataset =
    qc.getQueryData<{ dataset: Dataset }>(['dataset', slug, route.ref])?.dataset ??
    qc.getQueryData<{ dataset: Dataset }>(['dataset-versions', slug, route.ref])?.dataset;
  const versions = qc.getQueryData<{ versions: DatasetVersion[] }>([
    'dataset-versions',
    slug,
    route.ref,
  ])?.versions;
  const archived = Boolean(project?.readOnly);
  return {
    route,
    dataset,
    versions,
    active: versions ? resolveActiveVersion(versions, route.version) : null,
    archived,
    readOnly: archived || !dataset?.permissions.can_modify,
    projectId: project?.project.id,
  };
}

/** VersionBadge (components/VersionSwitcher.tsx): Production is the star Flag, Draft the warning dot. */
function VersionBadge({ version }: { version: DatasetVersion }) {
  if (isProduction(version))
    return (
      <Flag tone="success" icon="star">
        Production
      </Flag>
    );
  if (version.status === 'draft') return <StatusMark tone="warning" shape="dot" label="Draft" />;
  return null;
}

/** The VersionSwitcher trigger (its CSS module; the component itself pulls in the popover and list box). */
function VersionTrigger({ version }: { version?: DatasetVersion | null }) {
  return (
    <button type="button" className={switcherStyles.trigger}>
      <span className={switcherStyles.pillVersion}>{version ? version.version : <Bone w="3ch" />}</span>
      {version?.name ? <span className={switcherStyles.pillName}>{version.name}</span> : null}
      {version ? <VersionBadge version={version} /> : null}
      <Icon name="chevron-down" size={12} aria-hidden="true" />
    </button>
  );
}

/* ── Dataset page ─────────────────────────────────────────────────────────────────────────────────────── */

/** DetailBody's header actions: version switcher, Run experiment, the version's actions, then Actions. */
function DatasetActions({
  dataset,
  versions,
  active,
  readOnly,
  archived,
  projectId,
}: {
  dataset?: Dataset;
  versions?: DatasetVersion[];
  active: DatasetVersion | null;
  readOnly: boolean;
  archived: boolean;
  projectId?: string;
}) {
  const qc = useQueryClient();
  if (!dataset || !versions)
    return (
      <div className={detailStyles.heroActions}>
        <VersionTrigger />
        <Bone control w={120} />
        <Button size="sm" variant="neutral" icon={<Icon name="more" size={14} />}>
          Actions
        </Button>
      </div>
    );
  // useCanLaunch: false until the environments load, so the first frame has no Run button unless they are cached
  const envs = projectId
    ? qc.getQueryData<EvalEnvironment[]>(evalEnvironmentsKey(projectId, true))
    : undefined;
  const launchable = Boolean(envs?.length) && !archived && active?.status === 'published';
  const plus = <Icon name="plus" size={12} />;
  const primary =
    readOnly || !dataset.items_visible ? null : !active || active.status === 'draft' ? (
      <>
        <Button variant="neutral" icon={plus}>
          Add item
        </Button>
        <Button variant="neutral">Import</Button>
        {active ? <Button variant="primary">Publish</Button> : null}
      </>
    ) : (
      <>
        {!isProduction(active) ? (
          <Button variant={dataset.permissions.can_set_production ? 'accent' : 'neutral'}>
            Set as production
          </Button>
        ) : null}
        <Button variant="primary" icon={plus}>
          Create draft
        </Button>
      </>
    );
  return (
    <div className={detailStyles.heroActions}>
      {active ? <VersionTrigger version={active} /> : <Tag>no versions</Tag>}
      {launchable && active ? (
        <LinkButton variant="accent" icon={<Icon name="play" size={12} />} to="">
          Run experiment on {active.version}
        </LinkButton>
      ) : null}
      {primary}
      {active ? (
        <Button size="sm" variant="neutral" icon={<Icon name="more" size={14} />}>
          Actions
        </Button>
      ) : null}
    </div>
  );
}

/** ItemsTab's columns while the first page loads: no metric columns yet, and the ID column unless state=active. */
function itemColumns(route: DatasetRoute): Col[] {
  const showId = route.state !== 'active';
  return [
    { id: 'index', header: '#', type: 'number', sort: 'index', width: 64, hideable: false, priority: 1 },
    ...(showId
      ? [
          {
            id: 'item_id',
            header: 'ID',
            type: 'id',
            sort: 'item_id',
            width: 180,
            priority: 2,
            cardTitle: true,
          } satisfies Col,
        ]
      : []),
    {
      id: 'input',
      header: 'Input',
      sort: 'input',
      flex: true,
      minWidth: 220,
      priority: 1,
      wrap: true,
      cardTitle: !showId,
    },
    {
      id: 'expected',
      header: 'Expected',
      sort: 'expected',
      flex: true,
      minWidth: 180,
      priority: 2,
      wrap: true,
    },
    { id: 'metadata', header: 'Metadata', sort: 'metadata', width: 180, priority: 3 },
    { id: 'labels', header: 'Labels', type: 'tags', width: 160, priority: 3, defaultHidden: true },
    { id: 'runs', header: 'Runs', type: 'number', sort: 'runs', width: 70, priority: 3 },
    { id: 'latency', header: 'Latency', type: 'duration', sort: 'latency', width: 90, priority: 3 },
    { id: 'edits', header: 'Edits', type: 'number', sort: 'edits', width: 70, defaultHidden: true },
  ];
}

/** ItemsWorkspace › ItemsTab while its first page loads: the same table, toolbar rows and pager. */
function ItemsTableSkeleton({
  route,
  version,
  readOnly,
}: {
  route: DatasetRoute;
  version: DatasetVersion | null;
  readOnly: boolean;
}) {
  const metaCount = parseMetaFilters(route.meta, route.metaMode).length;
  const noCriteria = !route.search && !route.label && metaCount === 0;
  const filterCount =
    (route.search ? 1 : 0) + (route.label ? 1 : 0) + metaCount + (route.state !== 'all' ? 1 : 0);
  const editable = version?.status === 'draft' && !readOnly;
  // ItemsTab's knownTotal and pendingRows: with no criteria the version says how many items the page holds
  const knownTotal =
    version && noCriteria
      ? route.state === 'all'
        ? version.item_count
        : route.state === 'disabled'
          ? (version.disabled_count ?? 0)
          : version.item_count - (version.disabled_count ?? 0)
      : null;
  const pendingRows =
    knownTotal === null
      ? undefined
      : Math.max(1, Math.min(route.pageSize, knownTotal - route.page * route.pageSize));
  const labels = version?.labels ?? (route.label ? [route.label] : []);
  return (
    <div className={workspaceStyles.layout}>
      <div className={workspaceStyles.table}>
        <div className={itemsStyles.wrap} {...INERT}>
          <DataTable<unknown>
            aria-label={`Items in ${version?.version ?? route.version ?? ''}`}
            storageKey="datasets.items.v3"
            groupBand={false}
            density="regular"
            rows={NO_ROWS}
            rowKey={() => ''}
            columns={itemColumns(route)}
            sort={parseItemSort(route.sort)}
            onSortChange={noop}
            onRowOpen={noop}
            selection={editable ? { selected: NO_SELECTION, onChange: noop } : undefined}
            loading
            skeletonRows={pendingRows}
            className={itemsStyles.table}
          >
            <DataTable.Toolbar
              selectionReplaces
              search={
                <SearchField
                  label="Search items"
                  hideLabel
                  placeholder="Search items"
                  value={route.search}
                  onChange={noop}
                  width="var(--search-width)"
                  shortcut="/"
                />
              }
              rows={
                <div className={itemsStyles.filterRow} role="group" aria-label="Item filters">
                  <span>
                    <MultiSelect
                      label="State"
                      triggerVariant="bar"
                      emptyMeansAll
                      items={STATE_OPTIONS.map((o) => ({ key: o.id, label: o.label }))}
                      value={new Set<string>(route.state === 'all' ? [] : [route.state])}
                      onChange={noop}
                    />
                  </span>
                  <Select
                    label="Label"
                    hideLabel
                    triggerVariant="bar"
                    items={[{ key: '', label: 'All' }, ...labels.map((l) => ({ key: l, label: l }))]}
                    value={route.label}
                    onChange={noop}
                  />
                  <BarTrigger
                    label="Metadata"
                    value={metaCount ? String(metaCount) : undefined}
                    active={metaCount > 0}
                  />
                  <ClearFiltersButton count={filterCount} onClear={noop} />
                </div>
              }
              trailing={
                version && !noCriteria && !readOnly ? (
                  version.status === 'draft' ? (
                    <Button variant="neutral" size="sm" icon={<Icon name="more" size={12} />}>
                      All matching
                    </Button>
                  ) : (
                    <Button variant="neutral" size="sm">
                      Create a draft to edit items
                    </Button>
                  )
                ) : undefined
              }
            />
            <DataTable.Footer
              pagination={
                knownTotal === null
                  ? undefined
                  : {
                      total: knownTotal,
                      page: route.page + 1,
                      pageCount: Math.max(1, Math.ceil(knownTotal / route.pageSize)),
                      pageSize: route.pageSize,
                      pageSizeOptions: ITEM_PAGE_SIZES,
                      noun: 'items',
                      onPageChange: noop,
                      onPageSizeChange: noop,
                    }
              }
            />
          </DataTable>
        </div>
      </div>
    </div>
  );
}

/** A dataset page while the dataset loads: DetailBody's header and tabs, and the Items tab's table. */
export function DatasetDetailSkeleton() {
  const { route, dataset, versions, active, archived, readOnly, projectId } = useCachedDataset();
  const known = Boolean(dataset && versions);
  const titleFlags = dataset ? (
    <>
      {dataset.private_test_set ? (
        <Flag tone="warning" icon="eye-off">
          Private test set
        </Flag>
      ) : null}
      {dataset.access_mode === 'restricted' ? <Flag icon="lock">Restricted</Flag> : null}
      {!archived && dataset.permissions.access_level === 'view' ? (
        <>
          <Flag icon="eye">View only</Flag>
          <HelpMarker label="About view only access">
            You can open this dataset but not change it. Ask a project manager for modify access.
          </HelpMarker>
        </>
      ) : null}
    </>
  ) : null;
  const updatedBy = dataset ? (dataset.updated_by ?? dataset.created_by) : undefined;
  return (
    <div className={fullWidth}>
      <PageHeader
        leading={<Identicon seed={dataset?.slug ?? route.ref} chip />}
        title={
          <span className={detailStyles.titleRow} {...INERT}>
            <span dir="auto">{dataset ? dataset.name : <Bone w={`${route.ref.length || 12}ch`} />}</span>
            {titleFlags}
          </span>
        }
        description={
          !dataset ? (
            <Bone w="44ch" />
          ) : dataset.description ? (
            <span dir="auto">{dataset.description}</span>
          ) : !readOnly ? (
            <span className={detailStyles.addDescription}>Add a description</span>
          ) : undefined
        }
        meta={[
          <span key="created" className={detailStyles.metaEntry}>
            Created
            {dataset ? (
              <time dateTime={dataset.created_at}>{formatDate(dataset.created_at, 'date')}</time>
            ) : (
              <Bone w="11ch" />
            )}
            {!dataset ? (
              <>
                by <PersonBone />
              </>
            ) : dataset.created_by ? (
              <>
                by <UserPill user={dataset.created_by} />
              </>
            ) : null}
          </span>,
          <span key="updated" className={detailStyles.metaEntry}>
            Last updated
            {dataset ? <RelativeTime iso={dataset.updated_at} /> : <Bone w="10ch" />}
            {!dataset ? (
              <>
                by <PersonBone />
              </>
            ) : updatedBy ? (
              <>
                by <UserPill user={updatedBy} />
              </>
            ) : null}
          </span>,
        ]}
        actions={
          <div {...INERT}>
            <DatasetActions
              dataset={dataset}
              versions={versions}
              active={active}
              readOnly={readOnly}
              archived={archived}
              projectId={projectId}
            />
          </div>
        }
      />
      <SkeletonTabs
        label="Dataset sections"
        selected={route.tab}
        items={[
          known
            ? {
                id: 'items',
                label: 'Items',
                count: active ? active.item_count - (active.disabled_count ?? 0) : undefined,
              }
            : {
                id: 'items',
                label: (
                  <>
                    Items
                    <CountBone />
                  </>
                ),
              },
          known
            ? { id: 'runs', label: 'Runs', count: active?.run_count }
            : {
                id: 'runs',
                label: (
                  <>
                    Runs
                    <CountBone />
                  </>
                ),
              },
          versions
            ? { id: 'lineage', label: 'Lineage', count: versions.length }
            : {
                id: 'lineage',
                label: (
                  <>
                    Lineage
                    <CountBone />
                  </>
                ),
              },
          {
            id: 'access',
            label: 'Access',
            count: dataset?.access_mode === 'restricted' ? dataset.grant_count : undefined,
          },
          { id: 'settings', label: 'Settings' },
        ]}
      >
        {route.tab === 'items' && (active || !versions) ? (
          <ItemsTableSkeleton route={route} version={active} readOnly={readOnly} />
        ) : (
          <SkeletonFrame label="Loading dataset">
            <Bone block w="100%" h={240} card />
          </SkeletonFrame>
        )}
      </SkeletonTabs>
    </div>
  );
}

/* ── Item page ────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * A FieldEditor panel with its real head. Read-only, the value is one line (`lines` for JSON); editable, it is the
 * 8-row editor with its mode switch and its "unchanged" status, as FieldEditor draws them.
 */
function FieldSkeleton({
  label,
  editable,
  jsonOnly,
  lines = [40],
}: {
  label: string;
  editable: boolean;
  jsonOnly?: boolean;
  lines?: number[];
}) {
  let body: ReactNode;
  if (editable)
    body = (
      <>
        <div className={fieldStyles.editorWrap} {...INERT}>
          <textarea
            className={fieldStyles.textarea}
            data-mode={jsonOnly ? 'json' : 'text'}
            aria-label={label}
            rows={8}
            value=""
            readOnly
          />
        </div>
        <footer className={fieldStyles.foot} {...INERT}>
          {jsonOnly ? (
            <span />
          ) : (
            <SegmentedControl
              label={`${label} mode`}
              value="text"
              onChange={noop}
              options={[
                { value: 'text', label: 'Text' },
                { value: 'json', label: 'JSON' },
              ]}
            />
          )}
          <span className={fieldStyles.status} data-state="same">
            <span className={fieldStyles.dot} aria-hidden="true" />
            unchanged
          </span>
        </footer>
      </>
    );
  else
    body = (
      <pre className={fieldStyles.pre} data-kind={jsonOnly ? undefined : 'text'}>
        {lines.map((w, i) => (
          <div key={i}>
            <Bone w={`${w}ch`} />
          </div>
        ))}
      </pre>
    );
  return (
    <section className={fieldStyles.panel}>
      <header className={fieldStyles.head}>
        <div className={fieldStyles.headLeft}>
          <span className={fieldStyles.label}>{label}</span>
          <Tag kind="data">
            <Bone w="4ch" />
          </Tag>
        </div>
        <div className={fieldStyles.headActions} {...INERT}>
          <IconButton label={`Expand ${label}`} icon="expand" />
          <CopyButton text="" label={`Copy ${label}`} />
        </div>
      </header>
      {body}
    </section>
  );
}

/** A dataset item page while the item loads: ItemPage's header, tabs and field panels. */
export function DatasetItemSkeleton() {
  const { route, dataset, active, readOnly } = useCachedDataset();
  const itemId = route.itemId ?? '';
  const known = Boolean(dataset && active);
  const editable = known && active?.status === 'draft' && !readOnly;
  const auto = /^item-\d+$/.test(itemId);
  return (
    <div className={fullWidth}>
      <PageHeader
        title={
          <span className={itemStyles.titleRow} {...INERT}>
            <span dir="ltr">
              {auto ? (
                <>
                  Item #<Bone w="3ch" />
                </>
              ) : (
                itemId
              )}
            </span>
            <CopyButton text={itemId} label="Copy item ID" />
          </span>
        }
        meta={[
          <>
            index <Bone w="3ch" />
          </>,
          <>
            updated <Bone w="8ch" />
          </>,
          <>
            created <Bone w="10ch" />
          </>,
          <span key="id" className={itemStyles.mono}>
            id {itemId}
          </span>,
          <span key="v" className={itemStyles.versionMeta}>
            <span className={itemStyles.mono}>{active?.version ?? route.version ?? <Bone w="3ch" />}</span>
            {active ? <VersionBadge version={active} /> : null}
          </span>,
          <Bone key="pos" w="16ch" />,
        ]}
        actions={
          <div className={itemStyles.actions} {...INERT}>
            {!known ? (
              <Bone control w={150} />
            ) : editable ? (
              <>
                <Button variant="danger" size="md">
                  Disable item
                </Button>
                <Button variant="danger" size="md">
                  Delete
                </Button>
              </>
            ) : !readOnly ? (
              <Button variant="accent" size="md">
                Edit in a new draft
              </Button>
            ) : null}
            <LinkButton to="" variant="neutral" size="md" aria-disabled icon={<Icon name="prev" size={12} />}>
              Previous
            </LinkButton>
            <LinkButton to="" variant="neutral" size="md" aria-disabled>
              Next <Icon name="next" size={12} />
            </LinkButton>
            {editable ? (
              <Button variant="primary" size="md" isDisabled>
                Save changes
              </Button>
            ) : null}
          </div>
        }
      />
      <SkeletonTabs
        label="Item sections"
        selected={route.itemTab}
        items={[
          { id: 'details', label: 'Details' },
          {
            id: 'runs',
            label: (
              <>
                Runs
                <CountBone />
              </>
            ),
          },
          { id: 'history', label: 'History' },
        ]}
      >
        <SkeletonFrame label="Loading item">
          {route.itemTab === 'details' ? (
            <div className={itemStyles.panels}>
              <div className={itemStyles.mainCol}>
                <FieldSkeleton label="Input" editable={editable} />
                <FieldSkeleton label="Expected output" editable={editable} lines={[24]} />
              </div>
              <div className={itemStyles.sideCol}>
                <FieldSkeleton label="Metadata" editable={editable} jsonOnly lines={[1, 16, 20, 1]} />
              </div>
            </div>
          ) : (
            <Bone block w="100%" h={240} card />
          )}
        </SkeletonFrame>
      </SkeletonTabs>
    </div>
  );
}

/* ── Compare versions ─────────────────────────────────────────────────────────────────────────────────── */

export const COMPARE_KINDS: { id: CompareKind; label: string }[] = [
  { id: 'changed', label: 'Changed' },
  { id: 'added', label: 'Added' },
  { id: 'removed', label: 'Removed' },
  { id: 'unchanged', label: 'Unchanged' },
];

/**
 * The counts of a comparison known before it loads: when the head is a direct child of the base, its stored change
 * counts are this comparison's counts.
 */
function knownCompareCounts(base: DatasetVersion, head: DatasetVersion): Record<CompareKind, number> | null {
  const c = head.change_counts;
  if (!c || head.parent_version_id !== base.id) return null;
  return {
    changed: c.modified,
    added: c.added,
    removed: c.deleted,
    unchanged: Math.max(0, base.item_count - c.deleted - c.modified),
  };
}

/** The comparison while it loads (skeleton polish): the kind tabs, then collapsed row bones and the footer line. */
export function CompareBodySkeleton({
  base,
  head,
  kind,
}: {
  base?: DatasetVersion;
  head?: DatasetVersion;
  kind: CompareKind;
}) {
  const counts = base && head ? knownCompareCounts(base, head) : null;
  const rows = counts ? Math.min(50, counts[kind]) : 3;
  return (
    <SkeletonFrame label="Comparing versions" className={compareStyles.body}>
      <div {...INERT}>
        <Tabs
          label="Comparison kinds"
          items={COMPARE_KINDS.map((k) => ({
            id: k.id,
            label: counts ? (
              k.label
            ) : (
              <>
                {k.label} <Bone w="2ch" />
              </>
            ),
            count: counts?.[k.id],
          }))}
          selected={kind}
          onSelect={noop}
        >
          <TabPanel id={kind}>
            {rows === 0 ? (
              <EmptyState compact title={`No ${kind} items between ${base?.version} and ${head?.version}`} />
            ) : (
              <ul className={compareStyles.list}>
                {Array.from({ length: rows }, (_, i) => (
                  <li key={i} className={compareStyles.row}>
                    <div className={compareStyles.rowHead}>
                      <Icon name="chevron-right" size={12} />
                      <span className={compareStyles.rowId}>
                        <Bone w="7ch" />
                      </span>
                      <Bone w="8ch" />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className={compareStyles.footer}>
              <Text variant="sm" tone="muted">
                <Bone w="14ch" />
              </Text>
            </div>
          </TabPanel>
        </Tabs>
      </div>
    </SkeletonFrame>
  );
}

const VERSION_BONE = [{ key: 'bone', label: '' }];

/** A version pick of the compare header: the real field, a bone for the version it shows. */
function VersionPickSkeleton({ label }: { label: string }) {
  return (
    <Select
      label={label}
      items={VERSION_BONE}
      value="bone"
      onChange={noop}
      renderValue={() => <Bone w="16ch" />}
      width={220}
    />
  );
}

/**
 * The compare page while the dataset and its versions load: the real header with its six controls (the version
 * picks as bones), then the comparison's frame. The route skeleton and DatasetComparePage draw it.
 */
export function DatasetCompareSkeleton() {
  const { route, dataset } = useCachedDataset();
  return (
    <div className={fullWidth}>
      <PageHeader
        title="Compare versions"
        description={dataset ? dataset.name : <Bone w="20ch" />}
        actions={
          <div className={compareStyles.heroActions} {...INERT}>
            <VersionPickSkeleton label="Base" />
            <IconButton label="Swap base and head" icon="swap" />
            <VersionPickSkeleton label="Head" />
            <LinkButton to="" variant="neutral">
              Open base
            </LinkButton>
            <LinkButton to="" variant="neutral">
              Open head
            </LinkButton>
            <Button variant="accent" icon={<Icon name="download" size={12} />}>
              Download diff
            </Button>
          </div>
        }
      />
      <CompareBodySkeleton kind={route.compareTab} />
    </div>
  );
}

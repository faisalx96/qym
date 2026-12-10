/**
 * Factory loading states in the loaded layout: the list's catalog cards, and the detail page's real header, real tab
 * strip and the selected tab's body with bones where the data goes. A factory the list already fetched seeds the
 * detail skeleton (name, grouping, model, counts), so an in-app click shows the known text at once. Keep this module
 * light (no tab modules): FactoryRoutes draws it while the detail chunk loads.
 */
import { type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Factory, FactoryList } from '@/api/factory';
import { formatAgo } from '@/lib/dates';
import { INERT, TableSkeleton, type SkeletonColumn } from '@/features/shell/skeletons/parts';
import { constrained } from '@/features/shell/layout';
import {
  Bone,
  Button,
  Card,
  Icon,
  IconButton,
  PageHeader,
  SearchField,
  SegmentedControl,
  Select,
  SkeletonFrame,
  TabPanel,
  Tabs,
  Tag,
  Text,
  boneWidth,
} from '@/ui';
import { RULE_KINDS, RULE_STATUSES } from './lib/copy';
import type { FactoryTab } from './lib/route';
import listStyles from './FactoryListPage.module.css';
import styles from './FactoryDetailPage.module.css';
import css from './FactorySkeletons.module.css';

/** The factory as the list query has it (no source version, categories or active job), or undefined. */
export function useFactorySeed(factoryId: string): Factory | undefined {
  const qc = useQueryClient();
  for (const [, data] of qc.getQueriesData<FactoryList>({ queryKey: ['factory', 'list'] })) {
    const hit = data?.factories.find((f) => f.id === factoryId);
    if (hit) return hit;
  }
  return undefined;
}

/** A catalog card of the list page with bones for the name, slug, counts and footer values. */
function FactoryCardSkeleton({ seed }: { seed: number }) {
  return (
    <Card as="li" className={listStyles.entry}>
      <div className={listStyles.head}>
        <Bone block w={68} h={68} card />
        <div className={listStyles.title}>
          <Text variant="xl" weight={650} as="span" className={listStyles.name}>
            <Bone w={boneWidth(seed, 50, 30)} />
          </Text>
          <Text variant="sm" as="span" mono>
            <Bone w="16ch" />
          </Text>
        </div>
      </div>
      <div className={listStyles.stats}>
        {['rules', 'official', 'categories'].map((noun) => (
          <span key={noun} className={listStyles.stat}>
            <strong className={listStyles.count}>
              <Bone w="2ch" />
            </strong>
            {noun}
          </span>
        ))}
      </div>
      <dl className={listStyles.meta}>
        <dt>Grouped by</dt>
        <dd>
          <Bone w="9ch" />
        </dd>
        <dt>Last analysis</dt>
        <dd>
          <Bone w="7ch" />
        </dd>
      </dl>
    </Card>
  );
}

/** The list page's card grid while the connected datasets load. */
export function FactoryListSkeleton() {
  return (
    <SkeletonFrame label="Loading the connected datasets">
      <ul className={listStyles.grid} {...INERT}>
        {[0, 1].map((i) => (
          <FactoryCardSkeleton key={i} seed={i} />
        ))}
      </ul>
    </SkeletonFrame>
  );
}

const noop = () => undefined;

const rowCount = (n: number | undefined, fallback = 3) =>
  n === undefined ? fallback : Math.min(Math.max(n, 1), 8);

/** Rules tab: the toolbar's controls and the rules table header with bone rows. */
export function RulesTabSkeleton({ seed, canModify }: { seed?: Factory; canModify: boolean }) {
  const columns: SkeletonColumn[] = [
    { header: 'Rule', flex: true, minWidth: 280, priority: 1, cardTitle: true },
    { header: 'Status', width: 120, priority: 1 },
    { header: 'Categories', width: 220, priority: 2 },
    {
      header: seed?.group_metadata_key ? `Group (${seed.group_metadata_key})` : 'Group',
      width: 160,
      priority: 2,
    },
    { header: 'Source', width: 100, priority: 3 },
    { header: 'Added', width: 130, priority: 3 },
    ...(canModify ? [{ header: '', width: 110, priority: 1 as const }] : []),
  ];
  return (
    <div className={styles.tab}>
      <div className={styles.toolbar} {...INERT}>
        <SearchField label="Search rules" hideLabel placeholder="Title or rule text" hint="/" />
        <Select
          label="Category"
          hideLabel
          items={[{ key: 'all', label: 'All categories' }]}
          value="all"
          onChange={noop}
          searchable={false}
          triggerVariant="bar"
          showValue="always"
        />
        <Select
          label="Group"
          hideLabel
          items={[{ key: 'all', label: 'All groups' }]}
          value="all"
          onChange={noop}
          triggerVariant="bar"
          showValue="always"
        />
        <Select
          label="Kind"
          hideLabel
          items={RULE_KINDS}
          value="all"
          onChange={noop}
          searchable={false}
          triggerVariant="bar"
          showValue="always"
        />
        <SegmentedControl label="Rule status" value="all" onChange={noop} options={RULE_STATUSES} />
        <span className={styles.toolbarEnd}>
          <Text as="span" variant="sm" tone="muted">
            <Bone w="6ch" />
          </Text>
          {canModify ? (
            <Button variant="neutral" icon={<Icon name="plus" size={12} />}>
              Add rule
            </Button>
          ) : null}
        </span>
      </div>
      <TableSkeleton
        label="Loading the rules"
        columns={columns}
        rows={rowCount(seed?.counts.rules)}
        density="comfortable"
      />
    </div>
  );
}

/** Categories tab: the toolbar sentence and one card per category (name, key, rule count, description). */
export function CategoriesTabSkeleton({ seed, canModify }: { seed?: Factory; canModify: boolean }) {
  const count = rowCount(seed?.counts.categories, 2);
  return (
    <div className={styles.tab}>
      <div className={styles.toolbar}>
        <Text as="p" variant="base" tone="muted">
          The agent looks for every category in every group. A description tells it what counts; a JSON schema
          makes each rule carry a structured body.
        </Text>
        {canModify ? (
          <span className={styles.toolbarEnd} {...INERT}>
            <Button variant="neutral" icon={<Icon name="plus" size={12} />}>
              Add category
            </Button>
          </span>
        ) : null}
      </div>
      <SkeletonFrame label="Loading the categories">
        <ul className={styles.cards} {...INERT}>
          {Array.from({ length: count }, (_, i) => (
            <Card as="li" key={i} className={styles.entry}>
              <div className={styles.entryHead}>
                <span className={styles.entryTitle}>
                  <Text variant="md" weight={600} as="span" className={styles.entryName}>
                    <Bone w={`${10 + ((i * 5) % 7)}ch`} />
                  </Text>
                  <Tag kind="config">
                    <Bone w="7ch" />
                  </Tag>
                  <Tag kind="count">
                    <Bone w="5ch" />
                  </Tag>
                </span>
                {canModify ? (
                  <span className={styles.rowActions}>
                    <IconButton tile icon="edit" label="Edit" />
                    <IconButton tile tone="danger" icon="trash" label="Remove" />
                  </span>
                ) : null}
              </div>
              <p className={styles.description}>
                <Bone w={boneWidth(i, 55, 35)} />
              </p>
              <Text as="p" variant="sm" tone="muted">
                <Bone w="34ch" />
              </Text>
            </Card>
          ))}
        </ul>
      </SkeletonFrame>
    </div>
  );
}

/** Generation tab: the toolbar sentence and the jobs table header with bone rows. */
export function GenerationTabSkeleton({ seed, canModify }: { seed?: Factory; canModify: boolean }) {
  return (
    <div className={styles.tab}>
      <div className={styles.toolbar}>
        <Text as="p" variant="base" tone="muted">
          A generation writes its items to a new draft dataset; open it to review, edit and publish them.
        </Text>
        {canModify ? (
          <span className={styles.toolbarEnd} {...INERT}>
            <Button variant="primary" icon={<Icon name="factory" size={12} />}>
              Generate data
            </Button>
          </span>
        ) : null}
      </div>
      <JobsTableSkeleton rows={rowCount(seed?.counts.jobs)} />
    </div>
  );
}

/** The jobs table header with bone rows (the Generation tab's table while its list loads). */
export function JobsTableSkeleton({ rows }: { rows: number }) {
  return (
    <TableSkeleton
      label="Loading the jobs"
      rows={rows}
      columns={[
        { header: 'Job', width: 180, flex: false, priority: 1, cardTitle: true },
        { header: 'Status', width: 120, priority: 1 },
        { header: 'Progress', flex: true, minWidth: 220, priority: 2 },
        { header: 'Dataset', width: 220, priority: 1 },
        { header: 'Started by', width: 170, priority: 3 },
        { header: 'Started', width: 130, priority: 3 },
        { header: '', width: 80, priority: 1 },
      ]}
    />
  );
}

export type FactoryTabBodies = Partial<Record<FactoryTab, ReactNode>>;

/**
 * The detail page while the factory loads: the real header (the seed's name and meta when the list has them), the
 * real tab strip (bone counts when unknown) and the selected tab's body. `bodies` gives the Access and Settings
 * bodies (the page passes the skeletons that live with their tabs, the route skeleton its own).
 */
export function FactoryDetailSkeleton({
  tab,
  seed,
  readOnly,
  bodies,
}: {
  tab: FactoryTab;
  seed?: Factory;
  readOnly: boolean;
  bodies?: FactoryTabBodies;
}) {
  const canModify = Boolean(seed?.permissions.can_modify) && !readOnly;
  const count = (label: string, n: number | undefined) =>
    n === undefined ? (
      <span className={css.countLabel}>
        {label}
        <Bone block w={18} h={18} />
      </span>
    ) : (
      label
    );
  const items = [
    { id: 'rules', label: count('Rules', seed?.counts.rules), count: seed?.counts.rules },
    { id: 'categories', label: count('Categories', seed?.counts.categories), count: seed?.counts.categories },
    { id: 'generation', label: count('Generation', seed?.counts.jobs), count: seed?.counts.jobs },
    { id: 'access', label: 'Access' },
    { id: 'settings', label: 'Settings' },
  ];
  const body =
    bodies?.[tab] ??
    (tab === 'rules' ? (
      <RulesTabSkeleton seed={seed} canModify={canModify} />
    ) : tab === 'categories' ? (
      <CategoriesTabSkeleton seed={seed} canModify={canModify} />
    ) : tab === 'generation' ? (
      <GenerationTabSkeleton seed={seed} canModify={canModify} />
    ) : null);
  return (
    <div className={constrained} data-testid="factory-detail-skeleton">
      <PageHeader
        title={seed ? (seed.dataset?.name ?? 'Deleted dataset') : <Bone w="18ch" />}
        description={<Bone w="30ch" />}
        meta={
          seed
            ? [
                <span key="group">
                  {seed.group_metadata_key ? `Grouped by ${seed.group_metadata_key}` : 'No grouping'}
                </span>,
                <span key="model">
                  {seed.llm_connection ? seed.llm_connection.name : 'Project default model'}
                </span>,
                <span key="analyzed">
                  {seed.last_analyzed_at
                    ? `Analyzed ${formatAgo(seed.last_analyzed_at)}`
                    : 'Not analyzed yet'}
                </span>,
              ]
            : [<Bone key="group" w="10ch" />, <Bone key="model" w="16ch" />, <Bone key="analyzed" w="14ch" />]
        }
        actions={
          canModify ? (
            <div {...INERT} className={css.actions}>
              <Button variant="neutral" icon={<Icon name="sparkles" size={12} />}>
                Analyze rules
              </Button>
              <Button variant="primary" icon={<Icon name="factory" size={12} />}>
                Generate data
              </Button>
            </div>
          ) : null
        }
      />
      <div {...INERT}>
        <Tabs label="Factory sections" items={items} selected={tab} onSelect={() => undefined}>
          <TabPanel id={tab}>{body}</TabPanel>
        </Tabs>
      </div>
    </div>
  );
}

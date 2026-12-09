/** The route skeletons of the Factory pages (FactoryListPage, FactoryDetailPage and its tabs); this module is in the main chunk. */
import { useContext, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import cardHeadStyles from '@/features/datasets/detail/SettingsTab.module.css';
import { AuthContext } from '@/features/shell/AuthContext';
import { constrained } from '@/features/shell/layout';
import { SaveFooter } from '@/features/shell/settings/SettingsCard';
import { readLastShape } from '@/features/shell/skeletons/lastShape';
import { INERT, SkeletonTabs } from '@/features/shell/skeletons/parts';
import {
  Bone,
  Button,
  Card,
  DataTable,
  Icon,
  InlineNotice,
  PageHeader,
  RadioGroup,
  SearchField,
  SegmentedControl,
  Select,
  SkeletonFrame,
  Text,
  Textarea,
  type Column,
} from '@/ui';
import { ACCESS_LEVELS, ACCESS_SENTENCE, FACTORY_DESCRIPTION, RULE_KINDS, RULE_STATUSES } from './lib/copy';
import { parseFactoryRoute, type FactoryTab } from './lib/route';
import detailStyles from './FactoryDetailPage.module.css';
import listStyles from './FactoryListPage.module.css';

const noop = () => undefined;

/** Real controls under `inert`, still flex items of their row (no box of its own). */
function Inert({ children }: { children: ReactNode }) {
  return (
    <div {...INERT} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}

/** A row action tile (IconButton `tile`). */
const tile = (key: number) => <Bone key={key} block w="var(--tile-size)" h="var(--tile-size)" />;

/**
 * The real DataTable in its loading state, with the tab's own column specs (widths, minimum widths, wrap and second
 * lines set the row height, priorities the phone cards), so the header and the rows sit where the loaded table puts
 * them.
 */
function LoadingTable({
  label,
  columns,
  rows,
  density,
  variant,
}: {
  label: string;
  columns: Column<unknown>[];
  rows: number;
  density?: 'regular' | 'comfortable';
  variant?: 'embedded';
}) {
  return (
    <div {...INERT} style={{ display: 'contents' }}>
      <DataTable<unknown>
        aria-label={label}
        rows={[]}
        rowKey={() => ''}
        columns={columns}
        loading
        skeletonRows={rows}
        density={density}
        variant={variant}
        densityLocked={variant === 'embedded' ? true : undefined}
      />
    </div>
  );
}

/** A card head of the factory tabs (CardHead of the dataset Settings tab): the title over its sentence. */
function CardHead({
  title,
  description,
  aside,
}: {
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className={cardHeadStyles.cardHead}>
      <div className={cardHeadStyles.cardHeadText}>
        <Text variant="md" as="h2">
          {title}
        </Text>
        {description ? (
          <Text variant="sm" tone="muted" as="p">
            {description}
          </Text>
        ) : null}
      </div>
      {aside ? <div className={cardHeadStyles.cardHeadAside}>{aside}</div> : null}
    </div>
  );
}

/* ── /projects/:slug/factory ─────────────────────────────────────────────────────────────────────────── */

/** The connected-dataset cards while they load: FactoryCard's head, the three counts and the labelled footer. */
export function FactoryCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <SkeletonFrame label="Loading the factory">
      <ul className={listStyles.grid}>
        {Array.from({ length: count }, (_, i) => (
          <Card as="li" key={i} className={listStyles.entry}>
            <div className={listStyles.head}>
              <Bone block w={68} h={68} />
              <div className={listStyles.title}>
                <Text variant="xl" weight={650} as="span" className={listStyles.name}>
                  <Bone w={`${10 + (i % 3) * 3}ch`} />
                </Text>
                <Text variant="sm" as="span" mono>
                  <Bone w={`${8 + (i % 2) * 4}ch`} />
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
                <Bone w="8ch" />
              </dd>
              <dt>Last analysis</dt>
              <dd>
                <Bone w="7ch" />
              </dd>
            </dl>
          </Card>
        ))}
      </ul>
    </SkeletonFrame>
  );
}

/** /projects/:slug/factory while the account, the project or the page's chunk loads. */
export function FactoryListSkeleton() {
  return (
    <div className={constrained}>
      <PageHeader
        title="Factory"
        description={FACTORY_DESCRIPTION}
        meta={[<Bone key="count" w="20ch" />]}
        actions={
          <Inert>
            <Button variant="primary" icon={<Icon name="plus" size={12} />}>
              Connect dataset
            </Button>
          </Inert>
        }
      />
      <FactoryCardsSkeleton />
    </div>
  );
}

/* ── /projects/:slug/factory/:factoryId ──────────────────────────────────────────────────────────────── */

const FACTORY_TAB_ITEMS = [
  { id: 'rules', label: 'Rules' },
  { id: 'categories', label: 'Categories' },
  { id: 'generation', label: 'Generation' },
  { id: 'access', label: 'Access' },
  { id: 'settings', label: 'Settings' },
];

// The column specs of tabs/RulesTab.tsx (the Group header names the grouping key once the factory loads).
const RULE_COLUMNS: Column<unknown>[] = [
  {
    id: 'title',
    header: 'Rule',
    flex: true,
    minWidth: 280,
    priority: 1,
    cardTitle: true,
    wrap: true,
    secondary: noop,
  },
  { id: 'status', header: 'Status', width: 120, priority: 1 },
  { id: 'category', header: 'Categories', width: 220, priority: 2, wrap: true },
  { id: 'group', header: 'Group', width: 160, priority: 2 },
  { id: 'source', header: 'Source', width: 100, priority: 3 },
  { id: 'added', header: 'Added', width: 130, priority: 3 },
  { id: 'actions', header: 'Actions', hideLabel: true, width: 110, priority: 1 },
];

// The column specs of tabs/GenerationTab.tsx.
const JOB_COLUMNS: Column<unknown>[] = [
  { id: 'kind', header: 'Job', width: 180, priority: 1, cardTitle: true, secondary: noop },
  { id: 'status', header: 'Status', width: 120, priority: 1 },
  { id: 'progress', header: 'Progress', flex: true, minWidth: 220, priority: 2, wrap: true },
  { id: 'output', header: 'Dataset', width: 220, priority: 1 },
  { id: 'who', header: 'Started by', width: 170, priority: 3 },
  { id: 'when', header: 'Started', width: 130, priority: 3 },
  { id: 'actions', header: 'Actions', hideLabel: true, width: 80, priority: 1 },
];

// The column specs of tabs/FactoryAccessTab.tsx (the Actions column is the access manager's).
const accessColumns = (editable: boolean): Column<unknown>[] => [
  { id: 'person', header: 'Person', flex: true, minWidth: 200, priority: 1, cardTitle: true },
  { id: 'level', header: 'Level', width: 170, priority: 1 },
  { id: 'by', header: 'Added by', width: 170, priority: 2 },
  { id: 'at', header: 'Added', width: 130, priority: 2 },
  ...(editable
    ? [{ id: 'remove', header: 'Actions', hideLabel: true, width: 72, priority: 1 as const }]
    : []),
];

const ALL = '__all';
const VALUE = '__value';
/** A Select whose value comes from the factory: its trigger shows a bone where the value goes. */
const boneValue = { items: [{ key: VALUE, label: '' }], value: VALUE, renderValue: () => <Bone w="12ch" /> };

function RulesTabSkeleton() {
  return (
    <SkeletonFrame label="Loading rules">
      <div className={detailStyles.tab}>
        <div {...INERT} className={detailStyles.toolbar}>
          <SearchField label="Search rules" hideLabel placeholder="Title or rule text" shortcut="/" />
          <Select
            label="Category"
            hideLabel
            items={[{ key: ALL, label: 'All categories' }]}
            value={ALL}
            onChange={noop}
            searchable={false}
            triggerVariant="bar"
            showValue="always"
          />
          <Select
            label="Group"
            hideLabel
            items={[{ key: ALL, label: 'All groups' }]}
            value={ALL}
            onChange={noop}
            searchable="auto"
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
          <span className={detailStyles.toolbarEnd}>
            <Text as="span" variant="sm" tone="muted">
              <Bone w="7ch" />
            </Text>
            <Button variant="neutral" icon={<Icon name="plus" size={12} />}>
              Add rule
            </Button>
          </span>
        </div>
        <LoadingTable label="Rules" columns={RULE_COLUMNS} rows={6} density="comfortable" />
      </div>
    </SkeletonFrame>
  );
}

function CategoriesTabSkeleton() {
  return (
    <SkeletonFrame label="Loading categories">
      <div className={detailStyles.tab}>
        <div {...INERT} className={detailStyles.toolbar}>
          <Text as="p" variant="base" tone="muted">
            The agent looks for every category in every group. A description tells it what counts; a JSON
            schema makes each rule carry a structured body.
          </Text>
          <span className={detailStyles.toolbarEnd}>
            <Button variant="neutral" icon={<Icon name="plus" size={12} />}>
              Add category
            </Button>
          </span>
        </div>
        <ul className={detailStyles.cards}>
          {[0, 1].map((i) => (
            <Card as="li" key={i} className={detailStyles.entry}>
              <div className={detailStyles.entryHead}>
                <span className={detailStyles.entryTitle}>
                  <Text variant="md" weight={600} as="span" className={detailStyles.entryName}>
                    <Bone w={`${9 + i * 4}ch`} />
                  </Text>
                  <Bone w="8ch" h="1.3em" />
                  <Bone w="6ch" h="1.3em" />
                </span>
                <span className={detailStyles.rowActions}>{[0, 1].map(tile)}</span>
              </div>
              <p className={detailStyles.description}>
                <Bone w={`${60 + i * 20}%`} />
              </p>
              <Text as="p" variant="sm" tone="muted">
                <Bone w="36ch" />
              </Text>
            </Card>
          ))}
        </ul>
      </div>
    </SkeletonFrame>
  );
}

function GenerationTabSkeleton() {
  return (
    <SkeletonFrame label="Loading jobs">
      <div className={detailStyles.tab}>
        <div {...INERT} className={detailStyles.toolbar}>
          <Text as="p" variant="base" tone="muted">
            A generation writes its items to a new draft dataset; open it to review, edit and publish them.
          </Text>
          <span className={detailStyles.toolbarEnd}>
            <Button variant="primary" icon={<Icon name="factory" size={12} />}>
              Generate data
            </Button>
          </span>
        </div>
        <LoadingTable label="Factory jobs" columns={JOB_COLUMNS} rows={4} />
      </div>
    </SkeletonFrame>
  );
}

/**
 * The Access tab while it loads. Who may change access is only known once it loads; an admin always may, so an admin
 * sees the editable frame (the mode radios, the add-person row, Save), everyone else the read-only summary.
 */
function AccessTabSkeleton({ editable }: { editable: boolean }) {
  return (
    <SkeletonFrame label="Loading access">
      <div className={detailStyles.tab}>
        <Card
          as="section"
          header={
            <CardHead
              title="Access mode"
              description={
                editable ? ACCESS_SENTENCE : 'Only project managers and admins can change who has access.'
              }
              aside={editable ? undefined : <Bone w="11ch" h="1.3em" round />}
            />
          }
        >
          <div className={detailStyles.cardBody}>
            {editable ? (
              <Inert>
                <RadioGroup<string>
                  label="Who can access this factory"
                  value=""
                  onChange={noop}
                  options={[
                    {
                      value: 'project',
                      title: 'Everyone in the project',
                      help: 'Every member reads and modifies the factory. Only the people listed below with Approve (and managers) make rules official.',
                    },
                    {
                      value: 'restricted',
                      title: 'Only people listed below',
                      help: 'Everyone else in the project cannot open this factory. The person who connected the dataset keeps Modify.',
                    },
                  ]}
                />
              </Inert>
            ) : (
              <dl className={detailStyles.summary}>
                <dt>Who has access</dt>
                <dd>
                  <Bone w="22ch" />
                </dd>
                <dt>Your access</dt>
                <dd>
                  <Bone w="7ch" />
                </dd>
              </dl>
            )}
            <InlineNotice tone="neutral" icon="lock">
              Project managers and admins always have full access and approve rules.
            </InlineNotice>
          </div>
        </Card>
        <Card
          as="section"
          header={
            <CardHead
              title={
                <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
                  <Bone w="22ch" />
                  <Bone w="8ch" h="1.3em" />
                </span>
              }
            />
          }
        >
          <div className={detailStyles.cardBody}>
            {editable ? (
              <div {...INERT} className={detailStyles.addPerson}>
                <div className={detailStyles.addSelect}>
                  <Select
                    label="Add person"
                    items={[]}
                    value={null}
                    onChange={noop}
                    placeholder="Choose a project member"
                    width="100%"
                  />
                </div>
                <Select
                  label="Level"
                  items={ACCESS_LEVELS.map((o) => ({ key: o.value, label: o.label }))}
                  value="view"
                  onChange={noop}
                  searchable={false}
                  width={170}
                />
                <Button variant="neutral">Add person</Button>
              </div>
            ) : null}
            <LoadingTable
              label="People with access"
              columns={accessColumns(editable)}
              rows={2}
              density="regular"
              variant="embedded"
            />
            {editable ? (
              <Inert>
                <SaveFooter
                  dirty={false}
                  saving={false}
                  onSave={noop}
                  secondary={<Button variant="neutral">Discard</Button>}
                />
              </Inert>
            ) : null}
          </div>
        </Card>
      </div>
    </SkeletonFrame>
  );
}

function SettingsTabSkeleton() {
  return (
    <SkeletonFrame label="Loading settings">
      <div {...INERT} className={detailStyles.tab}>
        <Card
          as="section"
          header={
            <CardHead
              title="Grouping"
              description="The item metadata key whose value groups the rules. A rule applies to the items of its group; rules without a group apply to every item. A key holding a list (the tables a query reads) files the item in every group it lists."
            />
          }
        >
          <div className={detailStyles.cardBody}>
            <Select
              label="Group rules by"
              {...boneValue}
              onChange={noop}
              searchable="auto"
              width="100%"
              help={
                <>
                  Metadata keys of <Bone w="4ch" />; a list key puts an item in every group it lists
                </>
              }
            />
            <SaveFooter dirty={false} saving={false} onSave={noop} />
          </div>
        </Card>
        <Card
          as="section"
          header={
            <CardHead
              title="Model"
              description="The project LLM connection the agents use. Connections are managed in Project settings."
            />
          }
        >
          <div className={detailStyles.cardBody}>
            <Select label="LLM connection" {...boneValue} onChange={noop} searchable={false} width="100%" />
            <SaveFooter dirty={false} saving={false} onSave={noop} />
          </div>
        </Card>
        <Card
          as="section"
          header={
            <CardHead
              title="Agent instructions"
              description="Extra guidance appended to the prompts: the domain, the language, what to leave alone."
            />
          }
        >
          <div className={detailStyles.cardBody}>
            <div className={detailStyles.fields}>
              <Textarea
                label="Rule analysis"
                value=""
                onChange={noop}
                rows={5}
                placeholder="Rules are about the bank's retail products; write them in English."
              />
              <Textarea
                label="Data generation"
                value=""
                onChange={noop}
                rows={5}
                placeholder="Keep every question under 60 words; never invent product names."
              />
            </div>
            <SaveFooter dirty={false} saving={false} onSave={noop} />
          </div>
        </Card>
      </div>
    </SkeletonFrame>
  );
}

function TabBodySkeleton({ tab, isAdmin }: { tab: FactoryTab; isAdmin: boolean }) {
  switch (tab) {
    case 'categories':
      return <CategoriesTabSkeleton />;
    case 'generation':
      return <GenerationTabSkeleton />;
    case 'access':
      return <AccessTabSkeleton editable={isAdmin} />;
    case 'settings':
      return <SettingsTabSkeleton />;
    default:
      return <RulesTabSkeleton />;
  }
}

/**
 * /projects/:slug/factory/:factoryId while the account, the project or the page's chunk loads: the hero (the dataset,
 * its version, grouping, model and last analysis are data), the Analyze and Generate actions a member with the modify
 * level sees (every member, in the default access mode), and the URL's tab (`?tab=`) in its loading frame.
 */
export function FactoryDetailSkeleton() {
  const [params] = useSearchParams();
  const auth = useContext(AuthContext);
  const isAdmin = auth?.isAdmin ?? readLastShape()?.admin ?? false;
  const { tab } = parseFactoryRoute('detail', params);
  return (
    <div className={constrained}>
      <PageHeader
        title={<Bone w="14ch" />}
        description={
          <>
            Connected dataset · <Bone w="4ch" /> · <Bone w="9ch" />
          </>
        }
        meta={[
          <Bone key="group" w="15ch" />,
          <Bone key="model" w="18ch" />,
          <Bone key="analyzed" w="14ch" />,
        ]}
        actions={
          <Inert>
            <Button variant="neutral" icon={<Icon name="sparkles" size={12} />}>
              Analyze rules
            </Button>
            <Button variant="primary" icon={<Icon name="factory" size={12} />}>
              Generate data
            </Button>
          </Inert>
        }
      />
      <SkeletonTabs label="Factory sections" items={FACTORY_TAB_ITEMS} selected={tab}>
        <TabBodySkeleton tab={tab} isAdmin={isAdmin} />
      </SkeletonTabs>
    </div>
  );
}

/** The factory area's route skeleton: the list, or one factory's page. */
export function FactoryRouteSkeleton() {
  const { pathname } = useLocation();
  const detail = /\/factory\/[^/]+/.test(pathname);
  return detail ? <FactoryDetailSkeleton /> : <FactoryListSkeleton />;
}

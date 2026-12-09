/**
 * The route skeleton of the Factory pages (FactoryListPage, FactoryDetailPage and its tabs); this module is in the main
 * chunk. The list and the detail frame are the pages' own (FactorySkeletons.tsx, a light module). The Access and Settings
 * tab bodies mirror the tabs' loading frames, whose modules carry the tabs themselves.
 */
import { useContext, type ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import cardHeadStyles from '@/features/datasets/detail/SettingsTab.module.css';
import { AuthContext } from '@/features/shell/AuthContext';
import { constrained } from '@/features/shell/layout';
import { useOptionalProject } from '@/features/shell/ProjectContext';
import { SaveFooter } from '@/features/shell/settings/SettingsCard';
import { readLastShape } from '@/features/shell/skeletons/lastShape';
import { INERT } from '@/features/shell/skeletons/parts';
import {
  Bone,
  Button,
  Card,
  DataTable,
  Icon,
  InlineNotice,
  PageHeader,
  RadioGroup,
  Select,
  SkeletonFrame,
  Text,
  Textarea,
  type Column,
} from '@/ui';
import { FactoryDetailSkeleton, FactoryListSkeleton, useFactorySeed } from './FactorySkeletons';
import { ACCESS_LEVELS, ACCESS_SENTENCE, FACTORY_DESCRIPTION } from './lib/copy';
import { parseFactoryRoute } from './lib/route';
import detailStyles from './FactoryDetailPage.module.css';

const noop = () => undefined;

/** Real controls under `inert`, still flex items of their row (no box of its own). */
function Inert({ children }: { children: ReactNode }) {
  return (
    <div {...INERT} style={{ display: 'contents' }}>
      {children}
    </div>
  );
}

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

const VALUE = '__value';
/** A Select whose value comes from the factory: its trigger shows a bone where the value goes. */
const boneValue = { items: [{ key: VALUE, label: '' }], value: VALUE, renderValue: () => <Bone w="12ch" /> };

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

/** /projects/:slug/factory: FactoryListPage's header over its own card grid frame. */
function FactoryListRouteSkeleton() {
  const readOnly = useOptionalProject()?.readOnly ?? false;
  return (
    <div className={constrained}>
      <PageHeader
        title="Factory"
        description={FACTORY_DESCRIPTION}
        meta={[
          <span key="count">
            <Bone w="18ch" />
          </span>,
        ]}
        actions={
          readOnly ? null : (
            <Inert>
              <Button variant="primary" icon={<Icon name="plus" size={12} />}>
                Connect dataset
              </Button>
            </Inert>
          )
        }
      />
      <FactoryListSkeleton />
    </div>
  );
}

/** /projects/:slug/factory/:factoryId: the detail page's own frame (the cached list's seed fills the header). */
function FactoryDetailRouteSkeleton({ splat }: { splat: string }) {
  const [params] = useSearchParams();
  const { factoryId, tab } = parseFactoryRoute(splat, params);
  const seed = useFactorySeed(factoryId ?? '');
  const auth = useContext(AuthContext);
  const isAdmin = auth?.isAdmin ?? readLastShape()?.admin ?? false;
  return (
    <FactoryDetailSkeleton
      tab={tab}
      seed={seed}
      readOnly={useOptionalProject()?.readOnly ?? false}
      bodies={{ access: <AccessTabSkeleton editable={isAdmin} />, settings: <SettingsTabSkeleton /> }}
    />
  );
}

/** The factory area's route skeleton: the list, or one factory's page. */
export function FactoryRouteSkeleton() {
  const { pathname } = useLocation();
  const splat = pathname.match(/\/factory\/([^/]+)/)?.[1];
  return splat ? <FactoryDetailRouteSkeleton splat={splat} /> : <FactoryListRouteSkeleton />;
}

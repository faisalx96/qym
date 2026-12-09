/**
 * Route skeletons for the Experiments list and the Queue (nav polish): the loaded pages' own DataTable (its storage
 * key, so saved column widths and hidden columns match; its min width, selection and row-action columns), its real
 * toolbar (search, the bar filters with their default values) and the sections around it. Only data is a bone.
 * Mirrors features/experiments/list/ExperimentsPage.tsx and queue/QueuePage.tsx: when those change, change this.
 * In the main chunk: '@/ui', CSS modules and constants only.
 */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ExperimentList } from '@/api/experiments';
import {
  Bone,
  Button,
  Card,
  ClearFiltersButton,
  CountTile,
  DataTable,
  Icon,
  SearchField,
  Section,
  Select,
  SkeletonFrame,
  StatStrip,
  Tag,
  Text,
  type Column,
} from '@/ui';
import experimentsStyles from '@/features/experiments/list/ExperimentsPage.module.css';
import queueStyles from '@/features/experiments/queue/QueuePage.module.css';
import remoteStyles from '@/features/experiments/queue/RemoteQueueSection.module.css';
import { INERT } from './parts';

const noop = () => undefined;
const NO_ROWS: unknown[] = [];
const NO_SELECTION = new Set<string>();
const ROW_MENU = () => [{ id: 'menu', label: 'Actions', onPress: noop }];

type Col = Omit<Column<unknown>, 'cell'>;

/** A bar filter showing its default value, as the loaded toolbar does before any filter is set. */
function BarFilter({ label, value }: { label: string; value: string }) {
  return (
    <Select
      label={label}
      triggerVariant="bar"
      items={[{ key: '', label: value }]}
      value=""
      onChange={noop}
      searchable={false}
    />
  );
}

function SkeletonTable({
  label,
  storageKey,
  columns,
  minWidth,
  selectable,
  toolbar,
  rows,
}: {
  rows?: number;
  label: string;
  storageKey: string;
  columns: Col[];
  minWidth: number;
  selectable?: boolean;
  toolbar: ReactNode;
}) {
  return (
    <div {...INERT} style={{ display: 'contents' }}>
      <DataTable<unknown>
        aria-label={label}
        storageKey={storageKey}
        columns={columns.map((c) => ({ ...c, sortable: false }))}
        rows={NO_ROWS}
        rowKey={() => ''}
        rowActions={ROW_MENU}
        selection={selectable ? { selected: NO_SELECTION, onChange: noop } : undefined}
        minWidth={minWidth}
        density="regular"
        loading
        skeletonRows={rows}
      >
        {toolbar}
        <DataTable.Footer />
      </DataTable>
    </div>
  );
}

const CLOSED_DISCLOSURE = 'chevron-down';

/* ── Experiments list ─────────────────────────────────────────────────────────────────────────────────── */

const EXPERIMENT_COLUMNS: Col[] = [
  { id: 'name', header: 'Name', flex: true, minWidth: 220, priority: 1 },
  { id: 'status', header: 'Status', type: 'status', width: 120, priority: 1 },
  { id: 'jobs', header: 'Jobs', width: 190, priority: 2 },
  { id: 'environments', header: 'Environments', width: 200, flex: true, minWidth: 160, priority: 2 },
  { id: 'base', header: 'Base', width: 130, priority: 3 },
  { id: 'creator', header: 'Created by', type: 'text', width: 180, priority: 3 },
  { id: 'age', header: 'Created', type: 'date', width: 120, priority: 2 },
];

/** The experiments table while the list loads: the page's toolbar with its default filters, header and bone rows. */
/** The list's page size (ExperimentsPage PAGE_SIZE). */
const EXPERIMENTS_PAGE_SIZE = 50;

/** Rows of the newest cached list of this project's experiments, so a return visit draws the length it will have. */
function useCachedExperimentRows(projectId: string | undefined): number | undefined {
  const qc = useQueryClient();
  if (!projectId) return undefined;
  const lists = qc.getQueriesData<ExperimentList>({ queryKey: ['experiments', projectId, 'list'] });
  let newest: { at: number; n: number } | null = null;
  for (const [key, data] of lists) {
    if (!data) continue;
    const at = qc.getQueryState(key)?.dataUpdatedAt ?? 0;
    if (!newest || at > newest.at) newest = { at, n: data.experiments.length };
  }
  return newest && newest.n > 0 ? Math.min(newest.n, EXPERIMENTS_PAGE_SIZE) : undefined;
}

export function ExperimentsTableSkeleton({ projectId }: { projectId?: string }) {
  const rows = useCachedExperimentRows(projectId);
  return (
    <SkeletonTable
      rows={rows}
      label="Experiments"
      storageKey="experiments.list.v2"
      columns={EXPERIMENT_COLUMNS}
      minWidth={1000}
      toolbar={
        <DataTable.Toolbar
          search={
            <SearchField
              label="Search experiments"
              placeholder="Search experiments"
              width="var(--search-width)"
            />
          }
          rows={
            <div className={experimentsStyles.filterRow} role="group" aria-label="Filter experiments">
              <BarFilter label="Status" value="All statuses" />
              <BarFilter label="Created by" value="Everyone" />
              <BarFilter label="Latency-sensitive" value="All" />
              <ClearFiltersButton count={0} onClear={noop} />
            </div>
          }
        />
      }
    />
  );
}

/** The header's New experiment button (disabled: the page enables it once it knows the environments). */
export function NewExperimentButtonSkeleton() {
  return (
    <span {...INERT}>
      <Button variant="primary" size="md" isDisabled icon={<Icon name="plus" size={12} />}>
        New experiment
      </Button>
    </span>
  );
}

/* ── Queue ────────────────────────────────────────────────────────────────────────────────────────────── */

const QUEUE_COLUMNS: Col[] = [
  { id: 'pos', header: 'Position', type: 'number', width: 90, priority: 2 },
  { id: 'job', header: 'Experiment', flex: true, minWidth: 200, priority: 1, cardTitle: true },
  { id: 'env', header: 'Environment', width: 140, priority: 2 },
  { id: 'priority', header: 'Priority', width: 90, priority: 3 },
  { id: 'status', header: 'Status', type: 'status', width: 130, priority: 1 },
  { id: 'creator', header: 'Created by', width: 140, priority: 3 },
  { id: 'age', header: 'Age', type: 'date', width: 90, priority: 3 },
  { id: 'elapsed', header: 'Elapsed', type: 'duration', width: 90, priority: 2 },
  { id: 'progress', header: 'Run progress', width: 170, priority: 2 },
];

function EnvCardSkeleton() {
  return (
    <Card as="section" compact className={queueStyles.envCard}>
      <div className={queueStyles.envBody}>
        <div className={queueStyles.envHead}>
          <Text variant="lg" as="span">
            <Bone w="14ch" />
          </Text>
          <Tag>
            <Bone w="5ch" />
          </Tag>
        </div>
        <StatStrip
          items={[
            { key: 'inflight', label: 'In flight', icon: <Icon name="play" />, value: <Bone w="2ch" /> },
            { key: 'queued', label: 'Queued', icon: <Icon name="clock" />, value: <Bone w="2ch" /> },
            { key: 'blocked', label: 'Blocked', icon: <Icon name="ban" />, value: <Bone w="2ch" /> },
          ]}
        />
      </div>
    </Card>
  );
}

/** The Queue page under its header: environment cards, the jobs table with its toolbar, the remote-queue section. */
export function QueueBodySkeleton() {
  return (
    <SkeletonFrame label="Loading queue">
      <ul className={queueStyles.envCards} {...INERT}>
        {[0, 1].map((i) => (
          <li key={i}>
            <EnvCardSkeleton />
          </li>
        ))}
      </ul>
      <section className={queueStyles.jobs}>
        <SkeletonTable
          label="Queued jobs in dispatch order"
          storageKey="eval-queue.jobs.v2"
          columns={QUEUE_COLUMNS}
          minWidth={1050}
          selectable
          toolbar={
            <DataTable.Toolbar
              search={
                <SearchField
                  label="Search jobs"
                  placeholder="Search experiment or environment"
                  width="var(--search-width)"
                />
              }
              rows={
                <div className={queueStyles.filterRow} role="group" aria-label="Queue filters">
                  <BarFilter label="Environment" value="All environments" />
                  <BarFilter label="Status" value="All statuses" />
                  <BarFilter label="Experiment" value="All experiments" />
                  <BarFilter label="Created by" value="Everyone" />
                  <BarFilter label="Latency-sensitive" value="All" />
                  <ClearFiltersButton count={0} onClear={noop} />
                </div>
              }
              trailing={
                <>
                  <Text variant="sm" tone="muted">
                    Updates automatically
                  </Text>
                  <Button size="sm" variant="neutral" isDisabled>
                    Select all I can cancel<CountTile>0</CountTile>
                  </Button>
                </>
              }
            />
          }
        />
      </section>
      <div {...INERT}>
        <Section
          title="Remote queue"
          description="What the Evaluation Service holds, including jobs this project no longer tracks."
          className={remoteStyles.queueSection}
          actions={
            // The section's closed disclosure, as RemoteQueueSection draws it (its chevron follows `open`).
            <Button variant="neutral" iconEnd={<Icon name={CLOSED_DISCLOSURE} size={12} />} isDisabled>
              Show
            </Button>
          }
        />
      </div>
    </SkeletonFrame>
  );
}

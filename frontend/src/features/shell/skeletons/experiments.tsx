/**
 * Route skeletons for the Experiments list and the Queue (nav polish): the loaded pages' own DataTable (its storage
 * key, so saved column widths and hidden columns match; its min width, selection and row-action columns), its real
 * toolbar (search, the bar filters with their default values) and the sections around it. Only data is a bone.
 * Mirrors features/experiments/list/ExperimentsPage.tsx and queue/QueuePage.tsx: when those change, change this.
 * In the main chunk: '@/ui', CSS modules and constants only.
 */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import type { EvalEnvironment } from '@/api/evalCommon';
import { evalEnvironmentsKey } from '@/api/evalKeys';
import { readLastCount } from '@/lib/lastCount';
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
  known,
}: {
  /** The count the list last loaded with (lib/lastCount): bone rows and the footer's pagination, as the page draws. */
  known?: { rows: number; total: number; pageSize: number; noun: string };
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
        skeletonRows={known?.rows}
      >
        {toolbar}
        <DataTable.Footer
          pagination={
            known
              ? {
                  total: known.total,
                  page: 1,
                  pageSize: known.pageSize,
                  noun: known.noun,
                  onPageChange: noop,
                }
              : undefined
          }
        />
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

/** The list's page size (ExperimentsPage PAGE_SIZE). */
const EXPERIMENTS_PAGE_SIZE = 50;

/**
 * The count a list last loaded with (lib/lastCount, the key the page writes). The experiments list uses it only on
 * its unfiltered first page (`plainOnly`); the queue uses it under any filter, as each page does.
 */
function useLastListCount(list: string, slug: string | undefined, plainOnly = true): number | undefined {
  const { search } = useLocation();
  if (!slug || (plainOnly && new URLSearchParams(search).size)) return undefined;
  const v = readLastCount(list, slug);
  return v !== null && v > 0 ? v : undefined;
}

/** The experiments table while the list loads: the page's toolbar with its default filters, header and bone rows. */
export function ExperimentsTableSkeleton({ slug }: { slug?: string }) {
  const total = useLastListCount('experiments', slug);
  return (
    <SkeletonTable
      known={
        total === undefined
          ? undefined
          : {
              rows: Math.min(total, EXPERIMENTS_PAGE_SIZE),
              total,
              pageSize: EXPERIMENTS_PAGE_SIZE,
              noun: 'experiments',
            }
      }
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
              hint="/"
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

/** QueuePage's EnvCardSkeleton: the name when the environments are cached, bones for the health tag and counts. */
function EnvCardSkeleton({ name }: { name: string | null }) {
  return (
    <Card as="section" compact tone="neutral" className={queueStyles.envCard}>
      <div className={queueStyles.envBody}>
        <div className={queueStyles.envHead}>
          <Text variant="lg" as="span">
            {name ?? <Bone w="12ch" />}
          </Text>
          <Bone w="8ch" />
        </div>
        <StatStrip
          aria-label="Jobs"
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

/** The environment names QueuePage draws while it loads: the cached environments (under the URL's filter), else 2. */
function useQueueEnvNames(projectId: string | undefined): (string | null)[] {
  const qc = useQueryClient();
  const { search } = useLocation();
  const envs = projectId ? qc.getQueryData<EvalEnvironment[]>(evalEnvironmentsKey(projectId)) : undefined;
  if (!envs?.length) return [null, null];
  const only = new URLSearchParams(search).get('environment');
  return envs.filter((e) => !only || e.id === only).map((e) => e.name);
}

/** The Queue page under its header: environment cards, the jobs table with its toolbar, the remote-queue section. */
export function QueueBodySkeleton({ projectId, slug }: { projectId?: string; slug?: string }) {
  const names = useQueueEnvNames(projectId);
  const jobs = useLastListCount('queue-jobs', slug, false);
  return (
    <SkeletonFrame label="Loading queue">
      <ul className={queueStyles.envCards} {...INERT}>
        {names.map((name, i) => (
          <li key={i}>
            <EnvCardSkeleton name={name} />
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
          known={jobs ? { rows: jobs, total: jobs, pageSize: jobs, noun: 'jobs' } : undefined}
          toolbar={
            <DataTable.Toolbar
              search={
                <SearchField
                  label="Search jobs"
                  placeholder="Search experiment or environment"
                  width="var(--search-width)"
                  hint="/"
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

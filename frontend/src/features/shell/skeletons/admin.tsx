/**
 * Route skeletons for /admin: the Admin page frame (header, totals strip, tab strip) and each tab's loading body. The
 * tabs also draw these while their own data loads. Each body is the loaded tab's frame: its sections, real titles,
 * real form controls (inert) and real table headers, with bones only where a value comes from data. When the cache
 * already holds the admin data, the strip, the tab counts and the table lengths follow it, as the loaded page does.
 *
 * This module is in the main chunk (via pages.tsx), so it imports only '@/ui', the admin query keys and CSS modules.
 */
import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { adminKeys, type AdminUser, type DbStatsResponse, type MaintenanceOverview } from '@/api/admin';
import type { Project } from '@/api/types';
import { plural } from '@/features/shell/plural';
import { APP_LOCALE } from '@/lib/dates';
import {
  Bone,
  Button,
  Card,
  DataTable,
  EmptyState,
  Icon,
  KeyValueGrid,
  SearchField,
  Section,
  Select,
  SkeletonFrame,
  Stack,
  StatStrip,
  Text,
  TextField,
  type Column,
} from '@/ui';
import adminStyles from '@/features/admin/AdminPage.module.css';
import maintenanceStyles from '@/features/admin/maintenance/maintenance.module.css';
import usersStyles from '@/features/admin/users/users.module.css';
import { constrained } from '../layout';
import { INERT, SkeletonHeader, SkeletonTabs, TableSkeleton, type SkeletonColumn } from './parts';

const noop = () => undefined;

/** Cached admin data, read once: a skeleton draws the shape the loaded page will have, it does not subscribe. */
function useCachedAdmin() {
  const qc = useQueryClient();
  return {
    users: qc.getQueryData<AdminUser[]>(adminKeys.users),
    projects: qc.getQueryData<{ projects: Project[] }>(adminKeys.projects)?.projects,
    maintenance: qc.getQueryData<MaintenanceOverview>(adminKeys.maintenance),
    dbStats: qc.getQueryData<DbStatsResponse>(adminKeys.dbStats)?.db_stats,
  };
}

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
const ADMIN_LIVE_COLUMNS = adminRunColumns('Progress', 'Updated');
const ADMIN_RECENT_COLUMNS = adminRunColumns('Items', 'Created');
const ADMIN_PROJECT_COLUMNS: SkeletonColumn[] = [
  { header: 'Project', flex: true, priority: 1 },
  { header: 'Status', type: 'status', width: 110, priority: 1 },
  { header: 'Slug', type: 'id', width: 160, priority: 2 },
  { header: 'Members', type: 'number', width: 90, priority: 2 },
  { header: 'Runs', type: 'number', width: 80, priority: 2 },
  { header: 'Created', type: 'date', width: 120, priority: 3 },
  { header: 'Last change', type: 'date', width: 120, priority: 3 },
];
const ADMIN_USER_COLUMNS: SkeletonColumn[] = [
  { header: 'User', flex: true, priority: 1 },
  { header: 'Status', type: 'status', width: 110, priority: 1 },
  { header: 'Email', type: 'id', width: 240, priority: 2 },
  { header: 'Role', width: 110, priority: 2 },
];

const adminSearch = (label: string, placeholder = label) => (
  <SearchField label={label} placeholder={placeholder} width="var(--search-width)" hint="/" />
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
      toolbar={adminSearch('Search runs', 'Search run name or ID')}
      filters={
        <Select
          label="Project"
          hideLabel
          triggerVariant="bar"
          items={[{ key: '', label: 'All projects' }]}
          value=""
          onChange={noop}
        />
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
      toolbar={adminSearch('Search projects')}
      footer={<Bone w="10ch" />}
    />
  ),
  Users: () => (
    <TableSkeleton
      label="Loading users"
      columns={ADMIN_USER_COLUMNS}
      rows={4}
      density="comfortable"
      toolbar={adminSearch('Search users')}
      footer={<Bone w="8ch" />}
    />
  ),
};

/**
 * A loaded table's frame while it loads: its real columns, `rows` bone rows, or, for 0 rows, the loaded table's empty
 * state (same box) with a bone for its words. Comfortable density, locked, like the maintenance tables.
 */
function BoneTable({
  label,
  columns,
  rows,
  footer,
}: {
  label: string;
  columns: Column<unknown>[];
  rows: number;
  footer?: ReactNode;
}) {
  return (
    <div {...INERT} aria-busy="true" style={{ display: 'contents' }}>
      <DataTable<unknown>
        aria-label={label}
        rows={[]}
        rowKey={() => ''}
        columns={columns}
        loading={rows > 0}
        skeletonRows={rows}
        density="comfortable"
        densityLocked
        columnMenu={false}
        empty={<EmptyState compact title={<Bone w="10ch" />} />}
      >
        {footer}
      </DataTable>
    </div>
  );
}

/** JobsTable's columns (features/admin/maintenance/JobsTable.tsx), without cells. */
const JOB_COLUMNS: Column<unknown>[] = [
  { id: 'kind', header: 'Kind', type: 'id', width: 220, pin: 'start', priority: 1 },
  { id: 'status', header: 'Status', type: 'status', width: 140, priority: 1 },
  { id: 'progress', header: 'Progress', flex: true, minWidth: 160, priority: 2 },
  { id: 'created', header: 'Created', type: 'date', width: 160, priority: 3 },
  { id: 'finished', header: 'Finished', type: 'date', width: 160, priority: 3 },
];

/** WorkTab's columns (features/admin/work/WorkTab.tsx), without cells. */
const WORK_COLUMNS: Column<unknown>[] = [
  { id: 'what', header: 'Work', flex: true, minWidth: 280 },
  { id: 'project', header: 'Project', width: 180 },
  { id: 'state', header: 'State', type: 'status', width: 110 },
  { id: 'by', header: 'Started by', width: 170 },
  { id: 'time', header: 'For', type: 'number', width: 90 },
  { id: 'stop', header: '', width: 80 },
];

/** DbStatsTables' columns (features/admin/maintenance/MaintenanceTab.tsx), without cells. */
const EVENT_COLUMNS: Column<unknown>[] = [
  { id: 'type', header: 'Event type', flex: true, minWidth: 120, type: 'id' },
  { id: 'rows', header: 'Rows', width: 90, type: 'number' },
  { id: 'payload', header: 'Payload', width: 90, type: 'number' },
];
const TABLE_COLUMNS: Column<unknown>[] = [
  { id: 'table', header: 'Table', flex: true, minWidth: 140, type: 'id' },
  { id: 'total', header: 'Total', width: 80, type: 'number' },
  { id: 'heap', header: 'Heap', width: 80, type: 'number' },
  { id: 'toast', header: 'TOAST', width: 80, type: 'number' },
  { id: 'index', header: 'Indexes', width: 80, type: 'number' },
  { id: 'live', header: 'Live rows', width: 90, type: 'number' },
  { id: 'dead', header: 'Dead rows', width: 90, type: 'number' },
];
/** MaintenanceTab's LARGEST_TABLES_SHOWN (that module is not in the main chunk). */
const LARGEST_TABLES_SHOWN = 10;

/**
 * The Maintenance tab while it loads, in the loaded order: the jobs section (the job form as loaded with no job picked,
 * inert; the jobs table with the loaded empty row, or the cached number of rows), then the database section (the
 * settings summary and the statistics tables).
 */
export function AdminMaintenanceSkeleton() {
  const { maintenance, dbStats } = useCachedAdmin();
  const jobs = maintenance ? Math.min(maintenance.jobs.length, 50) : 0;
  // MaintenanceSummary: the Outbox row shows unless the statistics say there is none (SQLite, or an error).
  const outbox = dbStats ? ('error' in dbStats ? null : (dbStats.outbox ?? null)) : undefined;
  const summary = [
    'Database size',
    ...(outbox === null ? [] : ['Outbox']),
    'Event log',
    'Span retention',
    'Deleted runs retention',
    'Span partitions ahead',
    'Role / service',
    'Maintenance mode',
    `Workers (${maintenance?.workers.loops ?? 'local'})`,
  ];
  return (
    <>
      <Section
        title="Maintenance jobs"
        description="Jobs run in the worker in small committed steps and survive restarts. Irreversible jobs require typing their name."
        bodyClassName={maintenanceStyles.jobsBody}
      >
        <Card compact>
          <div {...INERT} className={maintenanceStyles.jobForm}>
            <div className={maintenanceStyles.jobFields}>
              <Select
                label="Job"
                items={[]}
                value={null}
                placeholder="Pick a job"
                onChange={noop}
                width={280}
              />
              <TextField
                label="Params (JSON)"
                value="{}"
                onChange={noop}
                mono
                className={maintenanceStyles.params}
              />
              <Button variant="primary" isDisabled disabledReason="Fill in the job fields">
                Queue job
              </Button>
            </div>
            <div className={maintenanceStyles.jobHelp}>
              <Text variant="sm" tone="muted">
                Pick a job.
              </Text>
            </div>
          </div>
        </Card>
        <BoneTable
          label="Loading jobs"
          columns={JOB_COLUMNS}
          rows={jobs}
          footer={<DataTable.Footer trailing={<Bone w="10ch" />} />}
        />
      </Section>
      <Section
        title="Database"
        description={<Bone w="30ch" />}
        actions={
          <div {...INERT}>
            <Button variant="neutral" isDisabled={!dbStats}>
              Refresh
            </Button>
          </div>
        }
        bodyClassName={maintenanceStyles.dbBody}
      >
        <SkeletonFrame label="Loading the platform settings" className={maintenanceStyles.summaryCard}>
          <KeyValueGrid
            aria-label="Platform settings (loading)"
            columns={4}
            items={summary.map((label) => ({ key: label, label, value: <Bone w="8ch" /> }))}
          />
        </SkeletonFrame>
        <DbStatsSkeleton />
      </Section>
    </>
  );
}

/**
 * The database statistics while they load, as DbStatsTables draws them: the run-events table and the largest-tables
 * table (10 rows and the 'Show N more' footer), or, when the cache says statistics are unavailable, that notice.
 */
export function DbStatsSkeleton() {
  const { dbStats } = useCachedAdmin();
  if (dbStats && 'error' in dbStats)
    return (
      <SkeletonFrame label="Loading the database statistics" className={maintenanceStyles.statsError}>
        Table statistics are unavailable (they need PostgreSQL). Jobs still work. <Bone w="40ch" />
      </SkeletonFrame>
    );
  const events = dbStats ? (dbStats.run_events_by_type ?? []).length : 6;
  const tables = dbStats ? (dbStats.tables ?? []).length : LARGEST_TABLES_SHOWN + 1;
  return (
    <div className={maintenanceStyles.tables}>
      <BoneTable label="Loading run events" columns={EVENT_COLUMNS} rows={events} />
      <BoneTable
        label="Loading table statistics"
        columns={TABLE_COLUMNS}
        rows={Math.min(tables, LARGEST_TABLES_SHOWN)}
        footer={
          tables > LARGEST_TABLES_SHOWN ? <DataTable.Footer center={<Bone control w={110} />} /> : undefined
        }
      />
    </div>
  );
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

function AdminTabBody({ tab }: { tab: string }) {
  switch (tab) {
    case 'projects':
      return (
        <Section
          title="Projects"
          description={<Bone w="22ch" />}
          actions={
            <Button variant="primary" icon={<Icon name="plus" size={12} />}>
              New project
            </Button>
          }
        >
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
    case 'work':
      return (
        <Section title="Running work" description={<Bone w="22ch" />}>
          <BoneTable label="Running work" columns={WORK_COLUMNS} rows={3} />
        </Section>
      );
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

const ACTIVE_JOB = ['queued', 'running', 'cancel_requested'];

/**
 * /admin while its chunk or data loads. The totals strip follows AdminPage's rule: a tile's sub line shows only when
 * the data says so (disabled users, archived projects), so with nothing cached there is no sub line, as loaded.
 */
export function AdminSkeleton() {
  const { pathname } = useLocation();
  const tab = pathname.split('/')[2] || 'runs';
  const { users, projects, maintenance } = useCachedAdmin();
  const archived = projects?.filter((p) => !p.is_active) ?? [];
  const disabled = users?.filter((u) => !u.is_active).length ?? 0;
  const runs = projects?.reduce((n, p) => n + p.run_count, 0);
  const activeJobs = maintenance?.jobs.filter((j) => ACTIVE_JOB.includes(j.status)).length;
  return (
    <div className={constrained}>
      <SkeletonHeader
        title="Admin"
        description="Platform-wide runs, running work, projects, users, maintenance and the feedback assistant."
      />
      <div className={adminStyles.totals}>
        <StatStrip
          aria-label="Platform totals"
          items={[
            {
              key: 'users',
              label: 'Users',
              icon: <Icon name="user" />,
              value: users?.length ?? '—',
              sub: users && disabled ? plural(disabled, 'disabled user') : undefined,
            },
            {
              key: 'projects',
              label: 'Projects',
              icon: <Icon name="folder" />,
              value: projects?.length ?? '—',
              sub: projects && archived.length ? plural(archived.length, 'archived project') : undefined,
            },
            {
              key: 'runs',
              label: 'Runs',
              icon: <Icon name="chart" />,
              value: runs !== undefined ? runs.toLocaleString(APP_LOCALE) : '—',
              sub: archived.length
                ? `Incl. ${archived.reduce((n, p) => n + p.run_count, 0).toLocaleString(APP_LOCALE)} archived`
                : undefined,
              help: 'Sum of every project’s run count, including archived projects. Deleted runs are excluded. The lists below only show active projects.',
            },
          ]}
        />
      </div>
      <SkeletonTabs
        label="Admin sections"
        items={[
          { id: 'runs', label: 'Runs' },
          { id: 'work', label: 'Work' },
          { id: 'projects', label: 'Projects', count: projects?.length },
          { id: 'users', label: 'Users', count: users?.length },
          { id: 'maintenance', label: 'Maintenance', count: activeJobs || undefined },
          { id: 'feedback', label: 'Feedback assistant' },
        ]}
        selected={tab}
      >
        <AdminTabBody tab={tab} />
      </SkeletonTabs>
    </div>
  );
}

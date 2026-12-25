/** Targets list: every target of the project, archived ones too, with what a manager can do to each. */
import { useMemo } from 'react';
import { isPlatformTarget, type PlatformTarget } from '@/api/performancePlatform';
import { Name, Person } from '../shared/Name';
import { targetColumns, useTableSize } from '../shared/columns';
import { sessionCount } from '../platform/SessionDialog';
import { Link } from 'react-router-dom';
import type { PerformanceTarget } from '@/api/performance';
import { performanceRunPath } from '@/app/routes';
import { formatTableDate } from '@/lib/dates';
import { DataTable, Disclosure, OnOffFlag, Skeleton, type Column, type RowAction } from '@/ui';
import { count, span } from '../../lib/format';
import { SignInTag } from '../new/parts';
import { RunStatus, TargetEnvironment } from '../shared';
import {
  isPlaceholder,
  placeholderRows,
  loadingRowCount,
  tagShape,
  withPlaceholders,
  type Placeholder,
} from '../home/placeholders';
import styles from './targets.module.css';

/** Why a person who is not a manager sees the writes locked (they stay in place, disabled, §3.1). */
export const MANAGER_ONLY = 'Only a project manager can change targets';

type Target = PerformanceTarget | PlatformTarget;

export interface TargetActions {
  canManage: boolean;
  /** The target a write is under way for: its buttons wait. */
  busyId: string | null;
  onEdit: (target: Target) => void;
  onArchive: (target: Target) => void;
  onRestore: (target: Target) => void;
}

function SignIn({ target }: { target: Target }) {
  const token = target.tokens.find(
    (t) => t.name === (isPlatformTarget(target) ? 'session_cookie' : 'refresh_token'),
  );
  return (
    <div className={styles.lines}>
      <span className={styles.row}>
        <SignInTag target={target} />
      </span>
      {token ? (
        <span className={styles.saved}>
          <span>saved {formatTableDate(token.updated_at)}</span>
          <span className={styles.savedBy}>
            by{' '}
            {token.updated_by ? <Person id={token.updated_by_user_id} name={token.updated_by} /> : 'the runner'}
          </span>
        </span>
      ) : null}
    </div>
  );
}

function Limits({ target }: { target: Target }) {
  return (
    <span className={styles.lines}>
      <span>{target.max_users === null ? 'No user limit' : `At most ${count(target.max_users)} users`}</span>
      {target.max_duration_s === null ? null : <span>At most {span(target.max_duration_s)} per run</span>}
    </span>
  );
}

function LastRun({ target, slug }: { target: Target; slug: string }) {
  const run = target.last_run;
  return run ? (
    <span className={styles.row}>
      <Link to={performanceRunPath(slug, run.id)} data-link="name">
        Run {run.number}
      </Link>
      <RunStatus status={run.status} />
    </span>
  ) : (
    <span className={styles.muted}>No run yet</span>
  );
}

function Details({ target, slug, compact }: { target: Target; slug: string; compact: boolean }) {
  const settings = isPlatformTarget(target) ? null : target.settings;
  const token = target.tokens.find((t) => t.name === 'refresh_token' || t.name === 'session_cookie');
  return (
    <Disclosure className={styles.metadata} title="Details">
      <div className={styles.lines}>
        {compact ? (
          <>
            <Limits target={target} />
            <LastRun target={target} slug={slug} />
          </>
        ) : null}
        {settings?.auth_server ? (
          <span>
            Sign-in server: <span className={styles.host}>{settings.auth_server}</span>
          </span>
        ) : null}
        {settings?.refresh_cookie_name ? (
          <span>
            Sign-in cookie name: <span className={styles.host}>{settings.refresh_cookie_name}</span>
          </span>
        ) : null}
        {token?.name === 'session_cookie' ? (
          sessionCount(token.hint)
        ) : token?.hint ? (
          <span>Refresh token ends in {token.hint}</span>
        ) : null}
        <span>
          Added {formatTableDate(target.created_at)}
          {target.created_by ? (
            <>
              {' '}
              by <Person id={target.created_by_user_id} name={target.created_by} />
            </>
          ) : null}
        </span>
        {target.updated_at !== target.created_at ? (
          <span>Changed {formatTableDate(target.updated_at)}</span>
        ) : null}
        {target.archived_at ? <span>Archived {formatTableDate(target.archived_at)}</span> : null}
      </div>
    </Disclosure>
  );
}

function columns(slug: string, compact: boolean, mixed: boolean): Column<Target>[] {
  return [
    {
      id: 'name',
      header: 'Target',
      minWidth: 136,
      flex: true,
      primary: true,
      cardTitle: true,
      priority: 1,
      cell: (t) => (
        <div className={styles.lines}>
          <div className={styles.row}>
            <Name text={t.name} />
            <TargetEnvironment production={t.is_production} />
          </div>
          <span className={styles.host} dir="ltr">
            {t.base_url}
          </span>
          {mixed ? (
            <span className={styles.muted}>
              {isPlatformTarget(t) ? 'Estishraf platform' : 'Insightor chat'}
            </span>
          ) : null}
          <Details target={t} slug={slug} compact={compact} />
        </div>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      type: 'status',
      width: 94,
      priority: 1,
      cell: (t) => <OnOffFlag on={!t.archived_at} off="archived" />,
    },
    {
      id: 'sign-in',
      header: 'Sign-in',
      width: compact ? 200 : 230,
      priority: 2,
      cell: (t) => <SignIn target={t} />,
    },
    {
      id: 'limits',
      header: 'Limits',
      width: 116,
      priority: 2,
      hint: 'The most a run may ask of this target. The platform has its own limits on top.',
      cell: (t) => <Limits target={t} />,
    },
    {
      id: 'last-run',
      header: 'Last run',
      width: 118,
      priority: 2,
      cell: (t) => <LastRun target={t} slug={slug} />,
    },
  ];
}

/**
 * The writes of a row as table tiles (§3.1 "Icon action"): Edit and Restore green, Archive red. A person who is not a
 * manager sees them disabled with the reason, as is a row whose change is being saved.
 */
function rowActions(actions: TargetActions, mixed: boolean) {
  return (t: Target | Placeholder): RowAction<Target | Placeholder>[] => {
    // A placeholder row shows the tiles of a target in use, locked while the list loads.
    if (isPlaceholder(t))
      return ['edit', 'archive'].map((id) => ({
        id,
        label: id === 'edit' ? 'Edit' : 'Archive',
        icon: id,
        primary: true,
        danger: id === 'archive',
        disabled: true,
        hint: 'The targets are loading',
        onPress: () => undefined,
      }));
    const locked = !actions.canManage
      ? MANAGER_ONLY
      : actions.busyId === t.id
        ? 'A change is being saved'
        : undefined;
    const common = { primary: true, disabled: locked !== undefined, hint: locked };
    const edit: RowAction<Target | Placeholder> = {
      id: 'edit',
      label: mixed ? 'Edit target' : 'Edit',
      icon: 'edit',
      ...common,
      onPress: () => actions.onEdit(t),
    };
    if (t.archived_at) {
      const restore: RowAction<Target | Placeholder> = {
        id: 'restore',
        label: mixed ? 'Restore target' : 'Restore',
        icon: 'retry',
        ...common,
        onPress: () => actions.onRestore(t),
      };
      return mixed ? [edit, restore] : [restore];
    }
    return [
      edit,
      {
        id: 'archive',
        label: mixed ? 'Archive target' : 'Archive',
        icon: 'archive',
        danger: true,
        ...common,
        onPress: () => actions.onArchive(t),
      },
    ];
  };
}

export function TargetsTable({
  slug,
  targets,
  actions,
  loading,
  expected,
  stale,
}: {
  slug: string;
  targets: Target[];
  actions: TargetActions;
  /** The first read is on its way: the table's own skeleton rows. */
  loading?: boolean;
  /** How many targets a cached read counted: the number of loading rows (else the usual count). */
  expected?: number;
  /** A refresh failed: the last list stays, dimmed, under the page's StaleBanner. */
  stale?: boolean;
}) {
  const size = useTableSize();
  const mixed = targets.some(isPlatformTarget);
  const cols = useMemo(
    () =>
      withPlaceholders(targetColumns(columns(slug, size === 'small', mixed), size), {
        lines: { name: 3 },
        shapes: {
          'sign-in': (
            <span className={styles.lines}>
              {tagShape()}
              <Skeleton
                kind="chart"
                height="var(--badge-height)"
                width="100%"
                label="Loading: the saved token"
              />
            </span>
          ),
          'last-run': tagShape(),
        },
      }),
    [slug, size, mixed],
  );
  const acts = useMemo(() => rowActions(actions, mixed), [actions, mixed]);
  // Targets in use first, archived ones after them; the API's order inside each group.
  const rows = useMemo<(Target | Placeholder)[]>(
    () =>
      loading
        ? placeholderRows(loadingRowCount(expected, Number.POSITIVE_INFINITY))
        : [...targets.filter((t) => !t.archived_at), ...targets.filter((t) => t.archived_at)],
    [targets, loading, expected],
  );
  return (
    <DataTable
      aria-label="Targets"
      columns={cols}
      rows={rows}
      rowKey={(t) => t.id}
      rowActions={mixed && !actions.canManage ? undefined : acts}
      rowState={(t) => (!isPlaceholder(t) && t.archived_at ? 'off' : undefined)}
      rowProps={(t) =>
        isPlaceholder(t)
          ? { 'data-performance-placeholder': '', 'aria-hidden': 'true' }
          : { 'data-performance-target': t.id, 'data-archived': t.archived_at ? '' : undefined }
      }
      refreshing={stale}
      responsive="cards"
      verticalAlign="first-line-center"
      fit="declared"
    />
  );
}

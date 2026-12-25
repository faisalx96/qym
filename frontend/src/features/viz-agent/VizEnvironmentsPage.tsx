import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isPerformanceSwitchedOff, type PerformanceTarget } from '@/api/performance';
import { isPlatformTarget, useMixedPerformanceTargets } from '@/api/performancePlatform';
import { useVizWorker, vizKeys } from '@/api/vizAgent';
import { DEFAULT_REFRESH_COOKIE_NAME } from '@/features/performance/components/new/TargetDialog';
import { SignInTag } from '@/features/performance/components/new/parts';
import { Name, Person } from '@/features/performance/components/shared/Name';
import styles from '@/features/performance/components/targets/targets.module.css';
import { useDocumentTitle } from '@/features/shell/hooks';
import { fullWidth } from '@/features/shell/layout';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { formatTableDate } from '@/lib/dates';
import {
  Button,
  Card,
  DataTable,
  ErrorState,
  Icon,
  InlineNotice,
  PageHeader,
  Row,
  Stack,
  StateTag,
  type Column,
} from '@/ui';
import { useEnvironmentColumns } from './components/columns';
import { EnvironmentDialog } from './components/environments/EnvironmentDialog';
import { TokenHelp } from './components/SetupHelp';
import { SignInDialog } from './components/environments/SignInDialog';
import local from './components/environments/environments.module.css';
import { VizEnvironmentsSkeleton } from './VizSkeleton';

const MANAGER_ONLY = 'Only a project manager can change environments.';

type EnvironmentRow = { id: string; name: string; target: PerformanceTarget | null };

function SignIn({ target }: { target: PerformanceTarget }) {
  const refresh = target.tokens.find((token) => token.name === 'refresh_token');
  return (
    <span className={styles.lines}>
      <span>
        <SignInTag target={target} />
      </span>
      {refresh ? (
        <span className={styles.saved} title={`Sign-in version ${refresh.version}`}>
          <span>saved {formatTableDate(refresh.updated_at)}</span>
          {refresh.updated_by && (
            <span className={styles.savedBy}>
              by <Person id={refresh.updated_by_user_id} name={refresh.updated_by} />
            </span>
          )}
        </span>
      ) : null}
    </span>
  );
}

export function VizEnvironmentsPage() {
  useDocumentTitle('Environments · Viz agent');
  const { slug, readOnly } = useProjectContext();
  const client = useQueryClient();
  const query = useMixedPerformanceTargets(slug);
  const worker = useVizWorker(slug);
  const [editing, setEditing] = useState<PerformanceTarget | 'new' | null>(null);
  const [signing, setSigning] = useState<PerformanceTarget | null>(null);
  const off = isPerformanceSwitchedOff(query.error);
  const read = off ? undefined : query.data;
  const manage = !!read?.can_manage && !readOnly;
  const targets = (read?.targets ?? []).filter(
    (target): target is PerformanceTarget => !isPlatformTarget(target) && !target.archived_at,
  );
  const rows: EnvironmentRow[] = targets.map((target) => ({ id: target.id, name: target.name, target }));
  if (worker.data?.recorded_questions)
    rows.unshift({ id: 'recorded', name: 'Recorded answers', target: null });
  const refresh = () => void client.invalidateQueries({ queryKey: vizKeys.setup(slug) });
  const layout = useEnvironmentColumns();
  const columns: Column<EnvironmentRow>[] = [
    {
      id: 'name',
      resizable: false,
      ...layout.name,
      primary: true,
      cell: ({ name, target }) => (
        <div className={styles.lines}>
          <div className={styles.row}>
            <Name text={name} />
            {target?.is_production && <StateTag tone="danger">Production</StateTag>}
          </div>
          {target ? (
            <span className={styles.host} dir="ltr">
              {target.base_url}
            </span>
          ) : (
            <span className={styles.muted}>Saved answers. Nothing is sent.</span>
          )}
        </div>
      ),
    },
    {
      id: 'sign-in',
      resizable: false,
      ...layout.signIn,
      cell: ({ target }) => (target ? <SignIn target={target} /> : 'Not needed'),
    },
    {
      id: 'actions',
      resizable: false,
      ...layout.actions,
      cell: ({ target }, { card }) => {
        if (!target || readOnly) return card ? <span className={styles.muted}>—</span> : null;
        return (
          <Row gap="sm" wrap>
            <Button onPress={() => setEditing(target)} isDisabled={!manage} disabledReason={MANAGER_ONLY}>
              Edit
            </Button>
            <Button
              onPress={() => setSigning(target)}
              isDisabled={!target.can_save_tokens || !read?.encryption_ready}
              disabledReason={
                !read?.encryption_ready
                  ? 'Sign-in storage is not available.'
                  : 'You cannot save tokens for this environment.'
              }
            >
              {target.tokens.length ? 'Replace tokens' : 'Sign in'}
            </Button>
          </Row>
        );
      },
    },
  ];
  if (query.isPending || worker.isPending) return <VizEnvironmentsSkeleton />;
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <PageHeader
        wrap
        title="Environments"
        description="These are the same environments as in Performance. One sign-in works for both."
        actions={
          read && !readOnly ? (
            <Button
              variant="primary"
              icon={<Icon name="plus" size={12} />}
              onPress={() => setEditing('new')}
              isDisabled={!manage}
              disabledReason={MANAGER_ONLY}
            >
              Add environment
            </Button>
          ) : null
        }
      />
      <Stack>
        {off ? (
          <InlineNotice tone="info">
            Performance is switched off. Only recorded answers are available here.
          </InlineNotice>
        ) : null}
        {query.isError && !off ? (
          <ErrorState
            title="Could not load environments"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {worker.isError ? (
          <ErrorState
            title="Could not check for recorded answers"
            error={worker.error}
            onRetry={() => void worker.refetch()}
          />
        ) : null}
        {read && !read.encryption_ready ? (
          <InlineNotice tone="warning">
            Sign-in cannot be saved until an operator sets the encryption key.
          </InlineNotice>
        ) : null}
        <div className={local.layout}>
          {rows.length ? (
            <DataTable
              aria-label="Environments"
              columns={readOnly ? columns.filter((column) => column.id !== 'actions') : columns}
              rows={rows}
              rowKey={(row) => row.id}
              responsive="cards"
              verticalAlign="first-line-center"
              fit="declared"
              columnMenu={false}
              densityLocked
            >
              <DataTable.Footer filterNote={`${rows.length} environment${rows.length === 1 ? '' : 's'}`} />
            </DataTable>
          ) : !worker.isError && (read || off) ? (
            <Card>No environments yet.</Card>
          ) : null}
          {read ? <TokenHelp cookieName={DEFAULT_REFRESH_COOKIE_NAME} /> : null}
        </div>
      </Stack>
      {manage && editing ? (
        <EnvironmentDialog
          key={editing === 'new' ? editing : editing.id}
          slug={slug}
          onClose={() => setEditing(null)}
          target={editing === 'new' ? null : editing}
          targets={targets}
          maxUsersLimit={read?.platform_limits.max_users}
          onSaved={(saved) => {
            setEditing(null);
            refresh();
            if (!saved.sign_in_ready && saved.can_save_tokens && read?.encryption_ready) setSigning(saved);
          }}
        />
      ) : null}
      {signing && !readOnly && read?.encryption_ready ? (
        <SignInDialog
          key={signing.id}
          slug={slug}
          target={signing}
          onClose={() => setSigning(null)}
          onSaved={() => {
            setSigning(null);
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isPerformanceSwitchedOff, type PerformanceTarget } from '@/api/performance';
import { isPlatformTarget, useMixedPerformanceTargets } from '@/api/performancePlatform';
import { useVizWorker, vizKeys } from '@/api/vizAgent';
import {
  DEFAULT_REFRESH_COOKIE_NAME,
  TargetDialog,
} from '@/features/performance/components/new/TargetDialog';
import { SignInTag } from '@/features/performance/components/new/parts';
import { MANAGER_ONLY } from '@/features/performance/components/targets/TargetsTable';
import styles from '@/features/performance/components/targets/targets.module.css';
import { useDocumentTitle } from '@/features/shell/hooks';
import { fullWidth } from '@/features/shell/layout';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { formatTableDate } from '@/lib/dates';
import { textDirAttrs } from '@/lib/text';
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
import { TokenHelp } from './components/SetupHelp';
import { SignInDialog } from './components/environments/SignInDialog';
import local from './components/environments/environments.module.css';
import { VizEnvironmentsSkeleton } from './VizSkeleton';

type EnvironmentRow = { id: string; name: string; target: PerformanceTarget | null };

function SignIn({ target }: { target: PerformanceTarget }) {
  const refresh = target.tokens.find((token) => token.name === 'refresh_token');
  return (
    <span className={styles.lines}>
      <span>
        <SignInTag target={target} />
      </span>
      {refresh ? (
        <span className={styles.muted}>
          v{refresh.version} · Saved {formatTableDate(refresh.updated_at)}
          {refresh.updated_by ? ` by ${refresh.updated_by}` : ''}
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
  const columns: Column<EnvironmentRow>[] = [
    {
      id: 'name',
      resizable: false,
      priority: 1,
      header: 'Name',
      width: 140,
      primary: true,
      cardTitle: true,
      wrap: true,
      cell: ({ name, target }) => (
        <span className={styles.row}>
          <strong {...textDirAttrs(name)}>{name}</strong>
          {target?.is_production ? <StateTag tone="danger">Production</StateTag> : null}
        </span>
      ),
    },
    {
      id: 'address',
      resizable: false,
      priority: 2,
      header: 'Address',
      flex: true,
      minWidth: 150,
      wrap: true,
      cell: ({ target }) =>
        target ? <span className={styles.host}>{target.base_url}</span> : 'Saved answers. Nothing is sent.',
    },
    {
      id: 'sign-in',
      resizable: false,
      priority: 2,
      header: 'Sign-in',
      width: 190,
      wrap: true,
      cell: ({ target }) => (target ? <SignIn target={target} /> : 'Not needed'),
    },
    {
      id: 'actions',
      resizable: false,
      priority: 2,
      header: 'Actions',
      width: 170,
      wrap: true,
      cell: ({ target }) =>
        target && !readOnly ? (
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
        ) : null,
    },
  ];
  if (query.isPending || worker.isPending) return <VizEnvironmentsSkeleton />;
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <PageHeader
        title="Environments"
        description={
          <span className={local.intro}>
            These are the same environments as in Performance. One sign-in works for both.
          </span>
        }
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
            <Card flush footer={`${rows.length} environment${rows.length === 1 ? '' : 's'}`}>
              <DataTable
                aria-label="Environments"
                columns={columns}
                rows={rows}
                rowKey={(row) => row.id}
                responsive="cards"
                minWidth={660}
              />
            </Card>
          ) : !worker.isError && (read || off) ? (
            <Card>No environments yet.</Card>
          ) : null}
          {read ? <TokenHelp cookieName={DEFAULT_REFRESH_COOKIE_NAME} /> : null}
        </div>
      </Stack>
      {manage && editing ? (
        <TargetDialog
          slug={slug}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          target={editing === 'new' ? null : editing}
          targets={targets}
          maxUsersLimit={read?.platform_limits.max_users}
          onSaved={(saved) => {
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

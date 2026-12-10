import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { experimentPath } from '@/features/experiments/paths';
import {
  useApiKeys,
  useCreateApiKey,
  useCreateReadToken,
  useDatasetReadTokens,
  useRevokeApiKey,
  useRevokeReadToken,
} from '@/api/projectSettings';
import type { ApiKey, DatasetReadToken } from '@/api/types';
import { ApiError } from '@/lib/http';
import { useSubmitLock } from '@/lib/pending';
import {
  Button,
  Card,
  type Column,
  ConfirmDialog,
  DataTable,
  Disclosure,
  ErrorState,
  OnOffFlag,
  RelativeTime,
  Stack,
  Tag,
  Text,
  TextField,
  TextLink,
  TwoLine,
  UserName,
  useToast,
} from '@/ui';
import { useAuth } from '../AuthContext';
import { useProjectContext } from '../ProjectContext';
import { EXPERIMENT_DELETED } from './copy';
import { SecretRevealDialog } from '../dialogs';
import styles from './settings.module.css';

type Revocable = { revoked_at?: string | null };

/**
 * Rows of the main table and of the closed group under it, split by `isGrouped`. In each, the active credentials
 * come first and the revoked ones after them, the API's order kept inside each part (§3.3 "On/off state").
 */
function splitRows<T extends Revocable>(rows: T[] | undefined, isGrouped: (row: T) => boolean) {
  const own: T[] = [];
  const grouped: T[] = [];
  const all = rows ?? [];
  for (const row of [...all.filter((r) => !r.revoked_at), ...all.filter((r) => r.revoked_at)])
    (isGrouped(row) ? grouped : own).push(row);
  return { own, grouped };
}

/** The closed group of platform-issued credentials; nothing when the project has none. */
function IssuedGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <Disclosure title={title} summary={`${count} · issued at launch, revoked when the experiment settles`}>
      {children}
    </Disclosure>
  );
}

/** On/off state of a key or token: Active or Revoked in its own column, read at one x on every row (§3.3). */
function statusColumn<R extends Revocable>(): Column<R> {
  return {
    id: 'status',
    header: 'Status',
    type: 'status',
    width: 110,
    priority: 1,
    cell: (r) => <OnOffFlag on={!r.revoked_at} off="revoked" />,
  };
}

/** A revoked credential's row reads quieter than an active one (`rowState` `off`). */
const revokedRow = (r: Revocable) => (r.revoked_at ? ('off' as const) : undefined);

export function ApiKeysTab() {
  const { project, readOnly, isAdmin, canManage } = useProjectContext();
  return (
    <Stack gap="xl">
      <KeysCard projectId={project.id} readOnly={readOnly} canManage={canManage} />
      {isAdmin ? <ReadTokensCard projectId={project.id} readOnly={readOnly} /> : null}
    </Stack>
  );
}

function KeysCard({
  projectId,
  readOnly,
  canManage,
}: {
  projectId: string;
  readOnly: boolean;
  canManage: boolean;
}) {
  const { me } = useAuth();
  const keys = useApiKeys(projectId);
  const create = useCreateApiKey(projectId);
  const lock = useSubmitLock();
  const revoke = useRevokeApiKey(projectId);
  const toast = useToast();
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const { slug } = useProjectContext();
  const { own, grouped } = useMemo(() => splitRows(keys.data, (k) => k.kind === 'experiment'), [keys.data]);
  const columns: Column<ApiKey>[] = [
    {
      id: 'name',
      header: 'Name',
      flex: true,
      minWidth: 140,
      pin: 'start',
      hideable: false,
      priority: 1,
      cell: (k) => (
        <span className={styles.tokenName}>{k.name || 'Unnamed key'}</span>
      ),
    },
    statusColumn<ApiKey>(),
    { id: 'prefix', header: 'Prefix', type: 'id', width: 140, priority: 3, cell: (k) => `${k.prefix}…` },
    {
      id: 'creator',
      header: 'Created by',
      width: 180,
      priority: 2,
      cell: (k) =>
        k.creator ? (
          <UserName id={k.creator.id} name={k.creator.display_name} email={k.creator.email} />
        ) : (
          '—'
        ),
    },
    {
      id: 'created',
      header: 'Created',
      type: 'date',
      width: 130,
      priority: 2,
      cell: (k) => <RelativeTime iso={k.created_at} />,
    },
  ];
  const experimentColumns: Column<ApiKey>[] = [
    columns[0]!,
    columns[1]!,
    {
      id: 'experiment',
      header: 'Experiment',
      flex: true,
      minWidth: 140,
      priority: 1,
      cell: (k) =>
        k.experiment_id && k.experiment_name ? (
          <Link
            data-link="name"
            className={styles.tokenLink}
            to={experimentPath(slug, k.experiment_id)}
            data-testid="key-experiment-link"
          >
            {k.experiment_name}
          </Link>
        ) : (
          <span data-testid="key-experiment-deleted">{EXPERIMENT_DELETED}</span>
        ),
    },
    ...columns.slice(2),
  ];
  const rowActions = (k: ApiKey) =>
    !k.revoked_at && (canManage || k.creator?.id === me.id)
      ? [
          {
            id: 'revoke',
            label: `Revoke ${k.name || 'key'}`,
            icon: 'ban' as const,
            primary: true,
            danger: true,
            onPress: setRevoking,
          },
        ]
      : [];
  return (
    <Card
      as="section"
      aria-labelledby="keys-title"
      data-api-keys
      header={
        <div className={styles.cardHeader}>
          <div>
            <Text variant="md" id="keys-title">
              API keys
            </Text>
            <Text variant="sm">
              Used by the SDK (QYM_API_KEY) to push runs into this project.{' '}
              <TextLink to="/docs/get-started/api-keys">Read the guide</TextLink>
            </Text>
          </div>
        </div>
      }
    >
      <div className={styles.cardBody}>
        {!readOnly ? (
          <form
            className={styles.addBar}
            onSubmit={(e) => {
              e.preventDefault();
              void lock(async () => {
                try {
                  const created = await create.mutateAsync({ name: name.trim() || undefined });
                  setSecret(created.token);
                  setName('');
                } catch (err) {
                  toast.show(
                    err instanceof ApiError ? err.detail || 'Couldn’t create key' : 'Couldn’t create key',
                    { tone: 'error' },
                  );
                }
              });
            }}
          >
            <TextField
              label="Key name"
              placeholder="CI pipeline"
              value={name}
              onChange={setName}
              width={260}
            />
            <Button type="submit" variant="primary" loading={create.isPending}>
              Create key
            </Button>
          </form>
        ) : null}
        {keys.isError ? (
          <ErrorState
            error={keys.error}
            title="Couldn’t load API keys"
            onRetry={() => keys.refetch()}
            compact
          />
        ) : (
          <>
            <DataTable<ApiKey>
              density="regular"
              rowActions={rowActions}
              rowState={revokedRow}
              aria-label="API keys"
              columns={columns}
              rows={own}
              loading={keys.isPending}
              skeletonRows={2}
              rowKey={(k) => k.id}
              storageKey="settings-api-keys"
              empty="No API keys yet"
            />
            <IssuedGroup title="Evaluation Service keys" count={grouped.length}>
              <DataTable<ApiKey>
                density="regular"
                rowActions={rowActions}
                rowState={revokedRow}
                aria-label="Evaluation Service keys"
                columns={experimentColumns}
                rows={grouped}
                rowKey={(k) => k.id}
                storageKey="settings-api-keys-experiment"
                empty="No Evaluation Service keys"
              />
            </IssuedGroup>
          </>
        )}
      </div>
      <SecretRevealDialog
        open={secret !== null}
        onClose={() => setSecret(null)}
        title="API key created"
        noun="API key"
        description="Copy it now; it is shown once. Store it in a secret manager or your .env as QYM_API_KEY."
        secret={secret}
      />
      {revoking ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRevoking(null)}
          title={`Revoke “${revoking.name || revoking.prefix}”?`}
          tone="danger"
          description="Clients using this key stop working immediately."
          confirmLabel="Revoke key"
          onConfirm={async () => {
            try {
              await revoke.mutateAsync(revoking.id);
              toast.show('Key revoked', { tone: 'info' });
            } catch (e) {
              throw new Error(e instanceof ApiError ? e.detail || 'Couldn’t revoke' : String(e));
            }
          }}
        />
      ) : null}
    </Card>
  );
}

function ReadTokensCard({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const { slug } = useProjectContext();
  const tokens = useDatasetReadTokens(projectId, true);
  const create = useCreateReadToken(projectId);
  const lock = useSubmitLock();
  const revoke = useRevokeReadToken(projectId);
  const toast = useToast();
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<DatasetReadToken | null>(null);
  const { own, grouped } = useMemo(
    () => splitRows(tokens.data, (t) => t.kind === 'experiment'),
    [tokens.data],
  );
  const columns: Column<DatasetReadToken>[] = [
    {
      id: 'name',
      header: 'Name',
      flex: true,
      minWidth: 140,
      pin: 'start',
      hideable: false,
      priority: 1,
      cell: (t) =>
        t.kind === 'experiment' ? (
          <TwoLine
            primary={
              <span className={styles.tokenName}>
                {t.name || 'Unnamed token'}
                <Tag kind="data" data-testid="token-kind-chip">
                  Experiment
                </Tag>
              </span>
            }
            secondary={
              t.experiment ? (
                <Link
                  data-link="name"
                  className={styles.tokenLink}
                  to={experimentPath(slug, t.experiment.id)}
                  data-testid="token-experiment-link"
                >
                  Experiment · {t.experiment.name}
                </Link>
              ) : (
                <span data-testid="token-experiment-deleted">{EXPERIMENT_DELETED}</span>
              )
            }
          />
        ) : (
          <span className={styles.tokenName}>{t.name || 'Unnamed token'}</span>
        ),
    },
    statusColumn<DatasetReadToken>(),
    {
      id: 'prefix',
      header: 'Prefix',
      type: 'id',
      width: 140,
      priority: 3,
      cell: (t) => (t.prefix ? `${t.prefix}…` : '—'),
    },
    {
      id: 'creator',
      header: 'Created by',
      width: 180,
      priority: 2,
      cell: (t) =>
        t.creator ? (
          <UserName id={t.creator.id} name={t.creator.display_name} email={t.creator.email} />
        ) : (
          '—'
        ),
    },
    {
      id: 'created',
      header: 'Created',
      type: 'date',
      width: 130,
      priority: 2,
      cell: (t) => <RelativeTime iso={t.created_at} />,
    },
  ];
  const rowActions = (t: DatasetReadToken) =>
    !t.revoked_at
      ? [
          {
            id: 'revoke',
            label: `Revoke ${t.name || 'token'}`,
            icon: 'ban' as const,
            primary: true,
            danger: true,
            onPress: setRevoking,
          },
        ]
      : [];
  return (
    <Card
      as="section"
      aria-labelledby="tokens-title"
      data-read-tokens
      header={
        <div className={styles.cardHeader}>
          <div>
            <Text variant="md" id="tokens-title">
              Dataset read tokens
            </Text>
            <Text variant="sm">
              Admin-issued; lets a service read private test sets (QYM_DATASET_READ_TOKEN). Experiment tokens
              are issued at launch and revoked when the experiment settles.
            </Text>
          </div>
        </div>
      }
    >
      <div className={styles.cardBody}>
        {!readOnly ? (
          <form
            className={styles.addBar}
            onSubmit={(e) => {
              e.preventDefault();
              void lock(async () => {
                try {
                  const created = await create.mutateAsync({ name: name.trim() || undefined });
                  setSecret(created.token);
                  setName('');
                } catch (err) {
                  toast.show(
                    err instanceof ApiError ? err.detail || 'Couldn’t create token' : 'Couldn’t create token',
                    { tone: 'error' },
                  );
                }
              });
            }}
          >
            <TextField
              label="Token name"
              placeholder="Eval service"
              value={name}
              onChange={setName}
              width={260}
            />
            <Button type="submit" variant="primary" loading={create.isPending}>
              Create token
            </Button>
          </form>
        ) : null}
        {tokens.isError ? (
          <ErrorState
            error={tokens.error}
            title="Couldn’t load tokens"
            onRetry={() => tokens.refetch()}
            compact
          />
        ) : (
          <>
            <DataTable<DatasetReadToken>
              density="regular"
              rowActions={rowActions}
              rowState={revokedRow}
              aria-label="Dataset read tokens"
              columns={columns}
              rows={own}
              loading={tokens.isPending}
              skeletonRows={2}
              rowKey={(t) => t.id}
              empty="No read tokens"
            />
            <IssuedGroup title="Experiment tokens" count={grouped.length}>
              <DataTable<DatasetReadToken>
                density="regular"
                rowActions={rowActions}
                rowState={revokedRow}
                aria-label="Experiment tokens"
                columns={columns}
                rows={grouped}
                rowKey={(t) => t.id}
                empty="No experiment tokens"
              />
            </IssuedGroup>
          </>
        )}
      </div>
      <SecretRevealDialog
        open={secret !== null}
        onClose={() => setSecret(null)}
        title="Read token created"
        noun="Dataset read token"
        description="Copy it now; it is shown once. Set it on the Evaluation Service as QYM_DATASET_READ_TOKEN. It can read every dataset in this project, private test sets included."
        secret={secret}
      />
      {revoking ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRevoking(null)}
          title={`Revoke “${revoking.name || 'this token'}”?`}
          tone="danger"
          description={
            revoking.kind === 'experiment'
              ? 'Jobs of this experiment that have not read their dataset yet will fail until you retry them; the retry issues a new token.'
              : 'Services using this token lose access to private datasets.'
          }
          confirmLabel="Revoke token"
          onConfirm={async () => {
            try {
              await revoke.mutateAsync(revoking.id);
              toast.show('Token revoked', { tone: 'info' });
            } catch (e) {
              throw new Error(e instanceof ApiError ? e.detail || 'Couldn’t revoke' : String(e));
            }
          }}
        />
      ) : null}
    </Card>
  );
}

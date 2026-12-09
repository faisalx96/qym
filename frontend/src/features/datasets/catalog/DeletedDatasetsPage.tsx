/** /projects/:slug/datasets?view=deleted — restore soft-deleted datasets (brief 07 §2.12). */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDatasetCatalog, useRestoreDataset, type Dataset } from '@/api/datasets';
import { actionErrorMessage } from '@/lib/http';
import { useLastCount } from '@/lib/lastCount';
import { tableLoading, useDelayedPending } from '@/lib/pending';
import { readOnlyReason, useDocumentTitle, useProjectContext } from '@/features/shell';
import { constrained } from '@/features/shell/layout';
import {
  DataTable,
  EmptyState,
  IconButton,
  PageHeader,
  RelativeTime,
  SkeletonFrame,
  Tag,
  Text,
  Tooltip,
  useToast,
} from '@/ui';
import { UserPill } from '../components/UserPill';
import { datasetPath } from '../lib/route';
import { RESTORE_RULE } from '../lib/versions';

const EMPTY_TITLE = 'No deleted datasets';
const EMPTY_BODY = 'Datasets you delete appear here and can be restored.';

export function DeletedDatasetsPage() {
  const projectContext = useProjectContext();
  const { slug, project, readOnly } = projectContext;
  useDocumentTitle(`${project.name} · Deleted datasets`);
  const query = useDatasetCatalog(slug, true);
  const showSkeleton = useDelayedPending(query.isPending);
  // The count of the last visit: that many skeleton rows, or (none, or never visited: a deleted list is usually empty)
  // the empty state's box held invisible, so the frame keeps its height when the answer arrives.
  const lastCount = useLastCount('datasets-deleted', slug, query.data?.datasets.length);
  const expectEmpty = query.isPending && !lastCount;
  const restore = useRestoreDataset(slug);
  const toast = useToast();
  const navigate = useNavigate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const canRestore = Boolean(query.data?.permissions.can_manage) && !readOnly;

  async function onRestore(d: Dataset) {
    setBusyId(d.id);
    try {
      const r = await restore.mutateAsync(d.id);
      toast.show(`"${r.dataset.name}" restored`, { tone: 'success' });
      navigate(datasetPath(slug, r.dataset.slug));
    } catch (e) {
      toast.show(actionErrorMessage('restore the dataset', e), { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  const rows = query.data?.datasets ?? [];
  return (
    <div className={constrained} data-deleted-datasets>
      <PageHeader
        title="Deleted datasets"
        description="Deleted datasets keep their versions, items and history until a project manager restores them."
      />
      <DataTable<Dataset>
        aria-label="Deleted datasets"
        storageKey="datasets.deleted.v2"
        density="regular"
        rows={rows}
        rowKey={(d) => d.id}
        loading={expectEmpty ? false : tableLoading(query.isPending, showSkeleton)}
        skeletonRows={lastCount || undefined}
        error={query.isError ? query.error : undefined}
        errorTitle="Couldn’t load deleted datasets"
        onRetry={() => void query.refetch()}
        empty={
          query.data ? (
            <EmptyState title={EMPTY_TITLE} body={EMPTY_BODY} />
          ) : expectEmpty ? (
            <SkeletonFrame label="Loading deleted datasets" style={{ visibility: 'hidden' }}>
              <EmptyState title={EMPTY_TITLE} body={EMPTY_BODY} />
            </SkeletonFrame>
          ) : undefined
        }
        columns={[
          {
            id: 'name',
            header: 'Dataset',
            flex: true,
            minWidth: 220,
            pin: 'start',
            hideable: false,
            priority: 1,
            cell: (d) => (
              <span>
                <Text as="span" variant="md" weight={600}>
                  {d.name}
                </Text>{' '}
                <Tag kind="data">{d.original_slug ?? d.slug}</Tag>
              </span>
            ),
          },
          {
            id: 'deleted_at',
            header: 'Deleted',
            type: 'date',
            width: 130,
            priority: 2,
            cell: (d) => <RelativeTime iso={d.deleted_at} />,
          },
          {
            id: 'deleted_by',
            header: 'Deleted by',
            width: 180,
            priority: 2,
            cell: (d) => <UserPill user={d.deleted_by} />,
          },
          {
            id: 'latest',
            header: 'Latest version',
            type: 'id',
            width: 150,
            priority: 3,
            cell: (d) => (d.latest_version ? `${d.latest_version.version} ${d.latest_version.status}` : '—'),
          },
          {
            id: 'restore',
            header: 'Restore',
            type: 'actions',
            hideLabel: true,
            width: 110,
            hideable: false,
            cell: (d) =>
              canRestore ? (
                <Tooltip content={`Restore ${d.name}`}>
                  <IconButton
                    tile
                    icon="retry"
                    label={`Restore ${d.name}`}
                    isDisabled={busyId === d.id}
                    onPress={() => void onRestore(d)}
                    data-testid={`restore-${d.slug}`}
                  />
                </Tooltip>
              ) : (
                <Tooltip content={readOnly ? readOnlyReason(projectContext) : RESTORE_RULE}>
                  <IconButton
                    tile
                    icon="retry"
                    label="Restore"
                    aria-disabled="true"
                    data-disabled-reason=""
                    onPress={() =>
                      toast.show(readOnly ? readOnlyReason(projectContext) : RESTORE_RULE, { tone: 'info' })
                    }
                  />
                </Tooltip>
              ),
          },
        ]}
      >
        <DataTable.Footer
          pagination={{
            total: rows.length,
            page: 1,
            pageSize: Math.max(1, rows.length),
            noun: 'deleted datasets',
            onPageChange: () => {},
          }}
        />
      </DataTable>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useLlmConnectionAction, useLlmConnections } from '@/api/projectSettings';
import type { LlmConnection } from '@/api/types';
import { ApiError, actionErrorMessage } from '@/lib/http';
import {
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Icon,
  Stack,
  Tag,
  useToast,
  type Column,
  type RowAction,
} from '@/ui';
import { useProjectContext } from '../ProjectContext';
import { ProjectConnectionForm } from './ConnectionForm';
import { LLM_CONNECTIONS_DESCRIPTION } from './copy';
import styles from './settings.module.css';
import { SettingsCard } from './SettingsCard';

export function LlmConnectionsTab() {
  const { project, readOnly, canManage } = useProjectContext();
  const list = useLlmConnections(project.id);
  const action = useLlmConnectionAction(project.id);
  const toast = useToast();
  const [editing, setEditing] = useState<LlmConnection | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [deleting, setDeleting] = useState<LlmConnection | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const canEdit = canManage && !readOnly;
  // The form replaces the Add button; keep keyboard focus on a live control when it closes.
  const addRef = useRef<HTMLDivElement>(null);
  const formWasOpen = useRef(false);
  useEffect(() => {
    if (formWasOpen.current && !showForm) {
      // no browser scroll on focus: the button comes into view at the nearest edge only
      const add = addRef.current?.querySelector('button');
      add?.focus({ preventScroll: true });
      add?.scrollIntoView?.({ block: 'nearest' });
    }
    formWasOpen.current = showForm;
  }, [showForm]);

  async function test(c: LlmConnection) {
    setTesting(c.id);
    try {
      const r = (await action.mutateAsync({ id: c.id, action: 'test' })) as { model?: string };
      toast.show(`“${c.name}” connected · ${r.model ?? c.llm_model}`, { tone: 'success' });
    } catch (e) {
      toast.show(actionErrorMessage('test the connection', e), {
        tone: 'error',
        timeout: 8000,
      });
    } finally {
      setTesting(null);
    }
  }

  const columns: Column<LlmConnection>[] = [
    {
      id: 'name',
      header: 'Name',
      flex: true,
      minWidth: 160,
      pin: 'start',
      hideable: false,
      priority: 1,
      cell: (c) => (
        <span className={styles.inlineActions}>
          <span>{c.name}</span>
          {c.is_default ? <Tag kind="accent">default</Tag> : null}
          {!c.available_for_experiments ? <Tag>analysis only</Tag> : null}
        </span>
      ),
    },
    { id: 'model', header: 'Model', type: 'id', width: 160, priority: 1, cell: (c) => c.llm_model },
    { id: 'endpoint', header: 'Endpoint', type: 'id', width: 240, priority: 2, cell: (c) => c.llm_base_url },
    {
      id: 'key',
      header: 'Key',
      type: 'id',
      width: 110,
      priority: 3,
      cell: (c) => (c.llm_api_key_set ? c.llm_api_key_hint || '••••' : '—'),
    },
  ];

  const rowActions = (c: LlmConnection): RowAction<LlmConnection>[] => [
    {
      id: 'test',
      label: testing === c.id ? `Testing ${c.name}` : `Test ${c.name}`,
      icon: 'play',
      primary: true,
      disabled: testing === c.id,
      onPress: test,
    },
    ...(canEdit
      ? [
          {
            id: 'edit',
            label: `Edit ${c.name}`,
            icon: 'edit',
            primary: true,
            onPress: () => {
              setEditing(c);
              setShowForm(true);
            },
          },
          // every action is a direct icon: a ⋯ menu that held only Delete hid the one action it had (round 10)
          ...(!c.is_default
            ? [
                {
                  id: 'set-default',
                  label: `Set ${c.name} as default`,
                  icon: 'star',
                  primary: true,
                  onPress: () =>
                    action
                      .mutateAsync({ id: c.id, action: 'set-default' })
                      .then(() => toast.show('Default connection updated', { tone: 'success' }))
                      .catch((e) =>
                        toast.show(
                          e instanceof ApiError
                            ? e.detail || 'Couldn’t set the default'
                            : 'Couldn’t set the default',
                          { tone: 'error' },
                        ),
                      ),
                },
              ]
            : []),
          {
            id: 'delete',
            label: `Delete ${c.name}`,
            icon: 'trash',
            primary: true,
            danger: true,
            onPress: () => setDeleting(c),
          },
        ]
      : []),
  ];

  return (
    <Stack gap="lg">
      <SettingsCard
        title="LLM connections"
        description={LLM_CONNECTIONS_DESCRIPTION}
        action={
          canEdit && !showForm ? (
            <div ref={addRef}>
              <Button
                variant="primary"
                icon={<Icon name="plus" size={12} />}
                onPress={() => {
                  setEditing(null);
                  setShowForm(true);
                }}
              >
                Add connection
              </Button>
            </div>
          ) : undefined
        }
        data-llm-connections
      >
        {list.isError ? (
          <ErrorState
            error={list.error}
            title="Couldn’t load connections"
            onRetry={() => list.refetch()}
            compact
          />
        ) : (
          <DataTable<LlmConnection>
            density="regular"
            rowActions={rowActions}
            aria-label="LLM connections"
            columns={columns}
            rows={list.data ?? []}
            loading={list.isPending}
            skeletonRows={2}
            rowKey={(c) => c.id}
            storageKey="settings-llm"
            empty={
              <EmptyState
                compact
                title="No LLM connections yet"
                body="Add one to run auto-analysis and experiments."
              />
            }
          />
        )}
      </SettingsCard>
      {canEdit && showForm ? (
        <ProjectConnectionForm
          key={editing?.id ?? 'new'}
          initial={editing}
          onClose={() => setShowForm(false)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          title={`Delete “${deleting.name}”?`}
          requireText={deleting.name}
          inputLabel={`Type ${deleting.name} to confirm`}
          tone="danger"
          description="Analyses and experiments configured with this connection will need another one."
          confirmLabel="Delete connection"
          onConfirm={async () => {
            try {
              await action.mutateAsync({ id: deleting.id, action: 'delete' });
              toast.show('Connection deleted', { tone: 'info' });
            } catch (e) {
              throw new Error(actionErrorMessage('delete the connection', e));
            }
          }}
        />
      ) : null}
    </Stack>
  );
}

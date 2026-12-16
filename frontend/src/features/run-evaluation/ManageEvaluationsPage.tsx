/**
 * Manage evaluations: the eval team's list of ready-made evaluations (project managers). Each one is an environment,
 * an evaluation preset, a dataset, a locked call limit and the few settings people may change. Every launch from
 * Run an evaluation, by anyone, is listed under it.
 */
import { useState } from 'react';
import { errorMessage } from '@/api/evalCommon';
import { useDeleteLaunchPreset, useLaunches, useLaunchPresets, type LaunchPreset } from '@/api/launchPresets';
import { projectPath } from '@/app/routes';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { useDocumentTitle } from '@/features/shell/hooks';
import { constrained } from '@/features/shell/layout';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Icon,
  KeyValueGrid,
  LinkButton,
  PageHeader,
  Section,
  Skeleton,
  Tag,
  useToast,
} from '@/ui';
import { LaunchCard } from './LaunchCard';
import { PresetEditorDialog } from './PresetEditorDialog';
import styles from './RunEvaluation.module.css';

const DESCRIPTION =
  'Ready-made evaluations for people outside the eval team. Each one runs an environment’s preset; people change only the settings you list.';

function sourceText(preset: LaunchPreset): string {
  const name = preset.config_preset_name ?? 'Preset';
  const kind = preset.config_preset_kind === 'official' ? ' (default preset)' : '';
  const version = preset.config_preset_version ? `version ${preset.config_preset_version}` : 'latest version';
  return `${name}${kind}, ${version}`;
}

export function ManageEvaluationsPage() {
  useDocumentTitle('Manage evaluations');
  const { project, slug, canManage, readOnly } = useProjectContext();
  const list = useLaunchPresets(project.id);
  const everyone = useLaunches(canManage ? project.id : undefined, null, { limit: 20, everyone: true });
  const remove = useDeleteLaunchPreset(project.id);
  const toast = useToast();
  const [editing, setEditing] = useState<LaunchPreset | 'new' | null>(null);
  const [deleting, setDeleting] = useState<LaunchPreset | null>(null);

  const back = (
    <LinkButton to={projectPath(slug, 'run-evaluation')} variant="neutral">
      Open Run an evaluation
    </LinkButton>
  );
  if (!canManage) {
    return (
      <div className={`${constrained} ${styles.page}`}>
        <PageHeader title="Manage evaluations" description={DESCRIPTION} />
        <EmptyState
          icon={<Icon name="shield" size={20} />}
          title="Only project managers can manage evaluations"
          body="You can still run the evaluations the eval team prepared."
          action={back}
        />
      </div>
    );
  }

  const add = (
    <Button
      variant="primary"
      icon={<Icon name="plus" size={12} />}
      onPress={() => setEditing('new')}
      isDisabled={readOnly}
      disabledReason="This project cannot be changed."
    >
      New evaluation
    </Button>
  );
  const presets = list.data?.presets ?? [];

  return (
    <div className={`${constrained} ${styles.page}`}>
      <PageHeader
        title="Manage evaluations"
        description={DESCRIPTION}
        actions={
          <>
            {back}
            {add}
          </>
        }
      />
      {list.isError ? (
        <ErrorState
          error={list.error}
          title="Couldn’t load the evaluations"
          onRetry={() => void list.refetch()}
        />
      ) : list.isPending ? (
        <Skeleton kind="cards" count={2} label="Loading the evaluations" />
      ) : presets.length === 0 ? (
        <EmptyState
          icon={<Icon name="play" size={20} />}
          title="No evaluations yet"
          body="Create one: pick an environment and one of its presets, then list the settings people may change."
          action={add}
        />
      ) : (
        <ul className={styles.manageList} aria-label="Evaluations">
          {presets.map((preset) => (
            <li key={preset.id}>
              <Card
                as="article"
                header={
                  <div className={styles.manageHead}>
                    <span className={styles.choiceName}>{preset.name}</span>
                    {preset.enabled ? null : <Tag tone="meta">Hidden</Tag>}
                    <span className={styles.manageActions}>
                      <Button
                        variant="neutral"
                        size="sm"
                        onPress={() => setEditing(preset)}
                        isDisabled={readOnly}
                        disabledReason="This project cannot be changed."
                      >
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        onPress={() => setDeleting(preset)}
                        isDisabled={readOnly}
                        disabledReason="This project cannot be changed."
                      >
                        Delete
                      </Button>
                    </span>
                  </div>
                }
              >
                {preset.description ? <p className={styles.choiceText}>{preset.description}</p> : null}
                <KeyValueGrid
                  columns={2}
                  dense
                  items={[
                    { key: 'env', label: 'Environment', value: preset.environment_name ?? 'Deleted' },
                    { key: 'source', label: 'Starts from', value: sourceText(preset) },
                    {
                      key: 'dataset',
                      label: 'Dataset',
                      value: preset.dataset
                        ? `${preset.dataset}${preset.dataset_version ? ` (${preset.dataset_version})` : ''}`
                        : 'The preset’s dataset',
                    },
                    {
                      key: 'limit',
                      label: 'Calls at once',
                      value: preset.max_concurrency ? String(preset.max_concurrency) : 'The preset’s value',
                    },
                    {
                      key: 'fields',
                      label: 'People may change',
                      value: preset.fields.length ? preset.fields.map((f) => f.label).join(', ') : 'Nothing',
                    },
                    {
                      key: 'metrics',
                      label: 'Summary',
                      value: preset.summary_metrics.length
                        ? preset.summary_metrics.map((m) => m.label || m.name).join(', ')
                        : 'Every metric',
                    },
                  ]}
                />
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Section title="Recent runs by everyone" level="lg" className={styles.recent}>
        {everyone.isError ? (
          <ErrorState
            error={everyone.error}
            compact
            title="Couldn’t load the runs"
            onRetry={() => void everyone.refetch()}
          />
        ) : everyone.isPending ? (
          <Skeleton kind="rows" rows={2} label="Loading the runs" />
        ) : (everyone.data?.launches ?? []).length ? (
          <div className={styles.launches}>
            {(everyone.data?.launches ?? []).map((launch) => (
              <LaunchCard key={launch.id} launch={launch} slug={slug} showName />
            ))}
          </div>
        ) : (
          <p className={styles.help}>No one has run an evaluation from this page yet.</p>
        )}
      </Section>

      {editing ? (
        <PresetEditorDialog
          projectId={project.id}
          preset={editing === 'new' ? null : editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={deleting ? `Delete “${deleting.name}”?` : 'Delete the evaluation?'}
        description="People can no longer run it. The runs it started stay in Runs and Experiments."
        confirmLabel="Delete evaluation"
        tone="danger"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync(deleting.id);
            toast.show(`“${deleting.name}” deleted.`, { tone: 'success' });
            setDeleting(null);
          } catch (error) {
            toast.show(errorMessage(error), { tone: 'error' });
          }
        }}
      />
    </div>
  );
}

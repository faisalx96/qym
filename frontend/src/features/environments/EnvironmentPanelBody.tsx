/**
 * Everything about one environment: Status, Schema, Tasks, LLM model groups, Presets, Ranking, Policies,
 * Connection and the Delete / Save footer. The only host is the environment page (one route for the
 * Experiments and the Project settings entries).
 */
import { useState } from 'react';
import { useProjectContext } from '@/features/shell';
import { environmentsPath } from '@/features/experiments/paths';
import { ErrorState } from '@/ui';
import styles from './EnvironmentPage.module.css';
import { SchemaSection, SlotsSection, StatusSection, TasksSection } from './EnvironmentSections';
import { PresetsSection } from './PresetsSection';
import { SettingsForm } from './SettingsForm';
import { EnvironmentBodySkeleton } from './EnvironmentSkeletons';
import { useEnvironmentRecord } from './useEnvironmentRecord';

export interface EnvironmentPanelBodyProps {
  environmentId: string;
  onDeleted?: () => void;
}

export function EnvironmentPanelBody({ environmentId, onDeleted }: EnvironmentPanelBodyProps) {
  const { project, slug, canManage, readOnly } = useProjectContext();
  const { query, env } = useEnvironmentRecord(project.id, environmentId);
  const [slotsOpen, setSlotsOpen] = useState(false);
  const canEdit = canManage && !readOnly;

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title="Couldn’t load the environment"
        notFoundTitle="Environment not found"
        notFoundMessage="This environment does not exist in this project, or it was deleted."
        parent={{ to: environmentsPath(slug), label: 'Environments' }}
        onRetry={() => void query.refetch()}
      />
    );
  }
  // The record from a cached environments list draws the real sections at once; only a cold load shows the frame.
  if (!env) return <EnvironmentBodySkeleton canEdit={canEdit} />;

  return (
    <div className={styles.body} data-env-body={env.id} data-part="env-page">
      <StatusSection projectId={project.id} env={env} canEdit={canEdit} />
      <SchemaSection
        projectId={project.id}
        env={env}
        canEdit={canEdit}
        onNeedsGrouping={() => setSlotsOpen(true)}
      />
      <TasksSection projectId={project.id} env={env} />
      <SlotsSection
        projectId={project.id}
        env={env}
        canEdit={canEdit}
        dialogOpen={slotsOpen}
        onDialogOpenChange={setSlotsOpen}
      />
      <PresetsSection projectId={project.id} slug={slug} env={env} canEdit={canEdit} />
      <SettingsForm
        key={env.id}
        projectId={project.id}
        env={env}
        canEdit={canEdit}
        onDeleted={() => onDeleted?.()}
      />
    </div>
  );
}

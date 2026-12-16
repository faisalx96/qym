/**
 * Run an evaluation: the page for people outside the eval team. Pick one of the evaluations the eval team prepared,
 * change only the settings it allows, press Run. The page then shows the place in the queue, plain errors and, when
 * the run is done, a short summary per metric. A second click while the same run waits or runs shows that run.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLaunchDatasets } from '@/api/launch';
import { errorMessage } from '@/api/evalCommon';
import {
  useLaunches,
  useLaunchPreset,
  useLaunchPresets,
  useRunLaunchPreset,
  type Launch,
  type LaunchPreset,
} from '@/api/launchPresets';
import { projectPath } from '@/app/routes';
import { readOnlyReason, useProjectContext } from '@/features/shell/ProjectContext';
import { useDocumentTitle } from '@/features/shell/hooks';
import { constrained } from '@/features/shell/layout';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Icon,
  InlineNotice,
  LinkButton,
  PageHeader,
  Section,
  Skeleton,
  useToast,
} from '@/ui';
import { FieldInput } from './FieldInput';
import { LaunchCard } from './LaunchCard';
import { fieldErrors, initialValues, isActive, valuesPayload, type FormValues } from './lib';
import styles from './RunEvaluation.module.css';

const DESCRIPTION =
  'Pick an evaluation the eval team prepared, change the settings it allows, and press Run. Results show here when it finishes.';

export function RunEvaluationPage() {
  useDocumentTitle('Run an evaluation');
  const { project, slug, canManage, readOnly, archived, viewer } = useProjectContext();
  const list = useLaunchPresets(project.id);
  const [params, setParams] = useSearchParams();
  const presets = useMemo(() => (list.data?.presets ?? []).filter((p) => p.enabled), [list.data]);
  const picked = params.get('evaluation');
  const selectedId = presets.some((p) => p.id === picked) ? picked : (presets[0]?.id ?? null);
  const select = (id: string) => setParams({ evaluation: id }, { replace: true });

  const manage = canManage ? (
    <LinkButton
      to={projectPath(slug, 'run-evaluation/manage')}
      variant="neutral"
      icon={<Icon name="settings" size={12} />}
    >
      Manage evaluations
    </LinkButton>
  ) : null;

  return (
    <div className={`${constrained} ${styles.page}`}>
      <PageHeader title="Run an evaluation" description={DESCRIPTION} actions={manage} />
      {list.isError ? (
        <ErrorState
          error={list.error}
          title="Couldn’t load the evaluations"
          onRetry={() => void list.refetch()}
        />
      ) : list.isPending ? (
        <Skeleton kind="cards" count={3} label="Loading the evaluations" />
      ) : presets.length === 0 ? (
        <EmptyState
          icon={<Icon name="play" size={20} />}
          title="No evaluations to run yet"
          body={
            canManage
              ? 'Prepare one in Manage evaluations: pick an environment and its preset, then choose what people may change.'
              : 'The eval team has not prepared an evaluation for this project yet.'
          }
          action={manage}
        />
      ) : (
        <div className={styles.layout}>
          <Section title="1. Pick an evaluation" level="lg">
            <ul className={styles.choices} aria-label="Evaluations">
              {presets.map((preset) => (
                <li key={preset.id}>
                  <Card
                    onPress={() => select(preset.id)}
                    isSelected={preset.id === selectedId}
                    className={styles.choice}
                    aria-label={preset.name}
                  >
                    <span className={styles.choiceBody}>
                      <span className={styles.choiceName}>{preset.name}</span>
                      {preset.description ? (
                        <span className={styles.choiceText}>{preset.description}</span>
                      ) : null}
                    </span>
                  </Card>
                </li>
              ))}
            </ul>
          </Section>
          {selectedId ? (
            <RunForm
              key={selectedId}
              projectId={project.id}
              slug={slug}
              presetId={selectedId}
              lockedReason={readOnly ? readOnlyReason({ archived, viewer }) : null}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

interface RunFormProps {
  projectId: string;
  slug: string;
  presetId: string;
  lockedReason: string | null;
}

function RunForm({ projectId, slug, presetId, lockedReason }: RunFormProps) {
  const preset = useLaunchPreset(projectId, presetId);
  const launches = useLaunches(projectId, presetId, { limit: 5 });
  const hasDatasetField = Boolean(preset.data?.fields.some((f) => f.type === 'dataset'));
  const datasets = useLaunchDatasets(hasDatasetField ? projectId : undefined);
  const run = useRunLaunchPreset(projectId);
  const toast = useToast();
  // What the user typed, over the server's starting values: a later re-read never loses an edit.
  const [edits, setEdits] = useState<FormValues>({});
  const [notice, setNotice] = useState<string | null>(null);
  const values = useMemo<FormValues>(
    () => ({ ...initialValues(preset.data?.fields ?? [], preset.data?.defaults), ...edits }),
    [preset.data, edits],
  );

  if (preset.isError)
    return (
      <ErrorState
        error={preset.error}
        title="Couldn’t load this evaluation"
        onRetry={() => void preset.refetch()}
      />
    );
  if (!preset.data) return <Skeleton kind="lines" rows={4} label="Loading the evaluation" />;
  const data: LaunchPreset = preset.data;
  const errors = run.isError ? fieldErrors(run.error) : { byField: {}, other: [] };
  const rows: Launch[] = launches.data?.launches ?? [];
  const active = rows.find(isActive);

  const submit = () => {
    setNotice(null);
    run.mutate(
      { presetId, values: valuesPayload(data.fields, values) },
      {
        onSuccess: (result) => {
          if (result.existing) {
            setNotice('This evaluation is already waiting or running for you. Its progress is below.');
          } else {
            toast.show(`“${data.name}” started.`, { tone: 'success' });
          }
        },
      },
    );
  };

  const runLabel = active ? 'Already running' : 'Run';
  return (
    <>
      <Section title="2. Check the settings" description={data.description || undefined} level="lg">
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {data.fields.length ? (
            data.fields.map((field) => (
              <FieldInput
                key={field.pointer}
                field={field}
                value={values[field.pointer] ?? null}
                onChange={(next) => setEdits((prev) => ({ ...prev, [field.pointer]: next }))}
                error={errors.byField[field.pointer]}
                datasets={datasets.data}
                isDisabled={run.isPending}
              />
            ))
          ) : (
            <p className={styles.help}>This evaluation has nothing to change. Press Run to start it.</p>
          )}
          {run.isError ? (
            <InlineNotice tone="danger" lead="It did not start.">
              {errorMessage(run.error)}
              {errors.other.length ? ` ${errors.other.join(' ')}` : ''}
            </InlineNotice>
          ) : null}
          {notice ? <InlineNotice tone="info">{notice}</InlineNotice> : null}
          <div className={styles.actions}>
            <Button
              type="submit"
              variant="primary"
              icon={<Icon name="play" size={12} />}
              loading={run.isPending}
              isDisabled={Boolean(lockedReason) || Boolean(active) || run.isPending}
              disabledReason={
                lockedReason ??
                (active ? 'Your run of this evaluation is still waiting or running.' : undefined)
              }
            >
              {runLabel}
            </Button>
          </div>
        </form>
      </Section>
      <Section title="3. Your runs of this evaluation" level="lg">
        {launches.isError ? (
          <ErrorState
            error={launches.error}
            compact
            title="Couldn’t load your runs"
            onRetry={() => void launches.refetch()}
          />
        ) : launches.isPending ? (
          <Skeleton kind="rows" rows={2} label="Loading your runs" />
        ) : rows.length ? (
          <div className={styles.launches}>
            {rows.map((launch) => (
              <LaunchCard key={launch.id} launch={launch} slug={slug} fields={data.fields} />
            ))}
          </div>
        ) : (
          <p className={styles.help}>You have not run this evaluation yet.</p>
        )}
      </Section>
    </>
  );
}

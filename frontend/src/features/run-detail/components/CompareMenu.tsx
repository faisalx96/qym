/**
 * Round 27 (D5b, the owner's choice "All three entries"): the run header's Compare button, between Bookmark and
 * Actions. It opens a menu with three entries, each with a second line that says what it opens:
 *   With the reference run  one click to the compare page, the reference run as the baseline (no dialog)
 *   Passes of this run      the pass picker (PassPicker)
 *   Other runs              the run picker (RunPicker)
 * An entry that cannot apply stays in the menu, disabled, and its second line is the reason (said once).
 * React Aria gives the menu its keys (arrows, typeahead, Escape) and returns focus to the button.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRunsPage } from '@/api/dashboard';
import { projectPath } from '@/app/routes';
import { ActionTile, Button, DropdownMenu, Icon, type IconName, type MenuItemSpec } from '@/ui';
import { compareEntries, referenceCompareUrl, type CompareEntryId } from '../lib/compareMenu';
import { pickReferenceRun } from '../lib/runActions';
import { useRunPage } from '../RunContext';
import type { Run } from '../types';
import { PassPicker } from './PassPicker';
import { RunPicker } from './RunPicker';

/** The dataset filter value the runs list uses (name, or name␟version). */
export function datasetValue(run: Pick<Run, 'dataset_name' | 'dataset_version'>): string {
  const name = run.dataset_name ?? '';
  return name && run.dataset_version ? `${name}␟${run.dataset_version}` : name;
}

/** "end_to_end on Test Set" (the dataset alone, or the task alone, when the other is absent). */
export function scopeWords(run: Pick<Run, 'task_name' | 'dataset_name'>): string {
  return [run.task_name, run.dataset_name].filter(Boolean).join(' on ') || 'this project';
}

const ICONS: Record<CompareEntryId, IconName> = {
  'cmp-reference': 'star',
  'cmp-passes': 'split',
  'cmp-runs': 'list',
};

/**
 * The runs of the same task and dataset (the reference rule, C034, and the "Other runs" count), and, only when there
 * is none, the count of the project's other runs. Both are the runs list query: the server lists only runs the viewer
 * can read.
 */
function useCompareScope(run: Run, slug: string) {
  const dataset = datasetValue(run);
  const hasTask = !!run.task_name;
  const same = useRunsPage(
    {
      project_slug: slug,
      filters: { tasks: hasTask ? [run.task_name!] : [], ...(dataset ? { datasets: [dataset] } : {}) },
      limit: 50,
    },
    { enabled: !!slug && hasTask, keepPrevious: false },
  );
  const rows = same.data?.rows ?? [];
  const otherRuns = same.data
    ? Math.max(0, same.data.total_runs - (rows.some((r) => r.run_id === run.run_id) ? 1 : 0))
    : 0;
  const needProject = !!slug && (!hasTask || (!!same.data && otherRuns === 0));
  const project = useRunsPage(
    { project_slug: slug, filters: {}, limit: 1 },
    { enabled: needProject, keepPrevious: false },
  );
  const projectRuns = needProject
    ? project.data
      ? Math.max(0, project.data.total_runs - 1)
      : null
    : otherRuns > 0
      ? otherRuns
      : null;
  return {
    reference: pickReferenceRun(rows, run),
    loading: hasTask && same.isLoading,
    hasTask,
    otherRuns,
    projectRuns,
    dataset,
  };
}

export function CompareMenu({ run, slug }: { run: Run; slug: string }) {
  const navigate = useNavigate();
  const { model, api } = useRunPage();
  const [picker, setPicker] = useState<'passes' | 'runs' | null>(null);
  const scope = useCompareScope(run, slug);
  const scopeText = scopeWords(run);
  const compareRoute = projectPath(run.project?.slug || slug, 'compare');
  const samples = Math.max(run.samples ?? 0, model.samples ?? 0, 1);
  const entries = compareEntries({
    reference: scope.reference,
    loading: scope.loading,
    samples,
    hasTask: scope.hasTask,
    otherRuns: scope.otherRuns,
    projectRuns: scope.projectRuns,
    scopeText,
  });
  // The second line is the only place a disabled entry says why: no hover reason as well.
  const items: MenuItemSpec[] = entries.map((e) => ({
    id: e.id,
    label: e.label,
    description: e.description,
    disabled: e.disabled,
    icon: <ActionTile icon={ICONS[e.id]} />,
  }));
  const runName = run.external_run_id || run.run_name || run.run_id.slice(0, 8);
  const onAction = (id: string) => {
    if (id === 'cmp-reference' && scope.reference)
      navigate(referenceCompareUrl(compareRoute, scope.reference, run.run_id));
    else if (id === 'cmp-passes') setPicker('passes');
    else if (id === 'cmp-runs') setPicker('runs');
  };
  return (
    <>
      <DropdownMenu
        label="Compare"
        trigger={
          <Button
            size="sm"
            variant="neutral"
            icon={<Icon name="split" size={12} />}
            data-testid="run-compare"
          >
            Compare
            <Icon name="chevron-down" size={12} />
          </Button>
        }
        items={items}
        onAction={onAction}
      />
      {picker === 'passes' ? (
        <PassPicker
          open
          onClose={() => setPicker(null)}
          runId={run.run_id}
          runName={runName}
          scopeText={scopeText}
          compareRoute={compareRoute}
          model={model}
          selectedMetric={api.selectedMetric}
        />
      ) : null}
      {picker === 'runs' ? (
        <RunPicker
          open
          onClose={() => setPicker(null)}
          slug={slug}
          self={{ run_id: run.run_id, name: runName }}
          task={run.task_name || null}
          dataset={scope.dataset}
          scopeText={scopeText}
          compareRoute={compareRoute}
          model={model}
          selectedMetric={api.selectedMetric}
          defaultScope={scope.hasTask && scope.otherRuns > 0 ? 'same' : 'project'}
        />
      ) : null}
    </>
  );
}

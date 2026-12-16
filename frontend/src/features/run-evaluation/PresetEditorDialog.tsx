/**
 * The eval team's editor of one ready-made evaluation: where it runs (environment and evaluation preset), what it
 * runs on (dataset), the product call limit, the settings people may change and the metrics of the summary.
 */
import { useMemo, useState } from 'react';
import { errorMessage, useEvalEnvironments } from '@/api/evalCommon';
import { usePresets, usePresetVersions } from '@/api/evalEnvironments';
import { useSaveLaunchPreset, type LaunchFieldType, type LaunchPreset } from '@/api/launchPresets';
import { Button, Dialog, Icon, InlineNotice, Select, Switch, Textarea, TextField, useToast } from '@/ui';
import {
  EMPTY_FIELD,
  EMPTY_METRIC,
  draftProblem,
  draftToBody,
  emptyDraft,
  presetToDraft,
  type FieldDraft,
  type MetricDraft,
  type PresetDraft,
} from './lib';
import styles from './RunEvaluation.module.css';

const TYPE_ITEMS: { key: LaunchFieldType; label: string }[] = [
  { key: 'text', label: 'Text' },
  { key: 'number', label: 'Number' },
  { key: 'integer', label: 'Whole number' },
  { key: 'boolean', label: 'Yes or no' },
  { key: 'choice', label: 'Choice from a list' },
  { key: 'dataset', label: 'Dataset' },
];

const LATEST = 'latest';

export interface PresetEditorDialogProps {
  projectId: string;
  /** null: a new evaluation. */
  preset: LaunchPreset | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function PresetEditorDialog({ projectId, preset, open, onOpenChange }: PresetEditorDialogProps) {
  const [draft, setDraft] = useState<PresetDraft>(() => (preset ? presetToDraft(preset) : emptyDraft()));
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSaveLaunchPreset(projectId);
  const toast = useToast();
  const envs = useEvalEnvironments(projectId, { active: true });
  const presets = usePresets(projectId, draft.environmentId || undefined);
  const versions = usePresetVersions(
    projectId,
    draft.environmentId || undefined,
    draft.configPresetId || null,
  );

  const set = <K extends keyof PresetDraft>(key: K, value: PresetDraft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));
  const setField = (index: number, patch: Partial<FieldDraft>) =>
    setDraft((prev) => ({
      ...prev,
      fields: prev.fields.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    }));
  const setMetric = (index: number, patch: Partial<MetricDraft>) =>
    setDraft((prev) => ({
      ...prev,
      metrics: prev.metrics.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    }));

  const envItems = useMemo(() => (envs.data ?? []).map((e) => ({ key: e.id, label: e.name })), [envs.data]);
  const presetItems = useMemo(
    () =>
      (presets.data?.presets ?? []).map((p) => ({
        key: p.id,
        label: p.kind === 'official' ? `${p.name} (default preset)` : p.name,
      })),
    [presets.data],
  );
  const versionItems = useMemo(
    () => [
      { key: LATEST, label: 'Always the latest version' },
      ...(versions.data?.versions ?? []).map((v) => ({
        key: String(v.version),
        label: `Version ${v.version}`,
      })),
    ],
    [versions.data],
  );

  const submit = () => {
    const blocked = draftProblem(draft);
    setProblem(blocked);
    if (blocked) return;
    save.mutate(
      { id: preset?.id ?? null, body: draftToBody(draft) },
      {
        onSuccess: (saved) => {
          toast.show(`“${saved.name}” saved.`, { tone: 'success' });
          onOpenChange(false);
        },
      },
    );
  };

  const footer = (
    <>
      <Button variant="neutral" onPress={() => onOpenChange(false)}>
        Cancel
      </Button>
      <Button variant="primary" onPress={submit} loading={save.isPending}>
        {preset ? 'Save' : 'Create'}
      </Button>
    </>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={preset ? `Edit “${preset.name}”` : 'New evaluation'}
      description="People outside the eval team run this from Run an evaluation. They see the name, the description and the settings you list below, nothing else."
      size="lg"
      footer={footer}
    >
      <div className={styles.editor}>
        <TextField label="Name" value={draft.name} onChange={(v) => set('name', v)} isRequired width="100%" />
        <Textarea
          label="Description"
          help="One or two plain sentences: what it checks and when to run it."
          value={draft.description}
          onChange={(v) => set('description', v)}
          rows={2}
        />

        <h3 className={styles.editorHeading}>What it runs</h3>
        <div className={styles.editorRow}>
          <Select
            label="Environment"
            items={envItems}
            value={draft.environmentId || null}
            onChange={(key) =>
              setDraft((prev) => ({
                ...prev,
                environmentId: key ? String(key) : '',
                configPresetId: '',
                configPresetVersion: '',
              }))
            }
            placeholder={envs.isPending ? 'Loading' : 'Pick an environment'}
            width="100%"
          />
          <Select
            label="Evaluation preset"
            help="The saved launch settings it starts from: the default preset or a saved one."
            items={presetItems}
            value={draft.configPresetId || null}
            onChange={(key) =>
              setDraft((prev) => ({
                ...prev,
                configPresetId: key ? String(key) : '',
                configPresetVersion: '',
              }))
            }
            isDisabled={!draft.environmentId}
            placeholder="Pick a preset"
            width="100%"
          />
          <Select
            label="Preset version"
            items={versionItems}
            value={draft.configPresetVersion || LATEST}
            onChange={(key) => set('configPresetVersion', key === LATEST || key === null ? '' : String(key))}
            isDisabled={!draft.configPresetId}
            width="100%"
          />
        </div>
        <div className={styles.editorRow}>
          <TextField
            label="Dataset"
            help="Empty: the preset’s dataset."
            value={draft.dataset}
            onChange={(v) => set('dataset', v)}
            width="100%"
          />
          <TextField
            label="Dataset version"
            help="Empty: the latest version."
            value={draft.datasetVersion}
            onChange={(v) => set('datasetVersion', v)}
            width="100%"
          />
          <TextField
            label="Calls to the product at once"
            help="People cannot change it. Empty: the preset’s value."
            value={draft.maxConcurrency}
            onChange={(v) => set('maxConcurrency', v)}
            inputMode="numeric"
            width="100%"
          />
        </div>

        <h3 className={styles.editorHeading}>Settings people may change</h3>
        <p className={styles.help}>
          Everything else stays as the preset has it. The setting path names the setting in the launch form,
          for example /evaluator/config/samples, /evaluator/dataset or /env_overrides/temperature. Models and
          the call limit cannot be listed.
        </p>
        {draft.fields.map((field, index) => (
          <fieldset key={index} className={styles.editorItem}>
            <legend className={styles.editorLegend}>Setting {index + 1}</legend>
            <div className={styles.editorRow}>
              <TextField
                label="Setting path"
                mono
                value={field.pointer}
                onChange={(v) => setField(index, { pointer: v })}
                width="100%"
              />
              <TextField
                label="Label people see"
                value={field.label}
                onChange={(v) => setField(index, { label: v })}
                width="100%"
              />
              <Select
                label="Type"
                help="The service’s own type wins when its schema declares the setting."
                items={TYPE_ITEMS}
                value={field.type}
                onChange={(key) => setField(index, { type: (key as LaunchFieldType) ?? 'text' })}
                width="100%"
              />
            </div>
            <div className={styles.editorRow}>
              <TextField
                label="Help line"
                value={field.help}
                onChange={(v) => setField(index, { help: v })}
                width="100%"
              />
              <TextField
                label="Starting value"
                help="Empty: the preset’s value."
                value={field.default}
                onChange={(v) => setField(index, { default: v })}
                width="100%"
              />
            </div>
            {field.type === 'choice' ? (
              <Textarea
                label="Choices"
                help="One per line."
                value={field.options}
                onChange={(v) => setField(index, { options: v })}
                rows={3}
              />
            ) : null}
            <div className={styles.editorItemActions}>
              <Button
                variant="danger"
                size="sm"
                onPress={() =>
                  setDraft((prev) => ({ ...prev, fields: prev.fields.filter((_, i) => i !== index) }))
                }
              >
                Remove setting {index + 1}
              </Button>
            </div>
          </fieldset>
        ))}
        <div>
          <Button
            variant="neutral"
            size="sm"
            icon={<Icon name="plus" size={12} />}
            onPress={() => setDraft((prev) => ({ ...prev, fields: [...prev.fields, { ...EMPTY_FIELD }] }))}
          >
            Add a setting
          </Button>
        </div>

        <h3 className={styles.editorHeading}>Results summary</h3>
        <p className={styles.help}>
          The metrics shown when a run finishes, with a plain name. An item passes when its score reaches the
          pass score (1 when empty; for a lower-is-better metric, when it stays at or under it). No metrics
          listed: every metric shows under its own name.
        </p>
        {draft.metrics.map((metric, index) => (
          <div key={index} className={styles.editorRow} data-row="metric">
            <TextField
              label="Metric"
              mono
              value={metric.name}
              onChange={(v) => setMetric(index, { name: v })}
              width="100%"
            />
            <TextField
              label="Plain name"
              value={metric.label}
              onChange={(v) => setMetric(index, { label: v })}
              width="100%"
            />
            <TextField
              label="Pass score"
              value={metric.threshold}
              onChange={(v) => setMetric(index, { threshold: v })}
              inputMode="decimal"
              width="100%"
            />
            <Button
              variant="danger"
              size="sm"
              className={styles.rowRemove}
              onPress={() =>
                setDraft((prev) => ({ ...prev, metrics: prev.metrics.filter((_, i) => i !== index) }))
              }
            >
              Remove metric {index + 1}
            </Button>
          </div>
        ))}
        <div>
          <Button
            variant="neutral"
            size="sm"
            icon={<Icon name="plus" size={12} />}
            onPress={() => setDraft((prev) => ({ ...prev, metrics: [...prev.metrics, { ...EMPTY_METRIC }] }))}
          >
            Add a metric
          </Button>
        </div>

        <Switch isSelected={draft.enabled} onChange={(on) => set('enabled', on)}>
          Show it on Run an evaluation
        </Switch>

        {problem ? <InlineNotice tone="warning">{problem}</InlineNotice> : null}
        {save.isError ? (
          <InlineNotice tone="danger" lead="Not saved.">
            {errorMessage(save.error)}
          </InlineNotice>
        ) : null}
      </div>
    </Dialog>
  );
}

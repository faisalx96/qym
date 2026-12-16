/**
 * The logic of Run an evaluation, apart from its components: starting values, the request body, the words and tones
 * of a launch's state, the results summary lines and the manager's editor draft. Covered by `__tests__/lib.test.ts`.
 */
import type {
  Launch,
  LaunchField,
  LaunchFieldType,
  LaunchMetricSummary,
  LaunchPhase,
  LaunchPreset,
  LaunchPresetBody,
  LaunchValue,
  SummaryMetric,
} from '@/api/launchPresets';
import { errorList } from '@/api/evalCommon';
import type { TagTone } from '@/ui';

export type FormValues = Record<string, LaunchValue>;

/** The value each field starts with: the server's default, else an empty value of the field's type. */
export function initialValues(fields: readonly LaunchField[], defaults: FormValues | undefined): FormValues {
  const out: FormValues = {};
  for (const field of fields) {
    const value = defaults?.[field.pointer];
    if (value !== undefined && value !== null) out[field.pointer] = value;
    else if (field.type === 'boolean') out[field.pointer] = false;
    else out[field.pointer] = null;
  }
  return out;
}

/**
 * The `values` of a run request: only the preset's own fields, and only those with a value. An empty field is left
 * out, so the server applies the preset's value. A number typed as text is sent as a number.
 */
export function valuesPayload(fields: readonly LaunchField[], values: FormValues): FormValues {
  const out: FormValues = {};
  for (const field of fields) {
    const value = values[field.pointer];
    if (value === null || value === undefined) continue;
    if (typeof value === 'string' && !value.trim()) continue;
    if ((field.type === 'number' || field.type === 'integer') && typeof value === 'string') {
      const n = Number(value.trim());
      out[field.pointer] = Number.isFinite(n) ? n : value;
      continue;
    }
    if (typeof value === 'number' && Number.isNaN(value)) continue;
    out[field.pointer] = value;
  }
  return out;
}

/** The message of each field the server refused, by field pointer, and the refusals no field owns. */
export function fieldErrors(error: unknown): { byField: Record<string, string>; other: string[] } {
  const byField: Record<string, string> = {};
  const other: string[] = [];
  for (const item of errorList(error) as { pointer?: string | null; message: string }[]) {
    if (item.pointer && !byField[item.pointer]) byField[item.pointer] = item.message;
    else if (!item.pointer && item.message) other.push(item.message);
  }
  return { byField, other };
}

export const ACTIVE_PHASES: readonly LaunchPhase[] = ['queued', 'running'];

export function isActive(launch: Pick<Launch, 'phase'>): boolean {
  return ACTIVE_PHASES.includes(launch.phase);
}

const PHASE_LABEL: Record<LaunchPhase, string> = {
  queued: 'Waiting',
  running: 'Running',
  on_hold: 'On hold',
  done: 'Finished',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const PHASE_TONE: Record<LaunchPhase, TagTone> = {
  queued: 'meta',
  running: 'info',
  on_hold: 'warning',
  done: 'success',
  failed: 'danger',
  cancelled: 'meta',
};

export function phaseLabel(phase: LaunchPhase): string {
  return PHASE_LABEL[phase] ?? 'Waiting';
}

export function phaseTone(phase: LaunchPhase): TagTone {
  return PHASE_TONE[phase] ?? 'meta';
}

/** A metric's average for people: two decimals, no trailing zeros ("0.83", "1", "12.5"); "No score" when none. */
export function formatMean(mean: number | null | undefined): string {
  if (mean === null || mean === undefined || !Number.isFinite(mean)) return 'No score';
  return String(Number(mean.toFixed(2)));
}

/** "12 of 15 passed", or "No items scored". */
export function passLine(metric: Pick<LaunchMetricSummary, 'passed' | 'scored'>): string {
  if (!metric.scored) return 'No items scored';
  return `${metric.passed} of ${metric.scored} passed`;
}

/** The share of scored items that passed, 0 to 1 (0 when none scored). */
export function passShare(metric: Pick<LaunchMetricSummary, 'passed' | 'scored'>): number {
  return metric.scored ? Math.min(1, Math.max(0, metric.passed / metric.scored)) : 0;
}

/** A field's value in words, for the list of past launches ("Yes", "No", the value itself). */
export function valueText(value: LaunchValue | undefined): string {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (value === null || value === undefined || value === '') return 'Default';
  return String(value);
}

// ------------------------------------------------------------------ the manager's editor

export interface FieldDraft {
  pointer: string;
  label: string;
  help: string;
  type: LaunchFieldType;
  /** Choices, one per line. */
  options: string;
  /** The starting value as typed; empty keeps the evaluation preset's value. */
  default: string;
}

export interface MetricDraft {
  name: string;
  label: string;
  /** Empty: the platform's default (1, or the metric's own threshold). */
  threshold: string;
}

export interface PresetDraft {
  name: string;
  description: string;
  environmentId: string;
  configPresetId: string;
  /** Empty: always the latest version. */
  configPresetVersion: string;
  dataset: string;
  datasetVersion: string;
  maxConcurrency: string;
  enabled: boolean;
  fields: FieldDraft[];
  metrics: MetricDraft[];
}

export const EMPTY_FIELD: FieldDraft = {
  pointer: '',
  label: '',
  help: '',
  type: 'text',
  options: '',
  default: '',
};

export const EMPTY_METRIC: MetricDraft = { name: '', label: '', threshold: '' };

export function emptyDraft(): PresetDraft {
  return {
    name: '',
    description: '',
    environmentId: '',
    configPresetId: '',
    configPresetVersion: '',
    dataset: '',
    datasetVersion: '',
    maxConcurrency: '',
    enabled: true,
    fields: [],
    metrics: [],
  };
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

export function presetToDraft(preset: LaunchPreset): PresetDraft {
  return {
    name: preset.name,
    description: preset.description ?? '',
    environmentId: preset.environment_id,
    configPresetId: preset.config_preset_id ?? '',
    configPresetVersion: text(preset.config_preset_version),
    dataset: preset.dataset ?? '',
    datasetVersion: preset.dataset_version ?? '',
    maxConcurrency: text(preset.max_concurrency),
    enabled: preset.enabled,
    fields: preset.fields.map((f) => ({
      pointer: f.pointer,
      label: f.label,
      help: f.help ?? '',
      type: f.type,
      options: (f.options ?? []).map(String).join('\n'),
      default: f.default === undefined || f.default === null ? '' : String(f.default),
    })),
    metrics: preset.summary_metrics.map((m) => ({
      name: m.name,
      label: m.label ?? '',
      threshold: text(m.pass_threshold),
    })),
  };
}

function numberOrText(raw: string): string | number {
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) ? n : raw;
}

/** A typed default in the field's type; undefined when empty. Choices keep a number when every choice is one. */
export function parseDefault(field: FieldDraft): LaunchValue | undefined {
  const raw = field.default.trim();
  if (!raw) return undefined;
  if (field.type === 'boolean') return /^(true|yes|on|1)$/i.test(raw);
  if (field.type === 'number' || field.type === 'integer') return numberOrText(raw);
  if (field.type === 'choice') {
    const options = parseOptions(field.options);
    return options.includes(raw) ? raw : numberOrText(raw);
  }
  return raw;
}

/** One choice per line (commas also split); blanks dropped; a choice that is a number is kept as a number. */
export function parseOptions(raw: string): (string | number)[] {
  const parts = raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const allNumbers = parts.length > 0 && parts.every((s) => Number.isFinite(Number(s)));
  return allNumbers ? parts.map(Number) : parts;
}

function intOrNull(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The request body of a save. The server checks it again and says what is wrong. */
export function draftToBody(draft: PresetDraft): LaunchPresetBody {
  const fields: LaunchField[] = draft.fields
    .filter((f) => f.pointer.trim() || f.label.trim())
    .map((f) => {
      const out: LaunchField = {
        pointer: f.pointer.trim(),
        label: f.label.trim(),
        help: f.help.trim(),
        type: f.type,
      };
      if (f.type === 'choice') {
        out.options = parseOptions(f.options);
      }
      const value = parseDefault(f);
      if (value !== undefined) {
        const options = out.options ?? [];
        out.default = f.type === 'choice' && typeof options[0] === 'number' ? Number(value) : value;
      }
      return out;
    });
  const summary_metrics: SummaryMetric[] = draft.metrics
    .filter((m) => m.name.trim())
    .map((m) => {
      const out: SummaryMetric = { name: m.name.trim() };
      if (m.label.trim()) out.label = m.label.trim();
      const threshold = intOrNull(m.threshold);
      if (threshold !== null) out.pass_threshold = threshold;
      return out;
    });
  return {
    name: draft.name.trim(),
    description: draft.description.trim(),
    environment_id: draft.environmentId,
    config_preset_id: draft.configPresetId,
    config_preset_version: intOrNull(draft.configPresetVersion),
    dataset: draft.dataset.trim() || null,
    dataset_version: draft.datasetVersion.trim() || null,
    max_concurrency: intOrNull(draft.maxConcurrency),
    fields,
    summary_metrics,
    enabled: draft.enabled,
  };
}

/** What stops a save before it reaches the server (null when nothing does). */
export function draftProblem(draft: PresetDraft): string | null {
  if (!draft.name.trim()) return 'Give the evaluation a name.';
  if (!draft.environmentId) return 'Pick an environment.';
  if (!draft.configPresetId) return 'Pick the evaluation preset it starts from.';
  const limit = draft.maxConcurrency.trim();
  if (limit && !(Number.isInteger(Number(limit)) && Number(limit) >= 1))
    return 'The call limit must be a whole number of 1 or more.';
  const unnamed = draft.fields.findIndex((f) => (f.pointer.trim() || f.label.trim()) && !f.label.trim());
  if (unnamed >= 0) return `Setting ${unnamed + 1} needs a label.`;
  const noPath = draft.fields.findIndex((f) => f.label.trim() && !f.pointer.trim());
  if (noPath >= 0) return `Setting ${noPath + 1} needs a setting path.`;
  const noChoices = draft.fields.findIndex((f) => f.type === 'choice' && !parseOptions(f.options).length);
  if (noChoices >= 0) return `Setting ${noChoices + 1} needs at least 1 choice.`;
  return null;
}

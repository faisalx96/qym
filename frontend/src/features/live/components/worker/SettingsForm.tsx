import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  failedCheckText,
  normalizeWorkerValues,
  type LiveWorkerRead,
  type LiveWorkerSecrets,
  type LiveWorkerValues,
} from '@/api/liveWorker';
import { useOptionalProject } from '@/features/shell/ProjectContext';
import { ConnectionDialog } from '@/features/shell/settings/ConnectionForm';
import { SaveFooter } from '@/features/shell/settings/SettingsCard';
import { actionErrorMessage, ApiError, errorSentence, fieldErrorsOf } from '@/lib/http';
import { textDirAttrs } from '@/lib/text';
import {
  Button,
  Disclosure,
  ErrorState,
  InlineNotice,
  NumberField,
  Row,
  Select,
  Stack,
  StateTag,
  StatusMark,
  Switch,
  Text,
  TextField,
  useToast,
} from '@/ui';
import { fieldStyles } from '@/ui/Field';
import { workerTime } from './format';
import { WorkerBlock } from './WorkerBlock';
import type { WorkerCallbacks } from './types';
import styles from '../../worker.module.css';

const sectionSecrets: Partial<Record<keyof LiveWorkerValues, keyof LiveWorkerSecrets>> = {
  langfuse: 'langfuse_secret_key',
  evaluator_traces: 'evaluator_traces_secret_key',
  dataiku: 'dataiku_api_key',
  database: 'database_password',
};
const sections = ['evaluation', 'models', 'langfuse', 'evaluator_traces', 'dataiku', 'database'] as const;
function sectionChanged(
  section: keyof LiveWorkerValues,
  values: LiveWorkerValues,
  saved: Partial<LiveWorkerValues>,
) {
  const baseline = normalizeWorkerValues(saved);
  return Object.entries(values[section]).some(
    ([key, value]) => value !== Reflect.get(baseline[section], key),
  );
}

function SettingsSection({
  section,
  title,
  read,
  summary,
  differsFromRunning,
  changed,
  invalid,
  targeted,
  children,
}: {
  section: keyof LiveWorkerValues;
  title: string;
  read: LiveWorkerRead;
  summary: string;
  differsFromRunning: boolean;
  changed: boolean;
  invalid: boolean;
  targeted: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const error = failedCheckText(section, read);
  const attention = differsFromRunning || invalid || Boolean(error);
  // A section opened for attention stays open when the reason clears (a poll, or an edit back to the running
  // value): closing it under the reader would move the page and drop the focused field.
  const forced = attention || targeted;
  const [wasForced, setWasForced] = useState(forced);
  if (forced !== wasForced) {
    setWasForced(forced);
    if (!forced) setExpanded(true);
  }
  const models = section === 'models' ? read.running?.models : null;
  return (
    <section id={`settings-${section}`} className={styles.settingsSection} aria-label={title}>
      <Disclosure
        layout="columns"
        open={expanded || forced}
        onOpenChange={setExpanded}
        title={
          <span className={styles.inline}>
            {title}
            {error || invalid || changed ? (
              <StateTag tone={error || invalid ? 'danger' : 'neutral'}>
                {error ? 'Failed' : invalid ? 'Invalid' : 'Changed'}
              </StateTag>
            ) : null}
          </span>
        }
        summary={
          <span className={styles.wrap} {...textDirAttrs(summary)}>
            {summary}
          </span>
        }
      >
        <div className={styles.stack}>
          {models ? (
            <Text as="p" tone="secondary">
              gateway listed {read.model_ids.length} models at {workerTime(models.listed_at)}
            </Text>
          ) : null}
          {error ? (
            <Text as="p" tone="danger" dir="auto">
              {error}
            </Text>
          ) : null}
          <div className={styles.fields}>{children}</div>
        </div>
      </Disclosure>
    </section>
  );
}

function SettingsSwitch({
  label,
  isSelected,
  onChange,
  help,
  error,
}: {
  label: string;
  isSelected: boolean;
  onChange: (selected: boolean) => void;
  help?: string;
  error?: string;
}) {
  const id = useId();
  return (
    <div className={fieldStyles.field}>
      <label id={`${id}-label`} htmlFor={id} className={fieldStyles.label}>
        {label}
      </label>
      <div className={styles.switchControl}>
        <Switch
          id={id}
          aria-labelledby={`${id}-label`}
          aria-describedby={error || help ? `${id}-help` : undefined}
          isSelected={isSelected}
          onChange={onChange}
        >
          {isSelected ? 'On' : 'Off'}
        </Switch>
      </div>
      {error || help ? (
        <span id={`${id}-help`} className={error ? fieldStyles.error : fieldStyles.help}>
          {error || help}
        </span>
      ) : null}
    </div>
  );
}

export function SettingsForm({
  read,
  onSave,
  onKey,
  busy,
  busyKey,
}: {
  read: LiveWorkerRead;
  busy?: boolean;
  busyKey?: boolean;
  modelIndex?: Record<string, number> | null;
} & Pick<WorkerCallbacks, 'onSave' | 'onKey'>) {
  const project = useOptionalProject();
  const canEditConnection = project?.canManage && !project.readOnly;
  const [editingConnection, setEditingConnection] = useState<string | null>(null);
  const [values, setValues] = useState(() => normalizeWorkerValues(read.settings?.values));
  const [loaded, setLoaded] = useState(() => ({ version: read.settings?.version, values }));
  const [seenVersion, setSeenVersion] = useState(read.settings?.version);
  const [incoming, setIncoming] = useState<LiveWorkerRead['settings']>(null);
  const [secrets, setSecrets] = useState<LiveWorkerSecrets>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [keyError, setKeyError] = useState<unknown>(null);
  async function changeKey(id: string | null) {
    setKeyError(null);
    try {
      await onKey(id);
    } catch (e) {
      setKeyError(e);
    }
  }
  const toast = useToast();
  const modelsId = useId();
  const errors = fieldErrorsOf(error);
  const { hash } = useLocation();
  useEffect(() => {
    if (sections.some((section) => hash === `#settings-${section}`))
      document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [hash]);
  const latest = read.settings && read.settings.version >= (loaded.version ?? 0) ? read.settings : loaded;
  const latestVersion = latest.version ?? 0;
  const typedSecret = Object.values(secrets).some((value) => value !== '');
  const hasChanges =
    !latest.version ||
    typedSecret ||
    sections.some((section) => sectionChanged(section, values, latest.values));
  const evaluation = values.evaluation;
  const connection = read.connections.find((item) => item.id === values.models.connection_id);
  const summaries: Record<keyof LiveWorkerValues, string> = {
    evaluation: `Chart vision ${evaluation.chart_vision_enabled ? 'on' : 'off'} · Dataiku replay ${evaluation.dataiku_execution ? 'on' : 'off'} · ${evaluation.parallel_turns} lanes · poll every ${evaluation.poll_interval_s}s · look back ${evaluation.lookback_hours}h`,
    models: `Judge A ${values.models.judge_a || '—'} · Judge B ${values.models.judge_b || '—'} · vision judge ${values.models.vision_judge || '—'}`,
    langfuse: `${values.langfuse.host || '—'} · secret ${secrets.langfuse_secret_key || read.settings?.secret_hints.langfuse_secret_key ? 'set' : 'not set'}`,
    evaluator_traces: values.evaluator_traces.enabled
      ? `${values.evaluator_traces.host || '—'} · secret ${secrets.evaluator_traces_secret_key || read.settings?.secret_hints.evaluator_traces_secret_key ? 'set' : 'not set'}`
      : 'Off',
    dataiku: `${values.dataiku.url || '—'} · ${values.dataiku.database || '—'}`,
    database: `${values.database.host || '—'}:${values.database.port} / ${values.database.database || '—'} · user ${values.database.user || '—'} · SSL ${values.database.sslmode}`,
  };
  function sectionProps(section: keyof LiveWorkerValues) {
    const secretKey = sectionSecrets[section];
    const running = normalizeWorkerValues(read.running?.running);
    return {
      summary: summaries[section],
      changed: sectionChanged(section, values, loaded.values) || Boolean(secretKey && secrets[secretKey]),
      differsFromRunning:
        read.running?.settings_version_applied != null &&
        Boolean(read.running?.running && sectionChanged(section, values, running)) &&
        !(
          section === 'evaluator_traces' &&
          !values.evaluator_traces.enabled &&
          !running.evaluator_traces.enabled
        ),
      invalid:
        Object.keys(values[section]).some((key) => Boolean(fieldError(section, key))) ||
        Boolean(secretKey && fieldError('secrets', secretKey)),
      targeted: hash === `#settings-${section}`,
    };
  }
  const dirty =
    JSON.stringify(values) !== JSON.stringify(loaded.values) ||
    Object.values(secrets).some((value) => value !== '') ||
    note !== '';
  const appliedVersion = read.running?.settings_version_applied;
  const applied = loaded.version != null && appliedVersion === loaded.version;
  const settingsStatus = dirty
    ? loaded.version
      ? `Unsaved changes since v${loaded.version}`
      : 'Unsaved settings'
    : !loaded.version
      ? 'Waiting for version 1'
      : applied
        ? `The worker is running these settings (v${loaded.version})`
        : appliedVersion != null
          ? `Saved as v${loaded.version}, the worker is still running v${appliedVersion}`
          : `Saved as v${loaded.version}, waiting for the worker to apply these settings`;
  function initialise(version: number | undefined, nextValues: Partial<LiveWorkerValues>) {
    const normalized = normalizeWorkerValues(nextValues);
    setLoaded({ version, values: normalized });
    setValues(normalized);
    setSecrets({});
    setNote('');
    setError(null);
    setIncoming(null);
  }
  // Observe each incoming version once, keeping the draft's baseline until it is loaded or saved.
  if (read.settings?.version !== seenVersion) {
    setSeenVersion(read.settings?.version);
    if (!dirty) initialise(read.settings?.version, normalizeWorkerValues(read.settings?.values));
    else if (read.settings?.version !== loaded.version) setIncoming(read.settings);
  }
  function update<S extends keyof LiveWorkerValues, K extends keyof LiveWorkerValues[S]>(
    section: S,
    key: K,
    value: LiveWorkerValues[S][K],
  ) {
    setValues((previous) => ({ ...previous, [section]: { ...previous[section], [key]: value } }));
  }
  // Scope duplicate leaf names (host/database) using the full validation path when supplied.
  function fieldError(section: keyof LiveWorkerValues | 'secrets', key: string) {
    if (!(error instanceof ApiError)) return undefined;
    const detail = (error.body as { detail?: { loc?: unknown[] }[] } | undefined)?.detail;
    const scoped = Array.isArray(detail)
      ? detail.filter(
          (item) => item.loc?.at(-1) === key && (item.loc.at(-2) === section || item.loc.length <= 2),
        )
      : [];
    return fieldErrorsOf(new ApiError(error.status, error.detail, { body: { detail: scoped } }))[key];
  }
  function secret(key: keyof LiveWorkerSecrets, label: string, help?: string, isDisabled = false) {
    const hint = read.settings?.secret_hints[key];
    return (
      <TextField
        label={label}
        type="password"
        autoComplete="new-password"
        isDisabled={isDisabled}
        value={secrets[key] ?? ''}
        onChange={(value) => setSecrets((previous) => ({ ...previous, [key]: value }))}
        help={`${hint ? `set, ends in …${hint}` : 'not set'}${help ? ` · ${help}` : ''}`}
        errorMessage={fieldError('secrets', key)}
      />
    );
  }
  async function save() {
    if (!hasChanges || busy) return;
    setError(null);
    const typed = Object.fromEntries(Object.entries(secrets).filter(([, value]) => value !== ''));
    try {
      const result = await onSave({
        values,
        ...(Object.keys(typed).length ? { secrets: typed } : {}),
        ...(note ? { note } : {}),
      });
      initialise(result.version, values);
      toast.show(`Saved as version ${result.version}`, { tone: 'success' });
    } catch (e) {
      setError(e);
      if (!(e instanceof ApiError && e.status === 422))
        toast.show(actionErrorMessage('save the settings', e), { tone: 'error' });
    }
  }
  const savedText = `No changes since v${latestVersion}`;
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <WorkerBlock
      name="settings"
      title="Settings"
      footer={
        <SaveFooter
          dirty={hasChanges}
          saving={busy}
          onSave={() => formRef.current?.requestSubmit()}
          label={`Save as v${latestVersion + 1}`}
          savedText={savedText}
          disabledReason={savedText}
        />
      }
    >
      <form
        ref={formRef}
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <StatusMark
          tone={!dirty && applied ? 'success' : 'neutral'}
          shape={!dirty && applied ? 'check' : 'hourglass'}
          label={settingsStatus}
          wrap
        />
        <div className={styles.workerKey}>
          <Select
            label="Worker key"
            value={read.worker_key?.id ?? ''}
            items={[
              { key: '', label: 'No worker key' },
              ...read.api_keys.map((key) => ({ key: key.id, label: `${key.name} · ${key.prefix}…` })),
            ]}
            onChange={(id) => void changeKey(id ? String(id) : null)}
            isDisabled={busyKey}
            help="Secrets are delivered to this key only."
            wrapValue
            renderValue={(item) => (
              <span className={styles.wrap} dir="auto">
                {item.label}
              </span>
            )}
          />
        </div>
        {!read.worker_key ? (
          <InlineNotice tone="warning">Choose the worker key before saving settings</InlineNotice>
        ) : null}
        {keyError ? (
          <ErrorState
            compact
            error={keyError}
            title="Couldn’t change the worker"
            message={errorSentence(keyError)}
          />
        ) : null}
        {incoming ? (
          <div className={styles.stack}>
            <InlineNotice tone="warning">
              <span dir="auto">
                Version {incoming.version} was saved by {incoming.created_by ?? 'another member'} while you
                were editing
              </span>
            </InlineNotice>
            <div className={styles.inline}>
              <Button onPress={() => initialise(incoming.version, incoming.values)}>
                Load version {incoming.version}
              </Button>
              <Button onPress={() => setIncoming(null)}>Keep my draft</Button>
            </div>
          </div>
        ) : null}
        <SettingsSection section="evaluation" title="Evaluation" read={read} {...sectionProps('evaluation')}>
          {(
            [
              ['chart_vision_enabled', 'Chart vision'],
              ['chart_design_enabled', 'Chart design'],
              ['chart_images_upload', 'Upload chart images'],
              ['dataiku_execution', 'Dataiku execution'],
            ] as const
          ).map(([key, label]) => (
            <SettingsSwitch
              key={key}
              label={label}
              isSelected={values.evaluation[key]}
              onChange={(value) => update('evaluation', key, value)}
              error={fieldError('evaluation', key)}
            />
          ))}
          {(
            [
              ['parallel_turns', 'Parallel turns', 1, 8],
              ['poll_interval_s', 'Poll interval (seconds)', 15, 600],
              ['lookback_hours', 'Lookback (hours)', 0, 168],
            ] as const
          ).map(([key, label, min, max]) => (
            <NumberField
              key={key}
              label={label}
              value={values.evaluation[key]}
              onChange={(value) => update('evaluation', key, value)}
              minValue={min}
              maxValue={max}
              step={key === 'lookback_hours' ? 0.1 : 1}
              errorMessage={fieldError('evaluation', key)}
              isInvalid={Boolean(fieldError('evaluation', key))}
            />
          ))}
        </SettingsSection>
        <SettingsSection section="models" title="Models" read={read} {...sectionProps('models')}>
          <Stack gap="sm" style={{ gridColumn: '1 / -1' }}>
            <Select
              label="Connection"
              items={read.connections.map(({ id, name }) => ({ key: id, label: name }))}
              value={values.models.connection_id || null}
              onChange={(id) => update('models', 'connection_id', String(id ?? ''))}
              errorMessage={fieldError('models', 'connection_id')}
              wrapValue
              renderValue={(item) => (
                <span className={styles.wrap} dir="auto" title={item.label}>
                  {item.label}
                </span>
              )}
            />
            {connection ? (
              <Row gap="sm" wrap justify="space-between">
                <Stack gap="xs">
                  <span className={fieldStyles.label}>Base URL</span>
                  <Text mono dir="ltr" className={styles.wrap}>
                    {connection.base_url || '—'}
                  </Text>
                </Stack>
                {canEditConnection ? (
                  <Button type="button" onPress={() => setEditingConnection(connection.id)}>
                    Edit connection
                  </Button>
                ) : null}
              </Row>
            ) : null}
          </Stack>
          {(
            [
              ['judge_a', 'Judge A'],
              ['judge_b', 'Judge B'],
              ['vision_judge', 'Vision judge'],
              ['vision_extractor', 'Vision extractor'],
              ['vision_design_judge', 'Vision design judge'],
            ] as const
          ).map(([key, label]) => (
            <TextField
              key={key}
              label={label}
              list={modelsId}
              value={values.models[key]}
              onChange={(value) => update('models', key, value)}
              errorMessage={fieldError('models', key)}
            />
          ))}
          <datalist id={modelsId}>
            {read.model_ids.map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
        </SettingsSection>
        <SettingsSection section="langfuse" title="Langfuse" read={read} {...sectionProps('langfuse')}>
          <TextField
            label="Langfuse host"
            value={values.langfuse.host}
            onChange={(value) => update('langfuse', 'host', value)}
            errorMessage={fieldError('langfuse', 'host')}
          />
          <TextField
            label="Public key"
            value={values.langfuse.public_key}
            onChange={(value) => update('langfuse', 'public_key', value)}
            errorMessage={fieldError('langfuse', 'public_key')}
          />
          {secret('langfuse_secret_key', 'Langfuse secret key')}
        </SettingsSection>
        <SettingsSection
          section="evaluator_traces"
          title="Evaluator traces"
          read={read}
          {...sectionProps('evaluator_traces')}
        >
          <SettingsSwitch
            label="Send evaluator traces"
            isSelected={values.evaluator_traces.enabled}
            onChange={(enabled) => {
              update('evaluator_traces', 'enabled', enabled);
              if (!enabled) setSecrets((previous) => ({ ...previous, evaluator_traces_secret_key: '' }));
            }}
            help="The worker’s own traces of each evaluated turn (checks, judge calls, SQL comparison) go to this Langfuse project; use a project separate from the one Insightor writes to."
            error={fieldError('evaluator_traces', 'enabled')}
          />
          <TextField
            label="Langfuse host"
            value={values.evaluator_traces.host}
            onChange={(value) => update('evaluator_traces', 'host', value)}
            isDisabled={!values.evaluator_traces.enabled}
            errorMessage={fieldError('evaluator_traces', 'host')}
          />
          <TextField
            label="Public key"
            value={values.evaluator_traces.public_key}
            onChange={(value) => update('evaluator_traces', 'public_key', value)}
            isDisabled={!values.evaluator_traces.enabled}
            errorMessage={fieldError('evaluator_traces', 'public_key')}
          />
          {secret('evaluator_traces_secret_key', 'Secret key', undefined, !values.evaluator_traces.enabled)}
        </SettingsSection>
        <SettingsSection section="dataiku" title="Dataiku" read={read} {...sectionProps('dataiku')}>
          <TextField
            label="Dataiku URL"
            value={values.dataiku.url}
            onChange={(value) => update('dataiku', 'url', value)}
            errorMessage={fieldError('dataiku', 'url')}
          />
          <TextField
            label="Dataiku database"
            value={values.dataiku.database}
            onChange={(value) => update('dataiku', 'database', value)}
            errorMessage={fieldError('dataiku', 'database')}
          />
          {secret('dataiku_api_key', 'Dataiku API key', 'required when Dataiku execution is on')}
        </SettingsSection>
        <SettingsSection section="database" title="Database" read={read} {...sectionProps('database')}>
          <TextField
            label="Database host"
            value={values.database.host}
            onChange={(value) => update('database', 'host', value)}
            errorMessage={fieldError('database', 'host')}
          />
          <NumberField
            label="Database port"
            value={values.database.port}
            onChange={(value) => update('database', 'port', value)}
            minValue={1}
            maxValue={65535}
            formatOptions={{ useGrouping: false }}
            errorMessage={fieldError('database', 'port')}
            isInvalid={Boolean(fieldError('database', 'port'))}
          />
          <TextField
            label="Database name"
            value={values.database.database}
            onChange={(value) => update('database', 'database', value)}
            errorMessage={fieldError('database', 'database')}
          />
          <TextField
            label="Database user"
            value={values.database.user}
            onChange={(value) => update('database', 'user', value)}
            errorMessage={fieldError('database', 'user')}
          />
          <Select
            label="SSL mode"
            value={values.database.sslmode}
            items={(['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'] as const).map(
              (key) => ({ key, label: key }),
            )}
            onChange={(key) => {
              if (key) update('database', 'sslmode', key as LiveWorkerValues['database']['sslmode']);
            }}
            errorMessage={fieldError('database', 'sslmode')}
          />
          {secret('database_password', 'Database password')}
        </SettingsSection>
        <TextField
          label="Note"
          help="After Save: the worker checks every connection and model, finishes its current turn, then switches."
          width={400}
          value={note}
          onChange={setNote}
          errorMessage={errors.note}
        />
        {error ? (
          <ErrorState
            compact
            error={error}
            title="Couldn’t save the settings"
            message={errorSentence(error)}
          />
        ) : null}
      </form>
      {canEditConnection && editingConnection ? (
        <ConnectionDialog connectionId={editingConnection} onClose={() => setEditingConnection(null)} />
      ) : null}
    </WorkerBlock>
  );
}

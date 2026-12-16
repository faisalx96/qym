/**
 * Project settings → Root cause analysis: the project's RCA runner (status, key) and how investigations run.
 * The runner is a separate program the team deploys for this project (runners/rca); it signs in with the key made here.
 */
import { useState } from 'react';
import {
  useCreateRcaRunnerKey,
  useRcaSettings,
  useRevokeRcaRunnerKey,
  useSaveRcaSettings,
  type RcaSettingsChange,
  type RcaSettingsRead,
} from '@/api/rca';
import { formatAgo, formatTableDate } from '@/lib/dates';
import { actionErrorMessage, errorSentence } from '@/lib/http';
import { useSubmitLock } from '@/lib/pending';
import {
  Button,
  ConfirmDialog,
  CopyButton,
  ErrorState,
  InlineNotice,
  KeyValueGrid,
  NumberField,
  Skeleton,
  Stack,
  StateTag,
  Switch,
  Text,
  TextField,
  Textarea,
  useToast,
} from '@/ui';
import { useProjectContext } from '../ProjectContext';
import { SettingsCard } from './SettingsCard';
import styles from './settings.module.css';

const MANAGER_ONLY = 'Only a project manager can change these settings';

export function RcaTab() {
  const { project } = useProjectContext();
  const read = useRcaSettings(project.slug);
  if (read.isError) return <ErrorState error={read.error} onRetry={() => void read.refetch()} />;
  if (!read.data) return <RcaFrame />;
  return (
    <Stack gap="lg">
      <RunnerCard slug={project.slug} read={read.data} />
      <KeyCard slug={project.slug} read={read.data} />
      {/* Keyed by version: a save elsewhere resets the form to what is saved. */}
      <SettingsForm key={read.data.settings.version} slug={project.slug} read={read.data} />
    </Stack>
  );
}

/** The tab while it loads: the same three cards with skeleton values (§7). */
function RcaFrame() {
  const pending = (label: string) => <Skeleton kind="value" label={`Loading: ${label}`} />;
  return (
    <Stack gap="lg">
      <SettingsCard title="Runner" description={RUNNER_DESCRIPTION}>
        <KeyValueGrid
          columns={4}
          items={RUNNER_FACTS.map((label) => ({ key: label, label, value: pending(label) }))}
        />
      </SettingsCard>
      <SettingsCard title="Runner key" description={KEY_DESCRIPTION}>
        {pending('runner key')}
      </SettingsCard>
      <SettingsCard title="Investigations" description={SETTINGS_DESCRIPTION}>
        {pending('settings')}
      </SettingsCard>
    </Stack>
  );
}

const RUNNER_DESCRIPTION =
  'The program that runs the investigations, one per project, deployed in your namespace. It asks qym for work; qym never calls it.';
const RUNNER_FACTS = ['Runner', 'Last report', 'Name', 'Host', 'Runner version', 'Kit version', 'OpenCode', 'Model'];

function RunnerCard({ read }: { slug: string; read: RcaSettingsRead }) {
  const runner = read.runner;
  const info = runner?.info ?? {};
  const state = !runner ? (
    <StateTag tone="neutral">Not set up</StateTag>
  ) : runner.online ? (
    <StateTag tone="success">Connected</StateTag>
  ) : (
    <StateTag tone="danger">Not connected</StateTag>
  );
  return (
    <SettingsCard title="Runner" description={RUNNER_DESCRIPTION} data-rca-block="runner">
      <Stack gap="md">
        <KeyValueGrid
          columns={4}
          aria-label="About the runner"
          items={[
            { key: 'state', label: 'Runner', value: state },
            {
              key: 'seen',
              label: 'Last report',
              value: runner?.last_heartbeat_at ? formatAgo(runner.last_heartbeat_at) : '–',
            },
            { key: 'name', label: 'Name', value: runner?.name ?? '–' },
            { key: 'host', label: 'Host', value: info.host ?? '–', mono: true },
            { key: 'version', label: 'Runner version', value: info.version ?? '–', mono: true },
            { key: 'kit', label: 'Kit version', value: info.kit ?? '–', mono: true },
            { key: 'opencode', label: 'OpenCode', value: info.opencode ?? '–', mono: true },
            { key: 'model', label: 'Model', value: info.model ?? '–', mono: true },
            {
              key: 'sessions',
              label: 'Sessions it accepts',
              value: info.max_sessions !== undefined ? String(info.max_sessions) : '–',
            },
            {
              key: 'memory',
              label: 'Memory per session',
              value: info.session_memory_mb !== undefined ? `${info.session_memory_mb} MB` : '–',
            },
            {
              key: 'traces',
              label: 'Langfuse traces',
              value: runner ? (info.langfuse ? 'On' : 'Off') : '–',
            },
            {
              key: 'dataiku',
              label: 'Dataiku probe',
              value: runner ? (info.dataiku ? 'On' : 'Off') : '–',
            },
          ]}
        />
        <div className={styles.addBar}>
          <TextField label="Project ID" value={read.project_id} isReadOnly mono width={360} />
          <CopyButton text={read.project_id} label="Copy project ID" />
        </div>
        {!runner ? (
          <InlineNotice tone="info" lead="No runner has connected yet.">
            Create a runner key below, then deploy the RCA runner with this project ID and that key.
          </InlineNotice>
        ) : null}
        {read.drain ? (
          <InlineNotice tone="warning" lead="Work is paused.">
            An admin turned on the drain switch: running sessions finish, and no new task starts until it is off.
          </InlineNotice>
        ) : null}
      </Stack>
    </SettingsCard>
  );
}

const KEY_DESCRIPTION =
  'The key the runner signs in with. It works only on the runner routes of this project. A new key stops the old one at once.';

function KeyCard({ slug, read }: { slug: string; read: RcaSettingsRead }) {
  const toast = useToast();
  const create = useCreateRcaRunnerKey(slug);
  const revoke = useRevokeRcaRunnerKey(slug);
  const [token, setToken] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'replace' | 'revoke' | null>(null);
  const key = read.runner_key;

  async function makeKey() {
    try {
      const answer = await create.mutateAsync();
      setToken(answer.token ?? null);
    } catch (e) {
      toast.show(actionErrorMessage('create the runner key', e), { tone: 'error' });
    }
  }

  async function removeKey() {
    try {
      await revoke.mutateAsync();
      setToken(null);
      toast.show('Runner key revoked', { tone: 'success' });
    } catch (e) {
      toast.show(actionErrorMessage('revoke the runner key', e), { tone: 'error' });
    }
  }

  return (
    <SettingsCard
      title="Runner key"
      description={KEY_DESCRIPTION}
      data-rca-block="runner-key"
      action={
        read.can_manage ? (
          <Button
            size="sm"
            variant={key ? 'neutral' : 'primary'}
            loading={create.isPending}
            onPress={() => (key ? setConfirm('replace') : void makeKey())}
          >
            {key ? 'Replace key' : 'Create key'}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="md">
        {token ? (
          <InlineNotice tone="warning" lead="Copy the key now; it is shown only once." data-testid="rca-runner-token">
            <div className={styles.addBar}>
              <TextField label="Runner key" hideLabel value={token} isReadOnly mono width={420} />
              <CopyButton text={token} label="Copy runner key" />
            </div>
            <Text variant="sm" as="p">
              Put it in the runner&apos;s secret as QYM_API_KEY, with QYM_PROJECT_ID set to this project&apos;s ID.
            </Text>
          </InlineNotice>
        ) : null}
        {key ? (
          <div className={styles.addBar}>
            <Text variant="sm" as="span" data-rca-key="current">
              <span className={styles.mono}>{key.prefix}…</span> created {formatTableDate(key.created_at)}
              {key.owner ? ` by ${key.owner}` : ''}
            </Text>
            {read.can_manage ? (
              <Button size="sm" variant="danger" onPress={() => setConfirm('revoke')}>
                Revoke
              </Button>
            ) : null}
          </div>
        ) : !token ? (
          <Text variant="sm" as="p">
            No runner key. {read.can_manage ? 'Create one to connect a runner.' : 'A project manager creates it.'}
          </Text>
        ) : null}
      </Stack>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm === 'revoke' ? 'Revoke the runner key?' : 'Replace the runner key?'}
        description={
          confirm === 'revoke'
            ? 'The runner stops working at once. Its running sessions end and their tasks wait in the queue.'
            : 'The current key stops working at once. Put the new key in the runner’s secret and restart it.'
        }
        tone="danger"
        confirmLabel={confirm === 'revoke' ? 'Revoke key' : 'Replace key'}
        onConfirm={() => (confirm === 'revoke' ? removeKey() : makeKey())}
      />
    </SettingsCard>
  );
}

const SETTINGS_DESCRIPTION =
  'Who can start one: any project member. How much runs at once and what the agent analyzes is set here.';

type Draft = Required<Omit<RcaSettingsChange, 'expected_version'>>;

function SettingsForm({ slug, read }: { slug: string; read: RcaSettingsRead }) {
  const toast = useToast();
  const save = useSaveRcaSettings(slug);
  const lock = useSubmitLock();
  const saved = read.settings;
  const initial: Draft = {
    enabled: saved.enabled,
    max_sessions: saved.max_sessions,
    session_minutes: saved.session_minutes,
    max_items: saved.max_items,
    threshold: saved.threshold,
    score_metric: saved.score_metric,
    instructions: saved.instructions,
  };
  const [draft, setDraft] = useState<Draft>(initial);
  const [refusal, setRefusal] = useState<string | null>(null);
  const set = <K extends keyof Draft>(name: K, value: Draft[K]) => {
    setRefusal(null);
    setDraft((d) => ({ ...d, [name]: value }));
  };
  const changed = (Object.keys(initial) as (keyof Draft)[]).filter((k) => draft[k] !== initial[k]);
  const locked = !read.can_manage;
  const { limits } = read;
  const metricMissing = !draft.score_metric.trim();

  function submit() {
    if (!changed.length || metricMissing) return;
    void lock(async () => {
      const body: RcaSettingsChange = { expected_version: saved.version };
      changed.forEach((k) => Object.assign(body, { [k]: k === 'score_metric' ? draft[k].trim() : draft[k] }));
      try {
        await save.mutateAsync(body);
        toast.show('Root cause analysis settings saved', { tone: 'success' });
      } catch (e) {
        setRefusal(errorSentence(e));
      }
    });
  }

  return (
    <SettingsCard
      title="Investigations"
      description={SETTINGS_DESCRIPTION}
      data-rca-block="settings"
      save={{
        dirty: changed.length > 0 && !metricMissing,
        saving: save.isPending,
        onSave: submit,
        isDisabled: locked,
        disabledReason: locked ? MANAGER_ONLY : undefined,
      }}
    >
      <Stack gap="md">
        <Switch isSelected={draft.enabled} onChange={(on) => set('enabled', on)} isDisabled={locked}>
          Members can start investigations
        </Switch>
        <div className={styles.formRow}>
          <NumberField
            label="Sessions at once"
            help={`How many items the runner analyzes at the same time, ${limits.max_sessions.min} to ${limits.max_sessions.max}. Every session calls the model.`}
            value={draft.max_sessions}
            minValue={limits.max_sessions.min}
            maxValue={limits.max_sessions.max}
            onChange={(v) => Number.isFinite(v) && set('max_sessions', v)}
            isDisabled={locked}
          />
          <NumberField
            label="Minutes per session"
            help="A session that runs longer is stopped and tried once more."
            value={draft.session_minutes}
            minValue={limits.session_minutes.min}
            maxValue={limits.session_minutes.max}
            onChange={(v) => Number.isFinite(v) && set('session_minutes', v)}
            isDisabled={locked}
          />
          <NumberField
            label="Most items per run"
            help="Items past this number are left out of the investigation."
            value={draft.max_items}
            minValue={limits.max_items.min}
            maxValue={limits.max_items.max}
            onChange={(v) => Number.isFinite(v) && set('max_items', v)}
            isDisabled={locked}
          />
        </div>
        <div className={styles.formRow}>
          <TextField
            label="Score metric"
            help="Scores each pass 1 (correct) or 0 (wrong); the kit ignores other values."
            value={draft.score_metric}
            onChange={(v) => set('score_metric', v)}
            mono
            isDisabled={locked}
            errorMessage={metricMissing ? 'Name the metric' : undefined}
          />
          <NumberField
            label="Pass rate threshold"
            help="An item is analyzed when its share of correct passes is at or under this. 0 = never correct."
            value={draft.threshold}
            minValue={0}
            maxValue={1}
            step={0.05}
            formatOptions={{ maximumFractionDigits: 2 }}
            onChange={(v) => Number.isFinite(v) && set('threshold', v)}
            isDisabled={locked}
          />
        </div>
        <Textarea
          label="Project instructions"
          help="Added to every session's prompt: what the agent should know about this product (terms, known traps)."
          value={draft.instructions}
          onChange={(v) => set('instructions', v)}
          rows={5}
          isDisabled={locked}
        />
        {refusal ? (
          <InlineNotice tone="danger" lead="Not saved." data-testid="rca-settings-refusal">
            {refusal}
          </InlineNotice>
        ) : null}
      </Stack>
    </SettingsCard>
  );
}

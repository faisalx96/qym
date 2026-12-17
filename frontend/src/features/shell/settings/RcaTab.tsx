import { useEffect, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { FileTrigger } from 'react-aria-components';
import { useQueryClient } from '@tanstack/react-query';
import { useLlmConnections } from '@/api/projectSettings';
import { useCategoryCatalogQuery } from '@/api/runs';
import {
  checking,
  qymTools,
  rcaKey,
  rcaPath,
  useAgentSettings,
  type AgentConfig,
  type AgentSettings,
  type Server,
} from '@/api/rca';
import { api, ApiError } from '@/lib/http';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  InlineNotice,
  NumberField,
  Select,
  Skeleton,
  Stack,
  Switch,
  Tabs,
  TabPanel,
  Tag,
  Text,
  Textarea,
  TextField,
  TextLink,
  useToast,
} from '@/ui';
import { useProjectContext } from '../ProjectContext';
import { SettingsCard } from './SettingsCard';
import styles from './settings.module.css';

export function RcaTab() {
  const { project } = useProjectContext();
  const settings = useAgentSettings(project.id);
  const models = useLlmConnections(project.id);
  if (settings.isError || models.isError)
    return (
      <ErrorState
        compact
        title="Couldn’t load the RCA settings"
        error={settings.error ?? models.error}
        onRetry={() => {
          void settings.refetch();
          void models.refetch();
        }}
      />
    );
  if (!settings.data || !models.data) return <Skeleton kind="rows" rows={5} reserve />;
  return (
    <Editor
      saved={settings.data}
      models={models.data.map((m) => ({ key: m.id, label: m.name, description: m.llm_model }))}
    />
  );
}

const effort = [
  { key: 'default', label: 'Model default' },
  ...['Low', 'Medium', 'High'].map((label) => ({ key: label.toLowerCase(), label })),
];
const sections = ['Agents', 'Tools', 'MCP servers', 'Knowledge', 'Limits'];
type NumberKey =
  | 'parallel'
  | 'max_items'
  | 'timeout'
  | 'review_group'
  | 'retention'
  | 'context'
  | 'output'
  | 'turns'
  | 'retries';
const limits: [NumberKey, string, number, number][] = [
  ['parallel', 'Parallel investigators', 1, 10],
  ['max_items', 'Items per batch', 1, 500],
  ['review_group', 'Items per review', 1, 5],
  ['timeout', 'Seconds per session', 30, 900],
  ['turns', 'Model calls per session', 3, 60],
  ['retries', 'Retries per failed item', 0, 5],
  ['retention', 'Days to keep evidence', 1, 90],
  ['context', 'Context tokens', 8192, 1048576],
  ['output', 'Output tokens', 512, 32768],
];

function Editor({
  saved,
  models,
}: {
  saved: AgentSettings;
  models: { key: string; label: string; description: string }[];
}) {
  const { project, readOnly } = useProjectContext();
  const qc = useQueryClient();
  const toast = useToast();
  const [section, setSection] = useState('Agents');
  const [draft, setDraft] = useState<{ version: number; config: AgentConfig } | null>(null);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [smoke, setSmoke] = useState(false);
  const [lf, setLf] = useState('');
  const [dd, setDd] = useState('');
  const [page, setPage] = useState('Method');
  const [detailKeys, setDetailKeys] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const catalog = useCategoryCatalogQuery(project.slug, section === 'Knowledge');
  const c = draft?.config ?? saved.config;
  const disabled = readOnly || working;
  const dirty = Boolean(draft) || Object.keys(keys).length > 0;
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const patch = (edit: Partial<AgentConfig>) => {
    setError('');
    setDraft((prev) => ({
      version: prev?.version ?? saved.version,
      config: { ...(prev?.config ?? saved.config), ...edit },
    }));
  };
  function discard() {
    setDraft(null);
    setError('');
    setKeys({});
    setDetailKeys(null);
  }
  async function submit(test = false) {
    setWorking(true);
    setError('');
    try {
      const id = project.id;
      const version = draft?.version ?? saved.version;
      const result = test
        ? await api.post<AgentSettings>(rcaPath(id) + '/test', {
            version,
            smoke,
            langfuse_id: lf.trim(),
            datadog_id: dd.trim(),
          })
        : await api.put<AgentSettings>(rcaPath(id), { version, config: c, credentials: keys });
      await qc.cancelQueries({ queryKey: rcaKey(id) });
      qc.setQueryData(rcaKey(id), result);
      if (!test) {
        discard();
        toast.show('Root cause settings saved', { tone: 'success' });
        void qc.invalidateQueries({ queryKey: ['analysis-feed'] });
        void qc.invalidateQueries({ queryKey: ['investigations'] });
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : 'Could not reach Qym. Try again.');
    } finally {
      setWorking(false);
    }
  }
  function credential(name: string, label: string) {
    const stored = saved.stored.includes(name);
    return (
      <Stack gap="xs">
        <TextField
          label={label}
          type="password"
          autoComplete="new-password"
          isDisabled={disabled || !saved.encryption}
          placeholder={stored && !(name in keys) ? 'Saved · enter to replace' : ''}
          value={keys[name] ?? ''}
          onChange={(v) => {
            patch({});
            setKeys({ ...keys, [name]: v });
          }}
        />
        {stored ? (
          <Button
            variant="text"
            isDisabled={disabled}
            onPress={() => {
              patch({});
              const next = { ...keys };
              if (next[name] === '') delete next[name];
              else next[name] = '';
              setKeys(next);
            }}
          >
            {keys[name] === '' ? 'Keep saved value' : 'Remove saved value'}
          </Button>
        ) : null}
      </Stack>
    );
  }
  const { langfuse: l, datadog: d, dataiku: s } = c;
  const q = qymTools(c);
  // A tool a platform admin has not allowed can be turned off, never on.
  const barred = (tool: 'run_details' | 'commit_results') =>
    saved.allowed?.[tool] === false && !q[tool].enabled;
  const notAllowed = (
    <InlineNotice tone="neutral">A platform admin has not allowed this tool for projects.</InlineNotice>
  );
  const pending = checking(saved);
  const check = saved.check;
  const allowTest = !disabled && !dirty && saved.version > 0 && !pending;
  const taxonomy = (catalog.data?.categories ?? [])
    .filter((cat) => cat.toLowerCase() !== 'unclassified')
    .flatMap((cat) => {
      const details =
        catalog.data?.category_details_map?.[cat] ?? catalog.data?.approved_category_details?.[cat];
      return (Array.isArray(details) && details.length ? details : ['Other']).map(
        (sub) => cat + ' > ' + String(sub),
      );
    })
    .join('\n');
  const warning = !saved.encryption ? (
    <Text variant="sm">Connection encryption must be configured before adding credentials.</Text>
  ) : null;
  const link = <TextLink to="?tab=llm">Manage LLM connections</TextLink>;
  function editServer(i: number, edit: Partial<Server>) {
    patch({ mcp: c.mcp.map((x, j) => (j === i ? { ...x, ...edit } : x)) });
  }
  return (
    <SettingsCard
      data-rca-settings=""
      title="Root cause analysis"
      description="Investigate failed passes and send supported findings to the existing review queue."
      action={
        <Switch isSelected={c.enabled} onChange={(enabled) => patch({ enabled })} isDisabled={disabled}>
          {c.enabled ? 'Enabled' : 'Disabled'}
        </Switch>
      }
      save={{
        dirty,
        saving: working && !pending && dirty,
        onSave: () => (saved.running ? setConfirmSave(true) : void submit()),
        hideSave: readOnly,
        meta: saved.version ? 'Version ' + saved.version : '',
        secondary: (
          <>
            {dirty ? (
              <Button isDisabled={disabled} onPress={discard}>
                Discard
              </Button>
            ) : null}
            <Button
              variant="accent"
              isDisabled={!allowTest}
              disabledReason={pending ? 'Connection test in progress' : 'Save your settings first'}
              onPress={() => submit(true)}
              loading={working && !dirty}
            >
              {smoke ? 'Test agent' : 'Test connections'}
            </Button>
          </>
        ),
      }}
    >
      {saved.legacy ? (
        <Text variant="sm">
          This project currently uses deployment settings. Saving replaces them for this project.
        </Text>
      ) : null}
      <Tabs
        label="Agent configuration"
        fitNarrow
        items={sections.map((id) => ({ id, label: id }))}
        selected={section}
        onSelect={setSection}
      >
        <TabPanel id="Agents">
          <Stack gap="lg">
            <Stack direction="row" align="center" justify="space-between" wrap>
              <Text variant="sm">Choose a project connection with tool calling for each role.</Text>
              {link}
            </Stack>
            {(['investigator', 'reviewer'] as const).map((role) => {
              const first = role === 'investigator';
              const title = first ? 'Investigator' : 'Reviewer';
              const a = c[role];
              return (
                <Stack key={role} gap="sm">
                  <div className={styles.formRow}>
                    <Select
                      label={title + ' model'}
                      items={[
                        { key: 'default', label: first ? 'Choose a connection' : 'Same as investigator' },
                        ...models,
                      ]}
                      value={a.connection || 'default'}
                      onChange={(v) =>
                        patch({ [role]: { ...a, connection: v === 'default' ? '' : String(v) } })
                      }
                      isDisabled={disabled}
                      help={models.find((m) => m.key === a.connection)?.description}
                    />
                    <Select
                      label={title + ' reasoning'}
                      items={effort}
                      value={a.reasoning || 'default'}
                      onChange={(v) =>
                        patch({ [role]: { ...a, reasoning: v === 'default' ? '' : String(v) } })
                      }
                      isDisabled={disabled}
                    />
                  </div>
                  <Textarea
                    label={title + ' instructions'}
                    rows={4}
                    value={a.prompt}
                    onChange={(prompt) => patch({ [role]: { ...a, prompt } })}
                    isReadOnly={disabled}
                  />
                </Stack>
              );
            })}
          </Stack>
        </TabPanel>
        <TabPanel id="Tools">
          <Stack>
            {warning}
            <Checkbox isSelected={c.native} isDisabled={disabled} onChange={(native) => patch({ native })}>
              Include native Qym spans
            </Checkbox>
            <Disclosure
              title="Langfuse"
              summary={l.enabled ? l.project || 'Configure project' : 'Product traces'}
              aside={
                <Switch
                  aria-label="Use Langfuse"
                  isDisabled={disabled}
                  isSelected={l.enabled}
                  onChange={(enabled) => patch({ langfuse: { ...l, enabled } })}
                />
              }
              key={'lf' + l.enabled}
              defaultOpen={l.enabled}
            >
              <div className={styles.formRow}>
                <TextField
                  label="API base URL"
                  placeholder="https://langfuse.internal"
                  value={l.url}
                  isDisabled={disabled}
                  onChange={(url) => patch({ langfuse: { ...l, url } })}
                />
                <TextField
                  label="Browser origin"
                  placeholder="Defaults to API base"
                  value={l.link}
                  isDisabled={disabled}
                  onChange={(v) => patch({ langfuse: { ...l, link: v } })}
                />
                <TextField
                  label="Langfuse project ID"
                  value={l.project}
                  isDisabled={disabled}
                  onChange={(v) => patch({ langfuse: { ...l, project: v } })}
                />
                <TextField
                  label="Trace ID field"
                  placeholder="Use langfuse_url"
                  help="Optional output path for a bare ID"
                  value={l.field}
                  isDisabled={disabled}
                  onChange={(field) => patch({ langfuse: { ...l, field } })}
                />
                {credential('lf_public', 'Public key')}
                {credential('lf_secret', 'Secret key')}
                <TextField
                  label="Langfuse trace ID for testing"
                  value={lf}
                  isDisabled={disabled}
                  onChange={setLf}
                  help="Used only for the connection test"
                />
              </div>
            </Disclosure>
            <Disclosure
              title="Datadog"
              summary={d.enabled ? d.service || 'All services' : 'APM spans by trace ID'}
              aside={
                <Switch
                  aria-label="Use Datadog"
                  isDisabled={disabled}
                  isSelected={d.enabled}
                  onChange={(enabled) => patch({ datadog: { ...d, enabled } })}
                />
              }
              key={'dd' + d.enabled}
              defaultOpen={d.enabled}
            >
              <div className={styles.formRow}>
                <TextField
                  label="Datadog API base URL"
                  placeholder="https://api.datadoghq.com"
                  value={d.url}
                  isDisabled={disabled}
                  onChange={(url) => patch({ datadog: { ...d, url } })}
                />
                <TextField
                  label="Datadog trace ID field"
                  value={d.field}
                  help="Path inside each pass output, such as trace.id"
                  isDisabled={disabled}
                  onChange={(field) => patch({ datadog: { ...d, field } })}
                />
                <TextField
                  label="Service"
                  placeholder="All services"
                  value={d.service}
                  isDisabled={disabled}
                  onChange={(service) => patch({ datadog: { ...d, service } })}
                />
                <NumberField
                  label="Lookback in hours"
                  value={d.hours}
                  minValue={1}
                  maxValue={720}
                  isDisabled={disabled}
                  onChange={(hours) => patch({ datadog: { ...d, hours } })}
                />
                {credential('dd_api', 'API key')}
                {credential('dd_app', 'Application key')}
                <TextField
                  label="Datadog trace ID for testing"
                  value={dd}
                  isDisabled={disabled}
                  onChange={setDd}
                  help="Used only for the connection test"
                />
              </div>
            </Disclosure>
            <Disclosure
              title="Dataiku"
              summary={s.enabled ? s.database : 'Read-only Impala queries'}
              aside={
                <Switch
                  aria-label="Use Dataiku"
                  isDisabled={disabled}
                  isSelected={s.enabled}
                  onChange={(enabled) =>
                    patch({ dataiku: { ...s, enabled }, require_probe: enabled && c.require_probe })
                  }
                />
              }
              key={'dss' + s.enabled}
              defaultOpen={s.enabled}
            >
              <div className={styles.formRow}>
                <TextField
                  label="Dataiku DSS URL"
                  value={s.url}
                  isDisabled={disabled}
                  onChange={(url) => patch({ dataiku: { ...s, url } })}
                />
                <TextField
                  label="Database"
                  value={s.database}
                  isDisabled={disabled}
                  onChange={(database) => patch({ dataiku: { ...s, database } })}
                />
                <TextField
                  label="Approved views"
                  help="Comma-separated schema.table names"
                  value={s.views}
                  isDisabled={disabled}
                  onChange={(views) => patch({ dataiku: { ...s, views } })}
                />
                {credential('dss', 'Dataiku API key')}
              </div>
            </Disclosure>
            <Disclosure
              title="Run details"
              summary={
                q.run_details.enabled
                  ? q.run_details.scope === 'project'
                    ? 'Any run of this project'
                    : 'The investigated run'
                  : 'Read run facts from Qym on request'
              }
              aside={
                <Switch
                  aria-label="Allow run details"
                  isDisabled={disabled || barred('run_details')}
                  isSelected={q.run_details.enabled}
                  onChange={(enabled) => patch({ qym: { ...q, run_details: { ...q.run_details, enabled } } })}
                />
              }
              key={'rd' + q.run_details.enabled}
              defaultOpen={q.run_details.enabled}
            >
              <Stack gap="sm">
                {barred('run_details') ? notAllowed : null}
                <Text variant="sm">
                  The agent can read the run summary, the item list and single items. It reads with the access
                  of the person who started the investigation.
                </Text>
                {q.run_details.enabled &&
                q.run_details.scope === 'project' &&
                c.mcp.some((m) => m.enabled) ? (
                  <InlineNotice tone="warning" lead="Other runs can leave Qym.">
                    The agent can pass what it reads from any run of this project to the enabled MCP tools.
                    Keep this scope only with read-only tools you trust.
                  </InlineNotice>
                ) : null}
                <div className={styles.formRow}>
                  <Select
                    label="Run details available to"
                    items={[
                      { key: 'both', label: 'Both agents' },
                      { key: 'investigator', label: 'Investigator' },
                      { key: 'reviewer', label: 'Reviewer' },
                    ]}
                    isDisabled={disabled}
                    value={q.run_details.audience}
                    onChange={(v) =>
                      patch({ qym: { ...q, run_details: { ...q.run_details, audience: String(v) } } })
                    }
                  />
                  <Select
                    label="Runs it can read"
                    items={[
                      { key: 'run', label: 'The investigated run' },
                      { key: 'project', label: 'Any run of this project' },
                    ]}
                    isDisabled={disabled}
                    value={q.run_details.scope}
                    onChange={(v) =>
                      patch({ qym: { ...q, run_details: { ...q.run_details, scope: String(v) } } })
                    }
                  />
                </div>
                <TextField
                  label="Run config and metadata keys it may read"
                  help="Comma-separated top-level keys. Leave empty to withhold run config, versioning and item metadata."
                  isDisabled={disabled}
                  value={detailKeys ?? q.run_details.keys.join(', ')}
                  onChange={(text) => {
                    setDetailKeys(text);
                    const keys = [
                      ...new Set(
                        text
                          .split(',')
                          .map((k) => k.trim())
                          .filter(Boolean),
                      ),
                    ];
                    patch({ qym: { ...q, run_details: { ...q.run_details, keys } } });
                  }}
                />
              </Stack>
            </Disclosure>
            <Disclosure
              title="Commit results"
              summary={
                q.commit_results.enabled
                  ? 'Up to ' + q.commit_results.max_records + ' records per item'
                  : 'Let the investigator record verified findings'
              }
              aside={
                <Switch
                  aria-label="Allow committing results"
                  isDisabled={disabled || barred('commit_results')}
                  isSelected={q.commit_results.enabled}
                  onChange={(enabled) =>
                    patch({ qym: { ...q, commit_results: { ...q.commit_results, enabled } } })
                  }
                />
              }
              key={'cr' + q.commit_results.enabled}
              defaultOpen={q.commit_results.enabled}
            >
              <Stack gap="sm">
                {barred('commit_results') ? notAllowed : null}
                <Text variant="sm">
                  The investigator records its findings in Qym while it works. Qym checks each record against
                  the taxonomy, the failing passes and the evidence of the session, and writes all records of
                  a call or none. Findings still go through the independent review.
                </Text>
                <div className={styles.formRow}>
                  <NumberField
                    label="Records per item"
                    minValue={1}
                    maxValue={100}
                    step={1}
                    value={q.commit_results.max_records}
                    isDisabled={disabled}
                    onChange={(max_records) =>
                      patch({ qym: { ...q, commit_results: { ...q.commit_results, max_records } } })
                    }
                  />
                </div>
              </Stack>
            </Disclosure>
            <Checkbox
              isSelected={c.require_product}
              isDisabled={disabled}
              onChange={(require_product) => patch({ require_product })}
            >
              Require a product trace for each diagnosed pass
            </Checkbox>
            <Checkbox
              isSelected={c.require_probe}
              isDisabled={disabled || !s.enabled}
              onChange={(require_probe) => patch({ require_probe })}
            >
              Require a Dataiku query for each diagnosis
            </Checkbox>
            <Checkbox isSelected={c.code} isDisabled={disabled} onChange={(code) => patch({ code })}>
              Allow the investigator to run Python in its isolated workspace
            </Checkbox>
          </Stack>
        </TabPanel>
        <TabPanel id="MCP servers">
          <Stack>
            {warning}
            <Text variant="sm">
              Add a Streamable HTTP endpoint. Save and test connections to discover tools. Only selected tools
              are available to agents. Use read-only accounts.
            </Text>
            {c.mcp.map((server, i) => {
              const names = saved.config.mcp.some(
                (item) => item.name === server.name && item.url === server.url,
              )
                ? (check.tools?.[server.name] ?? [])
                : [];
              return (
                <Stack key={i}>
                  <Stack direction="row" align="center" wrap justify="space-between">
                    <Switch
                      isDisabled={disabled}
                      isSelected={server.enabled}
                      onChange={(enabled) => editServer(i, { enabled })}
                    >
                      {'Server ' + (i + 1)}
                    </Switch>
                    <Button
                      variant="danger"
                      isDisabled={disabled}
                      onPress={() => patch({ mcp: c.mcp.filter((_, j) => i !== j) })}
                    >
                      Remove server
                    </Button>
                  </Stack>
                  <div className={styles.formRow}>
                    <TextField
                      label="Server name"
                      help="Lowercase letters, digits and underscores"
                      value={server.name}
                      isDisabled={disabled}
                      onChange={(name) => editServer(i, { name, tools: [] })}
                    />
                    <TextField
                      label="MCP endpoint"
                      placeholder="https://tools.internal/mcp"
                      value={server.url}
                      isDisabled={disabled}
                      onChange={(url) => editServer(i, { url, tools: [] })}
                    />
                    {credential('mcp_' + server.name, 'Bearer token')}
                    <Select
                      label="Available to"
                      items={[
                        { key: 'both', label: 'Both agents' },
                        { key: 'investigator', label: 'Investigator' },
                        { key: 'reviewer', label: 'Reviewer' },
                      ]}
                      isDisabled={disabled}
                      value={server.audience}
                      onChange={(v) => editServer(i, { audience: String(v) })}
                    />
                  </div>
                  <Text variant="sm">
                    {server.tools.length ? server.tools.length + ' selected' : 'No tools selected'}
                  </Text>
                  <Stack direction="row" wrap>
                    {[...new Set([...names, ...server.tools])].map((tool) => (
                      <Checkbox
                        key={tool}
                        isDisabled={disabled || (!server.tools.includes(tool) && server.tools.length >= 24)}
                        isSelected={server.tools.includes(tool)}
                        onChange={(selected) =>
                          editServer(i, {
                            tools: selected
                              ? [...server.tools, tool]
                              : server.tools.filter((t) => t !== tool),
                          })
                        }
                      >
                        {tool}
                      </Checkbox>
                    ))}
                  </Stack>
                </Stack>
              );
            })}
            <Stack direction="row">
              <Button
                isDisabled={disabled || c.mcp.length >= 8}
                onPress={() =>
                  patch({
                    mcp: [...c.mcp, { enabled: true, name: '', url: '', tools: [], audience: 'both' }],
                  })
                }
              >
                Add MCP server
              </Button>
            </Stack>
          </Stack>
        </TabPanel>
        <TabPanel id="Knowledge">
          <Stack>
            <Stack direction="row" align="center" wrap>
              <Select
                label="Reference"
                hideLabel
                value={page}
                items={['Method', 'Taxonomy', 'Examples'].map((key) => ({ key, label: key }))}
                onChange={(v) => setPage(String(v))}
              />
              {page === 'Taxonomy' ? (
                <Button isDisabled={disabled || !taxonomy} onPress={() => patch({ taxonomy })}>
                  Copy project categories
                </Button>
              ) : null}
              <FileTrigger
                acceptedFileTypes={['.txt', '.md', '.csv']}
                onSelect={async (files) => {
                  const file = files?.[0];
                  if (!file) return;
                  if (file.size > 500000) {
                    setError('Choose a text file under 500 KB.');
                    return;
                  }
                  const text = await file.text();
                  patch({ [page.toLowerCase()]: text });
                }}
              >
                <Button isDisabled={disabled}>Import text</Button>
              </FileTrigger>
              <FileTrigger
                acceptedFileTypes={['.json']}
                onSelect={async (files) => {
                  const file = files?.[0];
                  if (!file) return;
                  try {
                    if (file.size > 1200000) throw new Error();
                    const data = JSON.parse(await file.text());
                    for (const key of ['method', 'taxonomy', 'examples', 'investigator', 'reviewer'])
                      if (typeof data?.[key] !== 'string') throw new Error();
                    patch({
                      method: data.method,
                      taxonomy: data.taxonomy,
                      examples: data.examples,
                      sql_method: true,
                      investigator: { ...c.investigator, prompt: data.investigator },
                      reviewer: { ...c.reviewer, prompt: data.reviewer },
                    });
                    toast.show(
                      'Imported instructions, method, taxonomy and examples. Review before saving.',
                      { tone: 'success' },
                    );
                  } catch {
                    setError('Choose a valid SQL profile JSON exported by the Qym importer.');
                  }
                }}
              >
                <Button isDisabled={disabled}>Import SQL profile</Button>
              </FileTrigger>
            </Stack>
            {page === 'Method' ? (
              <Textarea
                label="Shared investigation method"
                rows={12}
                value={c.method}
                isReadOnly={disabled}
                onChange={(method) => patch({ method })}
                help="Both roles receive this guidance alongside their instructions."
              />
            ) : page === 'Taxonomy' ? (
              <Textarea
                label="Allowed classifications"
                rows={12}
                mono
                value={c.taxonomy}
                isReadOnly={disabled}
                onChange={(v) => patch({ taxonomy: v })}
                help="One Category > Subcategory per line. Unclassified > Indeterminate is always available."
              />
            ) : (
              <Textarea
                label="Reference examples"
                rows={12}
                value={c.examples}
                isReadOnly={disabled}
                onChange={(examples) => patch({ examples })}
                help="Paste reviewed examples or import Markdown or CSV. Both agents can inspect the full file."
              />
            )}
            <Checkbox
              isSelected={c.sql_method}
              isDisabled={disabled}
              onChange={(sql_method) => patch({ sql_method })}
            >
              Check text-to-SQL rule transfer between retrieval and generation
            </Checkbox>
            {c.sql_method ? (
              <div className={styles.formRow}>
                <TextField
                  label="Retrieval span"
                  value={c.retrieval_stage}
                  isDisabled={disabled}
                  onChange={(retrieval_stage) => patch({ retrieval_stage })}
                />
                <TextField
                  label="Generation span"
                  value={c.generation_stage}
                  isDisabled={disabled}
                  onChange={(generation_stage) => patch({ generation_stage })}
                />
                <TextField
                  label="Complete rules field"
                  value={c.rules_field}
                  isDisabled={disabled}
                  onChange={(rules_field) => patch({ rules_field })}
                />
              </div>
            ) : null}
          </Stack>
        </TabPanel>
        <TabPanel id="Limits">
          <Stack>
            <div className={styles.formRow}>
              {limits.map(([key, label, min, max]) => (
                <NumberField
                  key={key}
                  label={label}
                  minValue={min}
                  maxValue={max}
                  step={1}
                  value={c[key] ?? 1}
                  isDisabled={disabled}
                  onChange={(v) => patch({ [key]: v })}
                />
              ))}
            </div>
            <Checkbox
              isSelected={c.legacy_binary}
              isDisabled={disabled}
              onChange={(legacy_binary) => patch({ legacy_binary })}
            >
              Use 1 as the pass threshold for older binary accuracy runs
            </Checkbox>
          </Stack>
        </TabPanel>
      </Tabs>
      {!readOnly ? (
        <Checkbox isDisabled={disabled || pending} isSelected={smoke} onChange={setSmoke}>
          Include an OpenCode workspace test with synthetic data
        </Checkbox>
      ) : null}
      {error ? <div role="alert">{error}</div> : null}
      {check.status && !dirty ? (
        <Stack gap="sm" aria-live="polite">
          <Stack direction="row" align="center" wrap>
            <Text variant="md">Last test</Text>
            <Tag
              tone={check.status === 'Passed' ? 'success' : check.status === 'Failed' ? 'danger' : undefined}
            >
              {pending || !['Running', 'Queued'].includes(check.status)
                ? check.status
                : 'Timed out · check the worker'}
            </Tag>
          </Stack>
          {check.results?.map((r, i) => (
            <Stack key={i} direction="row" align="center" wrap>
              <Tag tone={r.ok ? 'success' : 'danger'}>{r.ok ? 'Passed' : 'Failed'}</Tag>
              <Text>{r.name}</Text>
              <Text variant="sm">{r.detail}</Text>
            </Stack>
          ))}
        </Stack>
      ) : null}
      <ConfirmDialog
        open={confirmSave}
        onOpenChange={setConfirmSave}
        title="Save and cancel running investigations?"
        description={
          (saved.running === 1 ? '1 investigation is' : saved.running + ' investigations are') +
          ' running in this project. Saving new settings cancels ' +
          (saved.running === 1 ? 'it.' : 'them.')
        }
        confirmLabel="Save and cancel"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          setConfirmSave(false);
          void submit();
        }}
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(o) => !o && blocker.state === 'blocked' && blocker.reset()}
        title="Discard unsaved settings?"
        description="The agent settings have unsaved changes."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
      />
    </SettingsCard>
  );
}

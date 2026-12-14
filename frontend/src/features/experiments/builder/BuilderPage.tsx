import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useProjectContext, useDocumentTitle } from '@/features/shell';
import { fullWidth } from '@/features/shell/layout';
import { runPath } from '@/app/routes';
import { api, errorSentence } from '@/lib/http';
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  LinkButton,
  PageHeader,
  SegmentedControl,
  Select,
  Skeleton,
  TabPanel,
  Tabs,
  Text,
  Textarea,
  TextField,
} from '@/ui';
import { ExperimentsTabs } from '../ExperimentsTabs';
import { PythonEditor } from './PythonEditor';
import {
  emptySpec,
  metrics,
  parseLike,
  print,
  starter,
  type Catalog,
  type Checks,
  type Job,
  type Revision,
  type Sample,
  type Spec,
} from './source';
import styles from './Builder.module.css';

type Action = 'save' | 'publish' | 'preview' | 'rescore' | 'run';
const active = (job?: Job) => !!job && ['queued', 'running', 'stopping'].includes(job.status);

export function BuilderPage() {
  const { project } = useProjectContext();
  useDocumentTitle(project.name + ' · Evaluations');
  const base = '/v1/projects/' + encodeURIComponent(project.id) + '/evaluations';
  const catalog = useQuery({ queryKey: [base], queryFn: () => api.get<Catalog>(base) });
  return (
    <div className={fullWidth}>
      <PageHeader
        title="Evaluations"
        description="Write a task, test it on one item and publish it for your team."
        tabs={<ExperimentsTabs current="evaluations" />}
      />
      {catalog.data ? (
        catalog.data.versions.length ? (
          <Workspace key={base} base={base} catalog={catalog.data} refresh={() => void catalog.refetch()} />
        ) : (
          <EmptyState
            title="No eligible dataset"
            body="Publish a project-wide dataset to start. Private test sets stay outside the editor."
          />
        )
      ) : catalog.isError ? (
        <Text tone="danger">{errorSentence(catalog.error)}</Text>
      ) : (
        <Skeleton kind="cards" count={3} height={480} />
      )}
    </div>
  );
}

function Workspace({ base, catalog, refresh }: { base: string; catalog: Catalog; refresh: () => void }) {
  const { slug, readOnly } = useProjectContext();
  const [draft, setDraft] = useState(() => emptySpec(catalog.versions[0]?.id ?? ''));
  const [source, setSource] = useState('');
  const locked = !!source;
  const [tab, setTab] = useState('task');
  const [offset, setOffset] = useState(0);
  const [custom, setCustom] = useState<Record<string, string> | null>(null);
  const [expected, setExpected] = useState('');
  const [variables, setVariables] = useState(print(draft.variables));
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<Action | null>(null);
  const [preview, setPreview] = useState<{ id: string; key: string; taskKey: string } | null>(null);
  const [current, setCurrent] = useState('');
  const [stream, setStream] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [manualTask, setManualTask] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const version = catalog.versions.find((v) => v.id === draft.version_id);
  const sample = useQuery({
    queryKey: [base, 'sample', draft.version_id, offset],
    queryFn: ({ signal }) =>
      api.get<Sample>(
        base + '/sample?version_id=' + encodeURIComponent(draft.version_id) + '&offset=' + offset,
        { signal },
      ),
    retry: false,
  });
  const row = sample.data;
  const fields = Object.keys(row?.inputs ?? {});
  const spec = { ...draft, task: !manualTask && !locked && row ? starter(fields) : draft.task };
  let invalid = '';
  try {
    const obj: unknown = JSON.parse(variables);
    if (
      !obj ||
      typeof obj !== 'object' ||
      Array.isArray(obj) ||
      Object.values(obj).some((v) => !['boolean', 'number', 'string'].includes(typeof v))
    )
      throw Error();
    spec.variables = obj as Spec['variables'];
  } catch {
    invalid = 'Enter a JSON object with text, number or boolean values.';
  }
  const key = JSON.stringify(spec);
  const taskKey = JSON.stringify([spec.task, spec.version_id, spec.variables, offset, custom, expected]);
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty]);
  const [checked, setChecked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setChecked(key), 350);
    return () => clearTimeout(timer);
  }, [key]);
  const check = useQuery({
    queryKey: [base, 'check', checked],
    queryFn: ({ signal }) => api.post<Checks>(base + '/check', JSON.parse(checked), { signal }),
    enabled: !!row && !!checked && checked === key && !!spec.name && !invalid,
    retry: false,
    gcTime: 10000,
  });
  const lint = key === checked ? check.data : undefined;
  const status = useQuery({
    queryKey: [base, 'job', current],
    enabled: !!current,
    queryFn: () => api.get<Job>(base + '/attempts/' + current),
    refetchInterval: (q) => (active(q.state.data) ? 1600 : false),
  });
  const job = status.data;
  const open = useMutation({
    mutationFn: async (id: string) => (id ? api.get<Revision>(base + '/revisions/' + id) : null),
    onSuccess: (rev) => {
      const next = rev?.spec ?? emptySpec(catalog.versions[0]?.id ?? '');
      setDraft(next);
      setManualTask(!!rev);
      setVariables(print(next.variables));
      setSource(rev?.published ? rev.id : '');
      setOffset(0);
      setCustom(null);
      setExpected('');
      setCurrent('');
      setPreview(null);
      setNotice('');
      setTab('task');
      setDirty(false);
      setGeneration((n) => n + 1);
    },
  });
  function select(id: string) {
    if (dirty) setSwitchTo(id);
    else open.mutate(id);
  }
  function edit(change: Partial<Spec>) {
    if (change.task !== undefined) setManualTask(true);
    setDraft({ ...spec, ...change });
    setNotice('');
    setDirty(true);
  }
  const submit = useMutation({
    mutationFn: async (action: Action) => {
      let item;
      if ((action === 'preview' || action === 'rescore') && custom && row) {
        item = {
          inputs: Object.fromEntries(fields.map((k) => [k, parseLike(custom[k] ?? '', row.inputs[k])])),
          expected: parseLike(expected, row.expected),
        };
      }
      const response = await api.post<{ id: string }>(base, {
        action,
        spec,
        custom: item,
        offset,
        source: action === 'run' ? source : preview?.id,
      });
      return { action, id: response.id, key, taskKey };
    },
    onSuccess: (result) => {
      refresh();
      if (result.action === 'save' || result.action === 'publish') {
        setNotice(result.action === 'save' ? 'Draft saved' : 'Published to this project');
        setDirty(false);
        if (result.action === 'publish') setSource(result.id);
      } else {
        setCurrent(result.id);
        setNotice('');
        if (result.action === 'preview') setPreview(result);
      }
    },
  });
  const stop = useMutation({
    mutationFn: () => api.post(base + '/attempts/' + current + '/cancel'),
    onSuccess: () => void status.refetch(),
  });
  const busy = submit.isPending || open.isPending || active(job) || (!!current && status.isPending);
  const canUse =
    !!catalog.enabled &&
    !readOnly &&
    !busy &&
    !!row &&
    !invalid &&
    !!lint &&
    !lint.task.error &&
    (!spec.metrics.includes('custom') || !lint.score.error) &&
    !!spec.metrics.length;
  const tested =
    preview?.id === job?.id &&
    job?.status === 'completed' &&
    preview?.key === key &&
    preview?.taskKey === taskKey;
  const canRescore = preview && preview.taskKey === taskKey && job?.status === 'completed';
  const unused = lint?.unused.join(', ');
  const usedFields = tab === 'score' ? lint?.score.used : lint?.task.used;
  const issue = tab === 'score' ? lint?.score : lint?.task;
  const failure = sample.error ?? open.error ?? submit.error ?? stop.error ?? status.error ?? check.error;
  function action(a: Action) {
    if (a === 'run' || a === 'publish' || (a === 'save' && unused)) setPending(a);
    else submit.mutate(a);
  }
  function mode(next: string) {
    setCustom(
      next === 'custom' && row ? Object.fromEntries(fields.map((k) => [k, print(row.inputs[k])])) : null,
    );
    setExpected(next === 'custom' ? print(row?.expected) : '');
  }
  return (
    <div className={styles.stack}>
      <div className={styles.bar}>
        <div className={styles.row}>
          <Select
            label="Open evaluation"
            hideLabel
            placeholder="Open saved evaluation"
            value={source || null}
            width={230}
            items={catalog.revisions.map((r) => ({
              key: r.id,
              label: r.name + ' · ' + (r.published ? 'Published' : 'Draft') + ' · ' + r.id.slice(0, 6),
            }))}
            onChange={(id) => select(String(id))}
            isDisabled={!catalog.revisions.length || busy}
          />
          <Button onPress={() => select('')} isDisabled={busy}>
            New
          </Button>
          <TextField
            label="Evaluation name"
            hideLabel
            value={spec.name}
            onChange={(name) => edit({ name })}
            isReadOnly={locked || readOnly || submit.isPending}
            maxLength={160}
          />
          <Text variant="sm" tone={locked ? 'accent' : 'muted'}>
            {locked ? 'Published' : dirty ? 'Unsaved changes' : 'Draft'}
          </Text>
        </div>
        <div className={styles.row}>
          {locked ? (
            <Button
              onPress={() => {
                setSource('');
                setManualTask(true);
                edit({ name: spec.name.slice(0, 153) + ' copy' });
              }}
              isDisabled={busy || readOnly}
            >
              Fork
            </Button>
          ) : (
            <>
              <Button
                isDisabled={busy || readOnly || !spec.name || !!invalid || !row || !lint}
                onPress={() => action('save')}
              >
                Save draft
              </Button>
              {catalog.manager && (
                <Button
                  variant="primary"
                  isDisabled={!tested || !canUse}
                  disabledReason="Run this revision successfully before publishing"
                  onPress={() => action('publish')}
                >
                  Publish
                </Button>
              )}
            </>
          )}
          <Button
            variant={locked || catalog.manager ? 'accent' : 'primary'}
            isDisabled={!canUse}
            onPress={() => action('preview')}
          >
            Run once
          </Button>
          {locked && (
            <Button variant="primary" isDisabled={!canUse} onPress={() => action('run')}>
              Run experiment
            </Button>
          )}
        </div>
      </div>
      {!catalog.enabled && (
        <Text tone="warning">Execution is disabled. You can edit, check syntax and save drafts.</Text>
      )}
      {failure && (
        <Text role="alert" tone="danger">
          {errorSentence(failure)}
        </Text>
      )}
      {notice && (
        <Text role="status" tone="success">
          {notice}
        </Text>
      )}
      <Card flush>
        <div className={styles.grid}>
          <div className={styles.rail}>
            <Select
              label="Dataset version"
              wrapValue
              value={spec.version_id}
              isDisabled={locked || busy || readOnly}
              onChange={(id) => {
                edit({ version_id: String(id) });
                setCustom(null);
                setExpected('');
                setOffset(0);
                setCurrent('');
                setPreview(null);
              }}
              items={catalog.versions.map((v) => ({ key: v.id, label: v.label }))}
            />
            <SegmentedControl
              label="Test input"
              options={[
                { value: 'dataset', label: 'Existing item' },
                { value: 'custom', label: 'Custom' },
              ]}
              value={custom ? 'custom' : 'dataset'}
              onChange={mode}
            />
            {row ? (
              <>
                {!custom && (
                  <div className={styles.bar}>
                    <Button isDisabled={offset === 0 || busy} onPress={() => setOffset(offset - 1)}>
                      Previous
                    </Button>
                    <Text mono variant="sm">
                      {offset + 1} / {version?.count}
                    </Text>
                    <Button
                      isDisabled={busy || offset + 1 >= (version?.count ?? 0)}
                      onPress={() => setOffset(offset + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
                <div className={styles.bar}>
                  <Text variant="lg">Inputs</Text>
                  <Text variant="sm" tone="secondary">
                    {usedFields
                      ? fields.filter((k) => usedFields.includes(k)).length + ' of ' + fields.length + ' used'
                      : row.id}
                  </Text>
                </div>
                {fields.map((k) => {
                  const used = usedFields?.includes(k);
                  return (
                    <div className={styles.field} key={k}>
                      <div className={styles.bar}>
                        <Text mono weight={600} tone={used === false ? 'muted' : 'primary'}>
                          {k}{' '}
                          <Text as="span" variant="sm" tone="muted">
                            {Array.isArray(row.inputs[k]) ? 'array' : typeof row.inputs[k]}
                          </Text>
                        </Text>
                        <Text variant="sm" tone={used ? 'success' : 'muted'}>
                          {used === undefined ? '—' : used ? '✓ Used' : 'Unused'}
                        </Text>
                      </div>
                      {custom ? (
                        <Textarea
                          label={k}
                          hideLabel
                          rows={2}
                          value={custom[k]}
                          onChange={(v) => setCustom({ ...custom, [k]: v })}
                        />
                      ) : (
                        <Text dir="auto" tone="secondary">
                          {print(row.inputs[k])}
                        </Text>
                      )}
                    </div>
                  );
                })}
                <div className={styles.field}>
                  <Text variant="md" weight={600}>
                    Expected output
                  </Text>
                  {custom ? (
                    <Textarea
                      label="Expected output"
                      hideLabel
                      rows={2}
                      value={expected}
                      onChange={setExpected}
                    />
                  ) : (
                    <Text dir="auto">{print(row.expected)}</Text>
                  )}
                  <Text tone="muted" variant="sm">
                    Passed to metrics only
                  </Text>
                </div>
              </>
            ) : (
              !sample.error && <Skeleton kind="rows" rows={5} />
            )}
          </div>
          <div className={styles.editor}>
            <Tabs
              label="Workspace"
              fitNarrow
              selected={tab}
              onSelect={setTab}
              items={[
                { id: 'task', label: 'Task' },
                { id: 'score', label: 'Custom metric' },
                { id: 'metrics', label: 'Metrics', count: spec.metrics.length },
                { id: 'variables', label: 'Variables' },
              ]}
            >
              <TabPanel id={tab}>
                {tab === 'metrics' ? (
                  <div className={styles.rail}>
                    <Text variant="lg">Choose metrics</Text>
                    {metrics.map(([id, label, help]) => (
                      <div key={id} className={styles.field}>
                        <Checkbox
                          isSelected={spec.metrics.includes(id)}
                          isDisabled={locked || readOnly}
                          onChange={(on) =>
                            edit({
                              metrics: on ? [...spec.metrics, id] : spec.metrics.filter((x) => x !== id),
                            })
                          }
                        >
                          {label}
                        </Checkbox>
                        <Text tone="secondary">{help}</Text>
                      </div>
                    ))}
                  </div>
                ) : tab === 'variables' ? (
                  <div className={styles.rail}>
                    <Text variant="lg">Experiment variables</Text>
                    <Text tone="secondary">
                      Read these values through config. Anyone running a published evaluation can change their
                      values. Keep secrets out of code and variables.
                    </Text>
                    {locked ? (
                      Object.entries(spec.variables).map(([k, v]) =>
                        typeof v === 'boolean' ? (
                          <Checkbox
                            key={k}
                            isSelected={v}
                            onChange={(x) => setVariables(print({ ...spec.variables, [k]: x }))}
                          >
                            {k}
                          </Checkbox>
                        ) : (
                          <TextField
                            key={k}
                            label={k}
                            value={String(v)}
                            onChange={(x) => {
                              const next = typeof v === 'number' ? Number(x) : x;
                              if (typeof next === 'string' || Number.isFinite(next))
                                setVariables(print({ ...spec.variables, [k]: next }));
                            }}
                          />
                        ),
                      )
                    ) : (
                      <Textarea
                        label="Default values · JSON"
                        rows={9}
                        mono
                        dir="ltr"
                        value={variables}
                        errorMessage={invalid}
                        isInvalid={!!invalid}
                        isReadOnly={readOnly}
                        onChange={(v) => {
                          edit({});
                          setVariables(v);
                        }}
                      />
                    )}
                  </div>
                ) : (
                  <>
                    <div className={styles.file}>
                      <Text mono variant="sm">
                        {tab}.py
                      </Text>
                      {tab === 'task' ? (
                        <Button
                          variant="text"
                          isDisabled={locked || readOnly || !row}
                          onPress={() => setStream(true)}
                        >
                          Use streaming template
                        </Button>
                      ) : (
                        <Checkbox
                          isDisabled={locked || readOnly}
                          isSelected={spec.metrics.includes('custom')}
                          onChange={(on) =>
                            edit({
                              metrics: on
                                ? [...spec.metrics, 'custom']
                                : spec.metrics.filter((m) => m !== 'custom'),
                            })
                          }
                        >
                          Include in run
                        </Checkbox>
                      )}
                    </div>
                    <PythonEditor
                      key={tab + generation}
                      file={tab + '.py'}
                      issue={issue}
                      locked={locked || readOnly || submit.isPending}
                      value={tab === 'task' ? spec.task : spec.score}
                      onChange={(v) => edit(tab === 'task' ? { task: v } : { score: v })}
                    />
                    <div className={styles.file} aria-live="polite">
                      {issue?.error ? (
                        <Text tone="danger">
                          Line {issue.line} · {issue.error}
                        </Text>
                      ) : (
                        <Text variant="sm" tone={issue ? 'success' : 'muted'}>
                          {issue ? 'Syntax valid' : 'Checking syntax…'}
                        </Text>
                      )}
                      {unused && !lint?.task.error && (
                        <Text variant="sm" tone="warning">
                          Unused in task · {unused}
                        </Text>
                      )}
                      {tab === 'score' && (
                        <Button
                          isDisabled={!canUse || !canRescore || !spec.metrics.includes('custom')}
                          onPress={() => action('rescore')}
                        >
                          Test on saved output
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </TabPanel>
            </Tabs>
            <div className={styles.file}>
              <Text variant="sm" tone="secondary">
                Python 3.12 · HTTPX · sse(response)
              </Text>
              <Text variant="sm" tone="muted">
                Packages installed from Nexus at build time
              </Text>
            </div>
          </div>
          <div className={styles.rail}>
            <div className={styles.bar}>
              <Text variant="lg">{job?.kind === 'run' ? 'Experiment' : 'Test result'}</Text>
              {job && (
                <Text
                  tone={
                    job.status === 'completed' ? 'success' : job.status === 'failed' ? 'danger' : 'secondary'
                  }
                >
                  {job.status}
                </Text>
              )}
            </div>
            {job ? (
              <Result
                job={job}
                slug={slug}
                cancel={() => stop.mutate()}
                stale={job.kind === 'preview' && !tested && job.status === 'completed'}
              />
            ) : (
              <Text tone="secondary">
                Run one item to inspect the output, scores and logs before starting a full experiment.
              </Text>
            )}
            <div className={styles.field}>
              <Text weight={600}>Recent attempts</Text>
              {catalog.jobs.length ? (
                <Select
                  label="Attempt history"
                  hideLabel
                  placeholder="View a previous result"
                  value={catalog.jobs.some((j) => j.id === current) ? current : null}
                  items={catalog.jobs.map((j) => ({
                    key: j.id,
                    label: j.name + ' · ' + j.kind + ' · ' + j.id.slice(0, 6),
                  }))}
                  onChange={(v) => setCurrent(String(v))}
                />
              ) : (
                <Text tone="muted">No attempts yet</Text>
              )}
            </div>
          </div>
        </div>
      </Card>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(v) => {
          if (!v) setPending(null);
        }}
        tone="accent"
        title={
          pending === 'run'
            ? 'Run on ' + version?.count + ' items?'
            : pending === 'publish'
              ? 'Publish this evaluation?'
              : 'Save with unused inputs?'
        }
        description={
          pending === 'run'
            ? 'The task will run once per enabled item with the selected variables.'
            : pending === 'publish'
              ? 'Project members can read the source and launch this version. Check for embedded credentials before publishing.'
              : 'You can still use these fields later.'
        }
        warning={unused ? 'Unused task inputs · ' + unused : undefined}
        confirmLabel={pending === 'run' ? 'Run experiment' : pending === 'publish' ? 'Publish' : 'Save draft'}
        onConfirm={() => {
          if (pending) submit.mutate(pending);
          setPending(null);
        }}
      />
      <ConfirmDialog
        open={stream}
        onOpenChange={setStream}
        title="Replace task.py?"
        description="This inserts an HTTPX streaming example. Replace its URL and adjust the event parser for your API."
        confirmLabel="Use template"
        tone="accent"
        onConfirm={() => {
          edit({ task: starter(fields, true) });
          setStream(false);
        }}
      />
      <ConfirmDialog
        open={switchTo !== null}
        onOpenChange={(v) => {
          if (!v) setSwitchTo(null);
        }}
        title="Discard unsaved changes?"
        confirmLabel="Discard"
        onConfirm={() => {
          open.mutate(switchTo ?? '');
          setSwitchTo(null);
        }}
      />
    </div>
  );
}

function Result({
  job,
  slug,
  cancel,
  stale,
}: {
  job: Job;
  slug: string;
  cancel: () => void;
  stale: boolean;
}) {
  const r = job.result;
  return (
    <>
      {active(job) && (
        <Button variant="danger" isDisabled={job.status === 'stopping'} onPress={cancel}>
          Cancel
        </Button>
      )}
      {stale && <Text tone="warning">From an earlier test</Text>}
      {r.error && <Text tone="danger">{r.error}</Text>}
      {job.kind === 'run' && (
        <Text>
          {job.position} processed · {r.errors ?? 0} errors
        </Text>
      )}
      {job.run_id && <LinkButton to={runPath(slug, job.run_id)}>Open run</LinkButton>}
      {'output' in r && (
        <div className={styles.output}>
          <Text variant="sm" tone="secondary">
            Task output · {r.latency_ms} ms
          </Text>
          <Text variant="lg" dir="auto">
            {print(r.output)}
          </Text>
        </div>
      )}
      {r.scores &&
        Object.entries(r.scores).map(([k, v]) => (
          <div key={k} className={styles.bar}>
            <Text>{metrics.find((m) => m[0] === k)?.[1]}</Text>
            <Text mono weight={600}>
              {v.toFixed(3)}
            </Text>
          </div>
        ))}
      {[
        ['Metadata', r.metadata],
        ['Stream · first 20 events', r.events],
        ['Score details', r.score_metadata],
        ['Logs', r.logs],
      ].map(([label, v]) =>
        v && Object.keys(v).length ? (
          <div className={styles.field} key={String(label)}>
            <Text weight={600}>{String(label)}</Text>
            <pre className={styles.code} dir="auto">
              {print(v)}
            </pre>
          </div>
        ) : null,
      )}
    </>
  );
}

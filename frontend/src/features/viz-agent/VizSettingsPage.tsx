import { useEffect, useMemo, useState } from 'react';
import { useBlocker, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useSaveVizSettings, useVizSettings, useVizSettingsVersion, vizKeys } from '@/api/vizAgent';
import { vizAgentPath } from '@/app/routes';
import { Name } from '@/features/performance/components/shared/Name';
import { useDocumentTitle } from '@/features/shell/hooks';
import { constrained } from '@/features/shell/layout';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { formatTableDate } from '@/lib/dates';
import { actionErrorMessage, ApiError } from '@/lib/http';
import { textDirAttrs } from '@/lib/text';
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  InlineNotice,
  PageHeader,
  Row,
  Stack,
  StateTag,
  TextField,
  TextLink,
} from '@/ui';
import { WorkerHelp } from './components/SetupHelp';
import { WorkerStrip } from './components/shared';
import { formOf, sections, summaries, titles, validate, type Form } from './components/settings/form';
import { SectionFields } from './components/settings/SectionFields';
import styles from './components/settings/settings.module.css';
import type { SettingsPage } from './types';
import { VizSettingsSkeleton } from './VizSkeleton';

export function VizSettingsPage() {
  useDocumentTitle('Settings · Viz agent');
  const { slug, readOnly } = useProjectContext();
  const [params] = useSearchParams();
  const version = params.has('version') ? Number(params.get('version')) : null;
  const run = Number(params.get('run'));
  const query = useVizSettings(slug);
  const snapshot = useVizSettingsVersion(slug, version, run);
  if (query.isPending || (version !== null && snapshot.isPending)) return <VizSettingsSkeleton />;
  const pinned = snapshot.data?.values && { ...snapshot.data, values: snapshot.data.values };
  const unavailable = version !== null && !pinned;
  return (
    <div className={`${constrained} ${styles.page}`}>
      <PageHeader
        wrap
        title="Settings"
        description={
          version === null
            ? 'Save for the next run. Active runs keep their settings.'
            : `Settings version ${version}${run ? `, used by run ${run}` : ''}`
        }
        actions={
          version !== null && <TextLink to={vizAgentPath(slug, 'settings')}>Current settings</TextLink>
        }
      />
      <Stack>
        {query.isError ? (
          <ErrorState
            error={query.error}
            title="Could not load settings"
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {unavailable ? (
          <ErrorState
            error={snapshot.error}
            title="Could not load this settings version"
            notFoundTitle="Settings version not found"
            onRetry={() => void snapshot.refetch()}
          />
        ) : null}
        {query.data && !unavailable ? (
          <SettingsForm
            key={`${slug}:${version}:${run}`}
            page={query.data}
            pinned={pinned}
            slug={slug}
            editable={version === null && query.data.can.save && !readOnly}
            onRefresh={() => void query.refetch()}
          />
        ) : null}
      </Stack>
    </div>
  );
}

function SettingsForm({
  page,
  pinned,
  slug,
  editable,
  onRefresh,
}: {
  page: SettingsPage;
  pinned?: SettingsPage['current'];
  slug: string;
  editable: boolean;
  onRefresh: () => void;
}) {
  const [base, setBase] = useState(pinned ?? page.current);
  const [form, setForm] = useState(() => formOf(base.values));
  const [note, setNote] = useState('');
  const [restoring, setRestoring] = useState<number | null>(null);
  const [restored, setRestored] = useState<number | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<number | null>(null);
  const history = useVizSettingsVersion(slug, restoring);
  const save = useSaveVizSettings(slug);
  const client = useQueryClient();
  const baseline = useMemo(() => validate(formOf(base.values)), [base.values]);
  const { values, errors } = validate(form);
  // Invalid input can leave the parsed value unchanged. A saved validation issue isn't an edit.
  const changed = sections.filter(
    (key) =>
      errors[key] !== baseline.errors[key] ||
      JSON.stringify(values[key]) !== JSON.stringify(baseline.values[key]),
  );
  const selected = page.connections.some((c) => c.id === values.judge.connection_id);
  if (values.judge.connection_id && !selected)
    errors.judge = 'Choose a connection that still exists or select No connection.';
  const invalid = sections.filter((key) => errors[key]);
  const dirty = editable && (!!changed.length || !!note);
  const stale = !pinned && page.current.version !== base.version;
  const busy = save.isPending || history.isLoading;
  const disabled = !editable || busy;
  const summary = summaries(values);
  const running = page.running_version ?? page.worker.settings_version;
  const blocker = useBlocker(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // A refresh can replace a clean form. Keep the original version of an edit for the server's conflict check.
  if (stale && !dirty && !busy) {
    setBase(page.current);
    setForm(formOf(page.current.values));
  }
  if (restoring !== null && history.data?.version === restoring && history.data.values) {
    setForm(formOf(history.data.values));
    setRestored(restoring);
    setRestoring(null);
    setNote('');
  }
  function edit(next: Form) {
    if (!disabled) {
      setForm(next);
      save.reset();
    }
  }
  function discard() {
    setBase(page.current);
    setForm(formOf(page.current.values));
    setRestoring(null);
    setRestored(null);
    setNote('');
    save.reset();
  }
  function restore(version: number) {
    save.reset();
    setRestoring(version);
    setConfirmRestore(null);
    if (version === restoring) void history.refetch();
  }
  const blocked = stale
    ? 'Discard changes to load the latest version.'
    : invalid.length
      ? `Check ${invalid.map((key) => titles[key]).join(', ')}.`
      : !changed.length
        ? 'No settings have changed.'
        : '';
  function submit() {
    if (disabled || blocked) return;
    save.mutate(
      { values, note: note.trim(), based_on: base.version },
      {
        onSuccess: (saved) => {
          client.setQueriesData<SettingsPage>({ queryKey: vizKeys.settings(slug) }, (old) =>
            old && old.current.version > saved.current.version ? old : saved,
          );
          setBase(saved.current);
          setForm(formOf(saved.current.values));
          setNote('');
          setRestored(null);
          setRestoring(null);
        },
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) onRefresh();
        },
      },
    );
  }

  return (
    <Stack gap="lg">
      <WorkerStrip
        worker={{ ...page.worker, can_change_key: false }}
        runningVersion={running}
        items={[
          {
            label: 'Saved by',
            value: (
              <span className={styles.words}>
                {base.created_by ? <Name text={base.created_by} /> : base.version ? '—' : 'Built-in settings'}
              </span>
            ),
            sub: base.created_at ? formatTableDate(base.created_at) : undefined,
          },
          {
            label: 'This page',
            value: (
              <span className={styles.words}>
                {dirty
                  ? `Unsaved changes since v${base.version}`
                  : base.version
                    ? `Same as v${base.version}`
                    : 'Built-in settings'}
              </span>
            ),
          },
        ]}
      />
      {!editable ? (
        <InlineNotice tone="info">
          {pinned
            ? 'Read only. This version cannot be changed.'
            : 'Read only. A project manager can save settings.'}
        </InlineNotice>
      ) : null}
      {stale ? (
        <InlineNotice tone="warning">
          Someone saved v{page.current.version}. Your edits are still here. Discard them to load the new
          version.
        </InlineNotice>
      ) : null}
      <div className={styles.layout}>
        <Stack>
          <Stack gap="sm">
            {sections.map((section) => (
              <Card flush as="section" key={section} aria-label={titles[section]}>
                <Disclosure
                  layout="columns"
                  className={styles.disclosure}
                  title={
                    <span>
                      {titles[section]}{' '}
                      {errors[section] ? (
                        <StateTag tone="danger">Invalid</StateTag>
                      ) : changed.includes(section) ? (
                        <StateTag tone="neutral">Changed</StateTag>
                      ) : null}
                    </span>
                  }
                  summary={<span {...textDirAttrs(summary[section])}>{summary[section]}</span>}
                >
                  <Stack>
                    <SectionFields
                      section={section}
                      slug={slug}
                      page={page}
                      form={form}
                      values={values}
                      error={errors[section]}
                      onChange={edit}
                      disabled={disabled}
                    />
                    {errors[section] && !['instructions', 'answers', 'links'].includes(section) ? (
                      <InlineNotice tone="danger">{errors[section]}</InlineNotice>
                    ) : null}
                  </Stack>
                </Disclosure>
              </Card>
            ))}
          </Stack>
          {editable ? (
            <Card className={styles.save}>
              <Stack gap="sm">
                <span role="status" className={styles.help}>
                  {restored !== null ? `Loaded v${restored}. ` : ''}
                  {save.isSuccess && !dirty
                    ? `Saved v${save.data.current.version}.`
                    : changed.length
                      ? `${changed.length} section${changed.length === 1 ? '' : 's'} changed.`
                      : 'No changes yet.'}
                  {invalid.length ? ' ' + blocked : ''}
                </span>
                <Row wrap justify="flex-end">
                  <TextField
                    className={styles.grow}
                    label="Note"
                    help="Optional. Shown in the version list."
                    placeholder="What changed and why"
                    maxLength={2000}
                    isDisabled={busy}
                    value={note}
                    onChange={(text) => {
                      setNote(text);
                      save.reset();
                    }}
                  />
                  <Row gap="sm">
                    <Button isDisabled={busy || (!dirty && restored === null)} onPress={discard}>
                      Discard
                    </Button>
                    <Button
                      variant="primary"
                      isDisabled={busy || !!blocked}
                      disabledReason={blocked || undefined}
                      loading={save.isPending}
                      onPress={submit}
                    >
                      Save as v{base.version + 1}
                    </Button>
                  </Row>
                </Row>
                {save.isError ? (
                  <InlineNotice tone="danger">{actionErrorMessage('save settings', save.error)}</InlineNotice>
                ) : null}
              </Stack>
            </Card>
          ) : null}
        </Stack>
        <Stack>
          <Card
            as="aside"
            header={
              <CardTitle
                title="Versions"
                description={
                  editable ? 'Restore loads an old version here. Save it to use it again.' : undefined
                }
              />
            }
          >
            {page.versions.length ? (
              <Stack gap="sm">
                {page.versions.map((version) => (
                  <div className={styles.version} key={version.version}>
                    <strong>v{version.version}</strong>
                    <Stack gap="xs">
                      <strong {...textDirAttrs(version.note || '')}>{version.note || 'No note'}</strong>
                      <span className={styles.help}>
                        {version.created_by && <Name text={version.created_by} />}{' '}
                        {formatTableDate(version.created_at)}
                      </span>
                      {version.version === running ? (
                        <span>
                          <StateTag tone="success">In use</StateTag>
                        </span>
                      ) : null}
                    </Stack>
                    {version.version === page.current.version ? (
                      <span className={styles.help}>Latest</span>
                    ) : editable ? (
                      <Button
                        isDisabled={busy}
                        loading={history.isLoading && restoring === version.version}
                        aria-label={`Restore v${version.version}`}
                        onPress={() =>
                          dirty ? setConfirmRestore(version.version) : restore(version.version)
                        }
                      >
                        Restore
                      </Button>
                    ) : null}
                  </div>
                ))}
              </Stack>
            ) : (
              <span>No versions saved yet.</span>
            )}
            {restoring && (history.isError || (history.data && !history.data.values)) ? (
              <InlineNotice tone="danger">
                Could not load v{restoring}. Your settings are unchanged.
              </InlineNotice>
            ) : null}
          </Card>
          <WorkerHelp />
        </Stack>
      </div>
      <ConfirmDialog
        open={confirmRestore !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRestore(null);
        }}
        title={`Load v${confirmRestore}?`}
        description="This replaces your unsaved edits. The saved settings stay the same."
        confirmLabel="Restore"
        onConfirm={() => {
          if (confirmRestore !== null) restore(confirmRestore);
        }}
      />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset();
        }}
        title="Discard unsaved changes?"
        description="Leaving this page will discard your settings edits."
        tone="danger"
        cancelLabel="Keep editing"
        confirmLabel="Discard changes"
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
      />
    </Stack>
  );
}

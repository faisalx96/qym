import { useId, useState } from 'react';
import {
  ConnectionChangedError,
  useLlmConnections,
  useSaveLlmConnection,
  useTestLlmDraft,
  type LlmConnectionBody,
} from '@/api/projectSettings';
import type { LlmConnection } from '@/api/types';
import { ApiError, actionErrorMessage } from '@/lib/http';
import { keyHostChanged, KEY_FOR_NEW_HOST_ERROR } from '@/lib/keyHost';
import { useSubmitLock } from '@/lib/pending';
import {
  Button,
  Card,
  Checkbox,
  Dialog,
  ErrorState,
  Icon,
  Row,
  Skeleton,
  Stack,
  Text,
  TextField,
  useToast,
} from '@/ui';
import { useProjectContext } from '../ProjectContext';
import {
  ConnectionFields,
  httpsError,
  placeConnectionError,
  type ConnectionErrors,
} from './ConnectionFields';
import styles from './settings.module.css';

const KEEP = '__KEEP__';
/** What the server uses when a connection has no base URL. */
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

/** Mount while editing a project connection from a feature's versioned settings. */
export function ConnectionDialog({ connectionId, onClose }: { connectionId: string; onClose: () => void }) {
  const { project, canManage, readOnly } = useProjectContext();
  if (!canManage || readOnly) return null;
  return (
    <ConnectionDialogLoader
      key={`${project.id}:${connectionId}`}
      projectId={project.id}
      connectionId={connectionId}
      onClose={onClose}
    />
  );
}

function ConnectionDialogLoader({
  projectId,
  connectionId,
  onClose,
}: {
  projectId: string;
  connectionId: string;
  onClose: () => void;
}) {
  const list = useLlmConnections(projectId, { freshOnMount: true });
  // Capture only the opening response. Later list refreshes must leave the draft and its baseline together.
  const [initial, setInitial] = useState<LlmConnection | null>();
  if (initial === undefined && list.isFetchedAfterMount && list.isSuccess && !list.isFetching) {
    setInitial(list.data.find((connection) => connection.id === connectionId) ?? null);
  }
  if (initial) return <ProjectConnectionForm initial={initial} dialog onClose={onClose} />;

  return (
    <Dialog open title="Edit connection" size="lg" onOpenChange={(open) => !open && onClose()}>
      {initial === null ? (
        <Text role="alert">Connection not found. It may have been deleted.</Text>
      ) : list.isError && !list.isFetching ? (
        <ErrorState
          compact
          title="Couldn’t load connections"
          error={list.error}
          onRetry={() => list.refetch()}
        />
      ) : (
        <Skeleton reserve kind="chart" height={300} label="Loading connection" />
      )}
    </Dialog>
  );
}

export function ProjectConnectionForm({
  initial,
  dialog,
  onClose,
}: {
  initial: LlmConnection | null;
  dialog?: boolean;
  onClose: () => void;
}) {
  const { project, slug } = useProjectContext();
  const [{ baseline, revision }, setEdit] = useState({ baseline: initial, revision: 0 });
  const save = useSaveLlmConnection(project.id, slug);
  const testDraft = useTestLlmDraft(project.id);
  const lock = useSubmitLock();
  const toast = useToast();
  return (
    <ConnectionForm
      key={revision}
      initial={baseline}
      dialog={dialog}
      busy={save.isPending}
      onCancel={onClose}
      onLoadLatest={(latest) => setEdit({ baseline: latest, revision: revision + 1 })}
      onSubmit={(body) =>
        lock(async () => {
          await save.mutateAsync({ baseline, body });
          toast.show(baseline ? 'Connection updated' : 'Connection added', { tone: 'success' });
          onClose();
        })
      }
      onTest={async (body) => {
        const r = await testDraft.mutateAsync({
          llm_base_url: body.llm_base_url,
          llm_model: body.llm_model,
          llm_api_key: body.llm_api_key === KEEP ? '' : body.llm_api_key,
          connection_id: baseline?.id,
          available_for_experiments: body.available_for_experiments,
        });
        return r.model;
      }}
    />
  );
}

export function ConnectionForm({
  initial,
  dialog = false,
  busy,
  onCancel,
  onLoadLatest,
  onSubmit,
  onTest,
}: {
  initial: LlmConnection | null;
  dialog?: boolean;
  busy: boolean;
  onCancel: () => void;
  onLoadLatest?: (latest: LlmConnection) => void;
  /** Rejects with the server's error, which the form places under its field (C157). */
  onSubmit: (body: LlmConnectionBody) => Promise<void> | void;
  /** Tests the form's values before a save (C157); resolves with the model that answered. */
  onTest?: (body: LlmConnectionBody) => Promise<string>;
}) {
  const formId = useId();
  const [name, setName] = useState(initial?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(initial?.llm_base_url ?? '');
  const [model, setModel] = useState(initial?.llm_model ?? '');
  const [key, setKey] = useState('');
  const [forExperiments, setForExperiments] = useState(initial?.available_for_experiments ?? true);
  const [errors, setErrors] = useState<ConnectionErrors>({});
  const [formError, setFormError] = useState('');
  const [conflict, setConflict] = useState<ConnectionChangedError>();
  const [tested, setTested] = useState('');
  const [testing, setTesting] = useState(false);
  // The stored key stays with its host: another host needs the key again (C004).
  const needsKey =
    Boolean(initial?.llm_api_key_set) && keyHostChanged(initial?.llm_base_url || DEFAULT_BASE_URL, baseUrl);
  const hasKey = Boolean(key.trim() && key.trim() !== KEEP);
  const missingKey = needsKey && !hasKey;
  const body = (): LlmConnectionBody => ({
    name: name.trim(),
    llm_base_url: baseUrl.trim(),
    llm_model: model.trim(),
    llm_api_key: hasKey ? key.trim() : initial ? KEEP : '',
    available_for_experiments: forExperiments,
  });
  const edit = (set: (v: string) => void, field?: keyof ConnectionErrors) => (v: string) => {
    set(v);
    setTested('');
    if (field && errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };
  /** The https rule before any request: experiments need an https:// URL. */
  function checked(): boolean {
    const https = httpsError(baseUrl, forExperiments);
    setErrors(https ? { baseUrl: `${https} Turn off "Available for experiments" to use http://.` } : {});
    setFormError('');
    return !https;
  }
  /** A message about one field goes under that field (C157); anything else is one plain sentence (C181). */
  function place(e: unknown, action: string) {
    if (e instanceof ConnectionChangedError) {
      setConflict(e);
      return;
    }
    const message = e instanceof ApiError ? e.detail : e instanceof Error ? e.message : '';
    // Provider failures can echo credentials. Keep validation errors, never render the upstream response.
    if (message.startsWith('LLM connection failed:') || (hasKey && message.includes(key.trim()))) {
      setFormError(`Couldn’t ${action}. Check the base URL, model and API key.`);
      return;
    }
    const placed = placeConnectionError(message);
    setErrors(placed.errors);
    setFormError(Object.keys(placed.errors).length ? '' : actionErrorMessage(action, e));
  }
  const complete = Boolean(name.trim() && baseUrl.trim() && model.trim() && !missingKey);
  const footer = (
    <Row gap="sm" wrap justify="flex-end">
      <Button variant="neutral" onPress={onCancel} isDisabled={busy}>
        Cancel
      </Button>
      {onTest ? (
        <Button
          variant="accent"
          icon={dialog ? undefined : <Icon name="play" size={12} />}
          isDisabled={busy || !baseUrl.trim() || !model.trim() || missingKey || (!hasKey && !initial)}
          disabledReason={missingKey ? KEY_FOR_NEW_HOST_ERROR : 'Fill in base URL, model and key'}
          loading={testing}
          onPress={async () => {
            if (!checked()) return;
            setTested('');
            setTesting(true);
            try {
              const answered = await onTest(body());
              setTested(`Connected: ${answered} answered. Nothing is saved yet.`);
            } catch (err) {
              place(err, 'test the connection');
            } finally {
              setTesting(false);
            }
          }}
        >
          Test connection
        </Button>
      ) : null}
      {conflict && onLoadLatest ? (
        <Button variant="primary" onPress={() => onLoadLatest(conflict.latest)}>
          Load latest
        </Button>
      ) : (
        <Button
          type="submit"
          form={formId}
          variant="primary"
          loading={busy}
          isDisabled={!complete}
          disabledReason={missingKey ? KEY_FOR_NEW_HOST_ERROR : 'Fill in all required fields'}
        >
          {initial ? 'Save' : 'Add connection'}
        </Button>
      )}
    </Row>
  );
  const fields = (
    <Stack>
      <div className={dialog ? styles.cardBody : styles.formRow}>
        <TextField
          label="Name"
          value={name}
          onChange={edit(setName)}
          isRequired
          placeholder="OpenAI prod"
          autoFocus
        />
        <ConnectionFields
          baseUrl={baseUrl}
          onBaseUrl={edit(setBaseUrl, 'baseUrl')}
          model={model}
          onModel={edit(setModel, 'model')}
          apiKey={key}
          onApiKey={edit(setKey, 'key')}
          needsKey={needsKey}
          storedKeyHint={!dialog && initial?.llm_api_key_set ? initial.llm_api_key_hint : null}
          apiKeyHelp={
            dialog && initial?.llm_api_key_set
              ? needsKey
                ? KEY_FOR_NEW_HOST_ERROR
                : 'Leave blank to keep the saved key. Enter it again if you change the scheme, host or port.'
              : undefined
          }
          baseUrlHelp="An https:// URL is required to offer the connection for experiments."
          errors={errors}
        />
      </div>
      <Checkbox isSelected={forExperiments} onChange={setForExperiments}>
        Available for experiments (otherwise analysis only)
      </Checkbox>
      {tested ? (
        <Text variant="sm" tone="success" role="status" data-llm-tested>
          {tested}
        </Text>
      ) : null}
      {conflict ? (
        <Text variant="sm" tone="danger" role="alert">
          {conflict.message} Loading the latest values will replace your edits.
        </Text>
      ) : null}
      {formError ? (
        <Text variant="sm" tone="danger" role="alert" data-llm-form-error>
          {formError}
        </Text>
      ) : null}
    </Stack>
  );
  const form = (
    <form
      id={formId}
      data-llm-form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (busy || conflict || !complete || !checked()) return;
        void Promise.resolve(onSubmit(body())).catch((err: unknown) => place(err, 'save the connection'));
      }}
    >
      {dialog ? (
        fields
      ) : (
        <Card
          header={
            <div className={styles.cardHeader}>
              <Text variant="md">{initial ? `Edit “${initial.name}”` : 'New connection'}</Text>
            </div>
          }
          footer={footer}
        >
          {fields}
        </Card>
      )}
    </form>
  );
  if (!dialog) return form;
  return (
    <Dialog
      open
      title="Edit connection"
      size="lg"
      description="Saving immediately updates every feature that uses this connection. It does not create a settings version."
      onOpenChange={(open) => !open && !busy && onCancel()}
      footer={footer}
    >
      {form}
    </Dialog>
  );
}

import { useState } from 'react';
import { useSaveVizWorkerKey } from '@/api/vizAgent';
import { useOptionalProject } from '@/features/shell/ProjectContext';
import { formatAgoSeconds } from '@/lib/dates';
import { Button, InlineNotice, Select, StateTag, StatStrip, type StatStripItem } from '@/ui';
import type { WorkerCard } from '../../types';
import s from './shared.module.css';

export function WorkerStrip({
  worker,
  slug,
  runningVersion,
  items,
}: {
  worker: WorkerCard;
  slug?: string;
  runningVersion?: number | null;
  items?: StatStripItem[];
}) {
  const project = useOptionalProject();
  const projectSlug = slug ?? project?.slug;
  const version = runningVersion === undefined ? worker.settings_version : runningVersion;
  const connected = worker.state === 'connected';
  return (
    <div className={s.stack}>
      <StatStrip
        pairs
        variant="compact"
        aria-label="Worker"
        items={[
          {
            label: 'Worker',
            value: (
              <StateTag tone={connected ? 'success' : 'warning'}>
                {connected ? 'Connected' : worker.state === 'none' ? 'No worker yet' : 'Offline'}
              </StateTag>
            ),
          },
          { label: 'Running settings', value: version == null ? 'Not set' : `v${version}` },
          ...(items ?? [
            {
              label: 'Doing',
              value: (
                <span className={s.words}>{connected ? worker.doing || 'Idle' : 'Waiting for worker'}</span>
              ),
            },
            {
              label: 'Last contact',
              value: (
                <span className={s.words}>
                  {worker.last_contact_at ? formatAgoSeconds(worker.last_contact_at) : 'Never'}
                </span>
              ),
            },
            { label: 'Version', value: worker.worker_version || 'Unknown' },
          ]),
        ]}
      />
      {!connected && (
        <InlineNotice
          tone="warning"
          lead={worker.state === 'none' ? 'No worker yet.' : 'The worker is not connected.'}
        >
          {worker.state === 'none'
            ? 'Connect a worker to this project to start a run.'
            : 'An active run continues when the worker returns.'}
        </InlineNotice>
      )}
      {worker.key_mismatch && (
        <InlineNotice tone="warning">
          The worker is using a different key. It cannot get sign-in tokens.
        </InlineNotice>
      )}
      {projectSlug && worker.can_change_key && !project?.readOnly && (
        <WorkerKey key={worker.key?.id} worker={worker} slug={projectSlug} />
      )}
    </div>
  );
}

function WorkerKey({ worker, slug }: { worker: WorkerCard; slug: string }) {
  const [editing, setEditing] = useState(!worker.key || worker.key_mismatch);
  const [selected, setSelected] = useState(worker.key?.id ?? '');
  const save = useSaveVizWorkerKey(slug);
  if (!editing)
    return (
      <div>
        <Button variant="text" onPress={() => setEditing(true)}>
          Change worker key
        </Button>
      </div>
    );
  if (!worker.api_keys.length)
    return <InlineNotice tone="info">Add a project API key before choosing the worker key.</InlineNotice>;
  return (
    <div className={s.row}>
      <Select
        label="Worker key"
        width="min(100%, 280px)"
        wrapValue
        value={selected || null}
        items={worker.api_keys.map(({ id, name, hint }) => ({ key: id, label: `${name} · ${hint}` }))}
        onChange={(key) => setSelected(String(key ?? ''))}
      />
      <Button
        loading={save.isPending}
        isDisabled={!selected || selected === worker.key?.id}
        onPress={() => save.mutate({ api_key_id: selected }, { onSuccess: () => setEditing(false) })}
      >
        Save worker key
      </Button>
      {worker.key && (
        <Button variant="text" onPress={() => setEditing(false)}>
          Cancel
        </Button>
      )}
      {save.isError && <InlineNotice tone="danger">Could not save the worker key. Try again.</InlineNotice>}
    </div>
  );
}

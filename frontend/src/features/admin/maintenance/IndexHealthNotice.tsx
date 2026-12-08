import type { DeferredIndexHealth, IndexHealth, MaintenanceJob } from '@/api/admin';
import { useEnqueueJob } from '@/api/admin';
import { Button, InlineNotice, Text, useToast } from '@/ui';
import styles from './maintenance.module.css';

const JOB = 'create_deferred_indexes';
const ACTIVE = ['queued', 'running', 'paused', 'cancel_requested'];

export function describeIndex(ix: DeferredIndexHealth): string {
  if (ix.state === 'incomplete')
    return `${ix.name}: on ${ix.partitions_indexed ?? 0} of ${ix.partitions ?? 0} partitions of ${ix.table}${
      ix.invalid_parts?.length ? ` (${ix.invalid_parts.length} INVALID left by a stopped build)` : ''
    }`;
  if (ix.state === 'invalid') return `${ix.name}: INVALID (a build stopped part way) on ${ix.table}`;
  return `${ix.name}: missing on ${ix.table}`;
}

/**
 * Indexes that a stopped build left missing, incomplete or INVALID (PostgreSQL only). The button queues
 * create_deferred_indexes for them; a later step drops a leftover INVALID index and builds it again.
 */
export function IndexHealthNotice({
  health,
  jobs,
}: {
  health: IndexHealth | null | undefined;
  jobs: MaintenanceJob[];
}) {
  const enqueue = useEnqueueJob();
  const toast = useToast();
  if (!health) return null;
  if ('error' in health)
    return (
      <InlineNotice tone="neutral" lead="Index health unavailable." data-testid="index-health">
        {health.error}
      </InlineNotice>
    );
  const broken = health.indexes.filter((ix) => ix.state !== 'ok');
  const otherInvalid = health.other_invalid;
  if (broken.length === 0 && otherInvalid.length === 0)
    return (
      <Text variant="sm" tone="muted" role="status" data-testid="index-health">
        Index health: all {health.indexes.length} deferred indexes are complete.
      </Text>
    );
  const running = jobs.some((j) => j.kind === JOB && ACTIVE.includes(j.status));
  return (
    <InlineNotice tone="warning" lead="Index health:" data-testid="index-health">
      <div className={styles.indexHealth}>
        <ul className={styles.indexHealthList} aria-label="Indexes that need a build">
          {broken.map((ix) => (
            <li key={ix.name}>{describeIndex(ix)}</li>
          ))}
          {otherInvalid.map((name) => (
            <li key={name}>{name}: INVALID. Drop it with DROP INDEX CONCURRENTLY, or rebuild it.</li>
          ))}
        </ul>
        {broken.length > 0 ? (
          <div className={styles.indexHealthAction}>
            <Button
              variant="neutral"
              size="sm"
              isDisabled={running}
              loading={enqueue.isPending}
              onPress={() =>
                enqueue.mutate(
                  { kind: JOB, params: { indexes: broken.map((ix) => ix.name) } },
                  {
                    onSuccess: () => toast.show(`Queued ${JOB}`, { tone: 'success' }),
                    onError: (e) =>
                      toast.show(`Couldn’t queue the build: ${(e as Error).message}`, { tone: 'error' }),
                  },
                )
              }
            >
              Build missing indexes
            </Button>
            <Text variant="sm" tone="muted">
              {running
                ? `A ${JOB} job is active. It waits for long queries and retries by itself.`
                : 'Runs CONCURRENTLY: reads and writes go on. Best when traffic is low.'}
            </Text>
          </div>
        ) : null}
      </div>
    </InlineNotice>
  );
}

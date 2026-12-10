/** Where this experiment's jobs sit in the dispatch queue; hidden when nothing is live. */
import { useMemo } from 'react';
import { useExperimentQueue } from '@/api/experiments';
import { Bone, LinkButton, SectionHeader, Card, SkeletonFrame, Tag } from '@/ui';
import { buildQueueStrip } from '../lib/matrix';
import { queuePath } from '../paths';
import styles from './detail.module.css';

export function QueueStrip({
  projectId,
  slug,
  experimentId,
  live,
  jobs,
}: {
  projectId: string;
  slug: string;
  experimentId: string;
  live: boolean;
  /** The experiment's own jobs: while the queue query is pending they give the strip's rows, so it does not pop in. */
  jobs: readonly { environment_id: string; environment_name: string | null; status: string }[];
}) {
  const query = useExperimentQueue(projectId, experimentId, live);
  const pending = live && query.isPending;
  const rows = useMemo(
    () =>
      !live
        ? []
        : buildQueueStrip(
            query.data?.jobs ?? (query.isPending ? jobs.map((j) => ({ ...j, queue_position: null })) : []),
          ),
    [live, query.data, query.isPending, jobs],
  );
  if (!rows.length) return null;
  const card = (
    <Card as="section" aria-labelledby="queue-strip-title" data-exp-queue-strip>
      <div className={styles.stack}>
        <div className={styles.cardHead}>
          <SectionHeader
            id="queue-strip-title"
            title="Queue"
            description="Jobs of this experiment that have not finished."
          />
          <LinkButton to={queuePath(slug, { experiment: experimentId })} variant="neutral">
            Open in queue
          </LinkButton>
        </div>
        <ul className={styles.queueList}>
          {rows.map((row) => (
            <li key={row.environmentId} className={styles.queueRow}>
              <span className={styles.queueEnv}>{row.environmentName}</span>
              <span className={styles.mono}>
                {pending ? (
                  <Bone w="22ch" />
                ) : (
                  <>
                    {row.queued} queued · {row.running} running
                    {row.position !== null ? ` · position ${row.position}` : ''}
                  </>
                )}
              </span>
              {/* cv5 Z7: a problem count is a count tag in its tone; a zero is not a problem, so it is not shown */}
              {!pending && row.blocked ? (
                <Tag kind="count" tone="warning">
                  {row.blocked} blocked
                </Tag>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
  return pending ? <SkeletonFrame label="Loading the queue">{card}</SkeletonFrame> : card;
}

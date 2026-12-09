import { Callout } from '@/features/experiments/launch/components/Callout';
import { Bone, Button, SkeletonFrame } from '@/ui';
import styles from './feedback.module.css';

/** The drafts strip while the list loads: as many draft rows as the caller had last time, none for no drafts. */
export function DraftsStripSkeleton({ count }: { count: number }) {
  if (!count) return null;
  return (
    <SkeletonFrame label="Loading your drafts">
      <Callout tone="info" title={`${count} ${count === 1 ? 'draft' : 'drafts'} only you can see`}>
        <ul className={styles.drafts}>
          {Array.from({ length: count }, (_, i) => (
            <li key={i}>
              <span className={styles.draftTitle}>
                <Bone w="24ch" />
              </span>
              <span className={styles.draftMeta}>
                <Bone w="36ch" />
              </span>
              <span className={styles.draftActions}>
                <Button size="sm" variant="neutral" isDisabled>
                  Resume
                </Button>
                <Button size="sm" variant="danger" isDisabled>
                  Discard
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </Callout>
    </SkeletonFrame>
  );
}

import { Bone, boneWidth, Card, KeyValueGrid, SkeletonFrame, Text } from '@/ui';
import { TurnCardTitle } from './Evidence';
import styles from './JudgesTab.module.css';

/** One facet's text lines as bones, at the body's line height. */
function Lines({ seed, rows }: { seed: number; rows: number }) {
  return (
    <div className={styles.facetBody}>
      <Text as="div">
        {Array.from({ length: rows }, (_, i) => (
          <Bone
            key={i}
            block
            w={i === rows - 1 ? boneWidth(seed + i, 40, 25) : boneWidth(seed + i, 85, 15)}
          />
        ))}
      </Text>
    </div>
  );
}

/**
 * The loaded judge cards in their loading form: the same card, title and model tag place, the scores grid with its
 * three labels, and the reasoning and deviations facets with their titles. Each card is one status for screen readers.
 */
export function JudgesLoading() {
  return (
    <div className={styles.stack}>
      <div className={styles.columns}>
        {(['A', 'B'] as const).map((side, s) => (
          <SkeletonFrame key={side} label={`Loading Judge ${side}`}>
            <Card
              flush
              className={styles.judge}
              header={
                <div className={styles.aligned}>
                  <TurnCardTitle title={`Judge ${side}`} aside={<Bone w="14ch" />} />
                </div>
              }
            >
              <section className={styles.facet}>
                <div className={styles.facetInner}>
                  <div className={styles.facetBody}>
                    <KeyValueGrid
                      columns={3}
                      dense
                      items={['SQL', 'Response', 'Overall'].map((label) => ({
                        key: label,
                        label,
                        value: <Bone w="5ch" />,
                      }))}
                    />
                  </div>
                </div>
              </section>
              {['Reasoning', 'Deviations'].map((facet, f) => (
                <section key={facet} className={styles.facet}>
                  <div className={styles.facetInner}>
                    <Text as="h3" variant="base" weight={600}>
                      {facet}
                    </Text>
                    <Lines seed={s * 10 + f * 5} rows={facet === 'Reasoning' ? 4 : 2} />
                  </div>
                </section>
              ))}
            </Card>
          </SkeletonFrame>
        ))}
      </div>
    </div>
  );
}

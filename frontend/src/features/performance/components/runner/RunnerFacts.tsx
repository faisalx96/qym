import { KeyValueGrid, Skeleton, StatStrip, type KeyValueItem, type StatStripItem } from '@/ui';
import styles from './runner.module.css';

const STATE_LABELS = ['Runner', 'Doing', 'Last report', 'Problems in the last hour'] as const;
const FACT_LABELS = [
  'Name',
  'Runs in',
  'Host',
  'Runner version',
  'Test suite version',
  'Connected since',
  'Counts as connected',
  'A run is ended',
  'A queued run waits',
  'A late result is taken',
] as const;

/** The status strip stands on its own. Runner facts and the timing rules are secondary. */
export function RunnerFacts({
  state,
  facts,
  rules,
}: {
  state: StatStripItem[];
  facts: KeyValueItem[];
  rules: KeyValueItem[];
}) {
  return (
    <section aria-label="Status" data-performance-block="runner-status" className={styles.stack}>
      <StatStrip variant="compact" pairs aria-label="Runner status" items={state} />
      <KeyValueGrid columns={3} aria-label="About the runner" items={facts} />
      <div className={styles.rule}>
        <KeyValueGrid columns={4} dense aria-label="Timing rules" items={rules} />
      </div>
    </section>
  );
}

export function StatusFrame() {
  const facts = FACT_LABELS.map((label) => ({
    key: label,
    label,
    value: (
      <Skeleton
        kind="value"
        height={label === 'Test suite version' ? 'var(--control-height)' : '1lh'}
        label={`Loading: ${label}`}
      />
    ),
  }));
  return (
    <RunnerFacts
      state={STATE_LABELS.map((label) => ({
        key: label,
        label,
        value: (
          <Skeleton
            kind="value"
            height={label === 'Runner' ? 'var(--badge-height)' : '1lh'}
            label={`Loading: ${label}`}
          />
        ),
      }))}
      facts={facts.slice(0, 6)}
      rules={facts.slice(6)}
    />
  );
}

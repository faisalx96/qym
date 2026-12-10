/**
 * The baseline and pass controls. Round 19: the cohort sides moved into the hero (CompareHero), the metric into the
 * section nav (the run page's NavMetricControl).
 */
import { Select, SegmentedControl } from '@/ui';
import { useCompare } from '../CompareContext';
import { columnName } from '../lib/columnName';
import { keepReadingInPlace } from './sectionIds';
import styles from './SelectionBar.module.css';

export function PassToggle() {
  const { model, c } = useCompare();
  if (!model.runs.some((r) => r.pass)) return null;
  return (
    <SegmentedControl<'run' | 'each'>
      label="Repeat run columns"
      value={c.view.columns}
      onChange={(v) => keepReadingInPlace(() => c.setView({ columns: v }))}
      options={[
        { value: 'run', label: 'Run average' },
        { value: 'each', label: 'Each pass' },
      ]}
    />
  );
}

const RESET_KEY = '__reset-baseline__';

/** Which column every change is measured against; also resets thresholds. Lives in the Averages head (C-avg-1). */
export function BaselineSelect() {
  const { columns, baseline, model, c, letter } = useCompare();
  // C058: runs of different tasks have no baseline
  if (columns.length < 2 || model.unpaired) return null;
  const dirty = !!c.view.baseline || Object.keys(c.view.thresholds).length > 0;
  const items = [
    ...columns.map((col) => {
      const idx = col.runIdxs[0] ?? 0;
      const name = columnName(model, col);
      return { key: col.key, label: `${letter(idx)}  ${name}` };
    }),
    ...(dirty ? [{ key: RESET_KEY, label: 'Reset baseline and thresholds' }] : []),
  ];
  return (
    <span className={styles.inlineLabel} data-part="baseline-control">
      <span aria-hidden="true">Baseline</span>
      <Select
        label="Baseline"
        hideLabel
        value={baseline.key}
        onChange={(k) => {
          if (k === null) return;
          keepReadingInPlace(() => {
            if (k === RESET_KEY) c.setView({ baseline: null, thresholds: {} });
            else c.setView({ baseline: String(k) });
          });
        }}
        items={items}
        searchable="auto"
        // cv5 Y16: the trigger takes the width of its value (a run name is never cut); on a narrow screen it is capped
        // by its row and the value wraps
        width="max-content"
        wrapValue
      />
    </span>
  );
}

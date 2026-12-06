/**
 * The category key picker of the run page and the compare page (r23, owner: "the switcher is weird, is this what we
 * do throughout the platform?"). It is the platform's one "pick one of N" recipe, the page metric control of the
 * section nav (`NavMetricControl`): a muted text label, then a SegmentedControl while the keys are few and fit the
 * column, else one Select (searchable from nine keys on). Like the metric control, an option is the key name only:
 * no count badge inside a segment (a second signal in a control).
 */
import { SegmentedControl, Select } from '@/ui';
import { switcherKind } from '../../lib/categoryModel';
import styles from './Categories.module.css';

/** The trigger width of the Select: the longest key names of the seeds fit on one line. */
export const CATEGORY_SELECT_WIDTH = 176;

export interface CategoryKeyPickerProps {
  keys: Array<{ key: string; count: number }>;
  value: string;
  onChange: (key: string) => void;
  /** The width of the section column, which decides between the segments and the Select. */
  width: number;
}

export function CategoryKeyPicker({ keys, value, onChange, width }: CategoryKeyPickerProps) {
  if (keys.length < 2) return null;
  return (
    <span className={styles.picker} data-part="category-picker">
      <span className={styles.pickerLabel}>Category</span>
      {switcherKind(keys, width) === 'segmented' ? (
        <SegmentedControl
          label="Category"
          options={keys.map((k) => ({ value: k.key, label: k.key }))}
          value={value}
          onChange={onChange}
        />
      ) : (
        <Select
          label="Category"
          hideLabel
          items={keys.map((k) => ({ key: k.key, label: k.key }))}
          value={value}
          onChange={(k) => k && onChange(String(k))}
          width={CATEGORY_SELECT_WIDTH}
        />
      )}
    </span>
  );
}

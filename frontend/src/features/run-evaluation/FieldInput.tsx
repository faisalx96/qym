/** One setting a department user may change, drawn by its type with the shared controls. */
import type { LaunchField, LaunchValue } from '@/api/launchPresets';
import type { LaunchDataset } from '@/api/launch';
import { NumberField, Select, Switch, TextField } from '@/ui';
import styles from './RunEvaluation.module.css';

export interface FieldInputProps {
  field: LaunchField;
  value: LaunchValue;
  onChange: (value: LaunchValue) => void;
  error?: string;
  datasets?: LaunchDataset[];
  isDisabled?: boolean;
}

export function FieldInput({ field, value, onChange, error, datasets, isDisabled }: FieldInputProps) {
  const help = field.help || undefined;
  if (field.type === 'boolean') {
    return (
      <div className={styles.switchField}>
        <Switch isSelected={value === true} onChange={(on) => onChange(on)} isDisabled={isDisabled}>
          {field.label}
        </Switch>
        {help ? <p className={styles.help}>{help}</p> : null}
        {error ? <p className={styles.error}>{error}</p> : null}
      </div>
    );
  }
  if (field.type === 'number' || field.type === 'integer') {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value ? Number(value) : NaN;
    return (
      <NumberField
        label={field.label}
        help={help}
        errorMessage={error}
        value={n}
        onChange={(next) => onChange(Number.isNaN(next) ? null : next)}
        formatOptions={field.type === 'integer' ? { maximumFractionDigits: 0 } : { maximumFractionDigits: 6 }}
        isDisabled={isDisabled}
        width="100%"
      />
    );
  }
  if (field.type === 'choice') {
    const items = (field.options ?? []).map((option) => ({ key: String(option), label: String(option) }));
    return (
      <Select
        label={field.label}
        help={help}
        errorMessage={error}
        items={items}
        value={value === null || value === undefined ? null : String(value)}
        onChange={(key) => {
          const picked = (field.options ?? []).find((option) => String(option) === String(key));
          onChange(picked ?? null);
        }}
        isDisabled={isDisabled}
        width="100%"
      />
    );
  }
  if (field.type === 'dataset' && datasets && datasets.length) {
    const items = datasets.map((d) => ({ key: d.name, label: d.name }));
    const current = typeof value === 'string' ? value : null;
    // A default the list does not hold still shows, so the page never hides what will run.
    if (current && !items.some((item) => item.key === current))
      items.unshift({ key: current, label: current });
    return (
      <Select
        label={field.label}
        help={help}
        errorMessage={error}
        items={items}
        value={current}
        onChange={(key) => onChange(key === null ? null : String(key))}
        searchable="auto"
        isDisabled={isDisabled}
        width="100%"
      />
    );
  }
  return (
    <TextField
      label={field.label}
      help={help}
      errorMessage={error}
      value={value === null || value === undefined ? '' : String(value)}
      onChange={(next) => onChange(next)}
      isDisabled={isDisabled}
      width="100%"
    />
  );
}

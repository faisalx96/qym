import { SegmentedControl, Stack, StatusMark } from '@/ui';
import styles from '@/features/performance/components/new/newRun.module.css';
import type { ModelHealth } from '../../types';
import type { Count } from './run';
export function ModelStatus({ model }: { model?: ModelHealth }) {
  if (!model) return <StatusMark tone="neutral" shape="ring" label="Not checked" />;
  if (!model.ok) return <StatusMark tone="danger" shape="cross" label="Not reachable" />;
  return model.sees_pictures ? (
    <StatusMark tone="success" shape="check" label="Can see pictures" />
  ) : (
    <StatusMark tone="warning" shape="pause" label="Cannot see pictures" />
  );
}

export function CountField({
  label,
  value,
  help,
  onChange,
  disabled,
  recorded,
}: {
  label: string;
  value: Count;
  help: string;
  onChange: (n: Count) => void;
  disabled?: boolean;
  recorded?: boolean;
}) {
  return (
    <Stack gap="sm" align="start">
      <strong>{label}</strong>
      <SegmentedControl
        label={label}
        value={String(value)}
        isDisabled={disabled}
        onChange={(next) => onChange(Number(next) as Count)}
        options={['1', '3', '5'].map((n) => ({
          value: n,
          label: n === '1' ? 'Once' : `${n} times`,
          disabled: recorded && n !== '1',
          disabledReason: recorded ? 'Recorded answers hold one answer per question.' : undefined,
        }))}
      />
      <span className={styles.muted}>{help}</span>
    </Stack>
  );
}

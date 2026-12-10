import { useId, useRef, type ReactNode } from 'react';
import { keepInPlace } from '@/lib/keepInPlace';
import { Radio, RadioGroup } from 'react-aria-components';
import buttonStyles from '../Button/Button.module.css';
import styles from './SegmentedControl.module.css';

export interface SegmentedOption<K extends string> {
  value: K;
  label: ReactNode;
  disabled?: boolean;
  title?: string;
  /**
   * Why a disabled option is off, in plain words: the platform's disabled-reason box (Button `disabledReason`), shown
   * on hover of the option and while the control has keyboard focus (a disabled option takes no focus itself).
   */
  disabledReason?: string;
}

export interface SegmentedControlProps<K extends string> {
  label: string;
  options: SegmentedOption<K>[];
  value: K;
  onChange: (value: K) => void;
  className?: string;
  isDisabled?: boolean;
}

/**
 * .qym-segmented: one Tab stop, Arrow keys move the selection (radiogroup). The selected option draws its own accent
 * wash, so nothing is measured on render (C020).
 */
export function SegmentedControl<K extends string>({
  label,
  options,
  value,
  onChange,
  className,
  isDisabled,
}: SegmentedControlProps<K>) {
  const baseId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const reasons = options.some((o) => o.disabled && o.disabledReason);
  return (
    <RadioGroup
      aria-label={label}
      ref={rootRef}
      value={value}
      // the control stays where it is while the content it switches changes around it
      onChange={(v) => keepInPlace(rootRef.current, () => onChange(v as K))}
      orientation="horizontal"
      isDisabled={isDisabled}
      className={[styles.segmented, className].filter(Boolean).join(' ')}
      data-reason-group={reasons ? '' : undefined}
    >
      {options.map((opt) => {
        const reason = opt.disabled ? opt.disabledReason : undefined;
        const reasonId = `${baseId}-${opt.value}-reason`;
        const radio = (
          <Radio
            key={opt.value}
            value={opt.value}
            isDisabled={opt.disabled}
            className={styles.option}
            data-title={opt.title}
            aria-describedby={reason ? reasonId : undefined}
          >
            {opt.label}
          </Radio>
        );
        if (!reason) return radio;
        // A disabled option gets no hover or focus events: a wrapper carries the reason (the Button recipe).
        return (
          <span
            key={opt.value}
            className={`${buttonStyles.reasonWrap} ${styles.reasonWrap}`}
            data-reason={reason}
            data-disabled-reason=""
          >
            {radio}
            <span id={reasonId} className={buttonStyles.srOnly}>
              {reason}
            </span>
          </span>
        );
      })}
    </RadioGroup>
  );
}

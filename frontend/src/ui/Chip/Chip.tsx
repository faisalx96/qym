import type { ReactNode } from 'react';
import { ToggleButton, type ToggleButtonProps } from 'react-aria-components';
import { IconButton } from '../IconButton';
import styles from './Chip.module.css';

export type ChipTone = 'success' | 'info' | 'warning' | 'danger' | 'accent' | 'meta' | 'neutral';

export interface ChipProps extends Omit<ToggleButtonProps, 'className' | 'style' | 'children'> {
  count?: number;
  /** Selected colour from an information tone (e.g. a status filter). Default: the accent. */
  tone?: ChipTone;
  /** Keep selection neutral when colour is already carried by a separate mark. */
  selectionStyle?: 'tone' | 'neutral';
  /** A decorative diagnosis/category mark before the label, independent of selection. */
  mark?: ChipTone;
  /** Category series for the decorative mark, independent of the selected surface. */
  markSeries?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  /** Selected colour from a series 1..8 (e.g. a category group). */
  series?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  onRemove?: () => void;
  removeLabel?: string;
  className?: string;
  children: ReactNode;
}

/** Interactive filter chip: 26px rounded outline, sans 11px/600; counts mono. */
export function Chip({
  count,
  tone,
  selectionStyle,
  mark,
  markSeries,
  series,
  onRemove,
  removeLabel,
  className,
  children,
  ...rest
}: ChipProps) {
  return (
    <span className={[styles.wrap, className].filter(Boolean).join(' ')} data-chip-wrap="">
      <ToggleButton
        className={styles.chip}
        data-tone={series ? undefined : tone}
        data-series={series}
        data-selection={selectionStyle}
        {...rest}
      >
        {mark || markSeries ? (
          <span
            className={styles.mark}
            data-chip-mark=""
            data-tone={markSeries ? undefined : mark}
            data-series={markSeries}
            aria-hidden="true"
          />
        ) : null}
        <span>{children}</span>
        {typeof count === 'number' ? (
          <>
            {' '}
            <span className={styles.count}>{count}</span>
          </>
        ) : null}
      </ToggleButton>
      {onRemove ? (
        <IconButton
          label={removeLabel ?? 'Remove filter'}
          icon="close"
          closes={false}
          className={styles.remove}
          onPress={(e) => {
            // a removed chip unmounts: a keyboard press moves focus to the chip beside it, not to the page
            const wrap =
              e.pointerType === 'keyboard' ? (e.target as HTMLElement).closest('[data-chip-wrap]') : null;
            const beside = wrap?.nextElementSibling ?? wrap?.previousElementSibling ?? null;
            onRemove();
            if (wrap && beside)
              requestAnimationFrame(() => {
                const lost = !document.activeElement || document.activeElement === document.body;
                if (lost && !wrap.isConnected && beside.isConnected)
                  beside.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
              });
          }}
        />
      ) : null}
    </span>
  );
}

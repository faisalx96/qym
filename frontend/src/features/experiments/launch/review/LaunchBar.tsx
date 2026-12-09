import { forwardRef, type ReactNode } from 'react';
import { Button, type ButtonProps } from '@/ui';
import styles from './launchBar.module.css';

/**
 * The one bottom bar (round 9, point 3; round 10): the same chrome on the home view and on every step. It is the next
 * sibling of the content (the page gap above it) and sticky at the bottom of the scroller, so it rides at the viewport
 * bottom only while the content is taller than the viewport (round 10, point 4). `--bar-action-h`, `--bg-elevated` with
 * `--border-default`; every button is 24 px.
 */
export function LaunchBar({ children, mode = 'steps' }: { children: ReactNode; mode?: 'steps' | 'home' }) {
  return (
    <div className={styles.bar} data-part="launch-bar" data-bar={mode} role="region" aria-label="Launch">
      {children}
    </div>
  );
}

type BarButtonProps = Omit<ButtonProps, 'size'> & { part: string };

/** A bar button on the 24 px control: a disabled one is also `aria-disabled` and leaves the tab order. */
export const BarButton = forwardRef<HTMLButtonElement, BarButtonProps>(function BarButton(
  { part, isDisabled, ...rest },
  ref,
) {
  return (
    <Button
      ref={ref}
      size="sm"
      data-part={part}
      isDisabled={isDisabled}
      aria-disabled={isDisabled ? true : undefined}
      {...rest}
    />
  );
});

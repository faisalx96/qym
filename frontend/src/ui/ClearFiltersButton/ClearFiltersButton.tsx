import { keepInPlace } from '@/lib/keepInPlace';
import { Button } from '../Button';
import { Icon } from '../Icon';
import styles from './ClearFiltersButton.module.css';

function refocusIn(bar: HTMLElement) {
  const lost = !document.activeElement || document.activeElement === document.body;
  if (!lost || !bar.isConnected) return;
  bar
    .querySelector<HTMLElement>('input:not([disabled]), button:not([disabled]), [tabindex="0"]')
    ?.focus({ preventScroll: true });
}

export type ClearFiltersButtonProps = {
  count: number;
  onClear: () => void;
  /** Default "filters-clear". */
  testId?: string;
} & { [key: `data-${string}`]: string | undefined };

/**
 * `× Clear n` (D-16): resets every filter and the search of a filter bar; red, so it reads as the one undo for the whole
 * bar. n = active filters, plus 1 when the search has text. Renders nothing when there is nothing to clear.
 */
export function ClearFiltersButton({
  count,
  onClear,
  testId = 'filters-clear',
  ...data
}: ClearFiltersButtonProps) {
  if (count <= 0) return null;
  return (
    <Button
      variant="danger"
      icon={<Icon name="close" size={12} />}
      onPress={(e) => {
        // the button leaves with the filters: a keyboard press would drop focus on the page, so it moves to the first
        // control of the bar the button was in
        const parent = (e.target as HTMLElement).parentElement;
        const bar = e.pointerType === 'keyboard' ? parent : null;
        // the bar holds its place on screen while the cleared view (more rows, no chip row) re-renders around it
        keepInPlace(parent, onClear);
        if (bar) requestAnimationFrame(() => refocusIn(bar));
      }}
      className={styles.clear}
      aria-label={`Clear ${count} filter${count === 1 ? '' : 's'}`}
      data-testid={testId}
      {...data}
    >
      Clear <span className={styles.clearCount}>{count}</span>
    </Button>
  );
}

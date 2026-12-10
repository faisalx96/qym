import { Icon } from '@/ui';
import { toggleThemeFrom, useTheme } from '@/lib/theme';
import styles from './ThemeToggle.module.css';

/**
 * The topbar theme switch: a sun and a moon in one pill, with a knob that slides under the active one. It is a
 * switch ("Light theme", on or off), and pressing it reveals the other palette from the control outwards.
 */
export function ThemeToggle() {
  const light = useTheme() === 'light';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={light}
      aria-label="Light theme"
      title={light ? 'Switch to dark theme' : 'Switch to light theme'}
      className={styles.toggle}
      data-light={light || undefined}
      data-theme-toggle
      onClick={(e) => toggleThemeFrom(e.currentTarget)}
    >
      <span className={styles.thumb} data-theme-thumb aria-hidden="true" />
      <span className={styles.icon} data-sun data-on={light || undefined} aria-hidden="true">
        <Icon name="sun" size={14} />
      </span>
      <span className={styles.icon} data-moon data-on={!light || undefined} aria-hidden="true">
        <Icon name="moon" size={14} />
      </span>
    </button>
  );
}

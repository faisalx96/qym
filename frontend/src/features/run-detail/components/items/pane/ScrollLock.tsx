import type { RefObject } from 'react';
import { Icon, ToggleChips } from '@/ui';
import { useScrollLockPref, useScrollSync } from './scrollSync';
import css from './scrollLock.module.css';

/**
 * The scroll lock of the Output row (its head, at the end): pressed, the boxes of the row scroll together. It shows
 * whenever two outputs or more are in view, in every drawer at the same place (owner, 2 Dec: "why the multi pass has
 * no scroll lock option?"): it is a lasting choice of this browser, so it stays operable while no box scrolls (short
 * outputs) and acts as soon as one does. One output in view has nothing to scroll with: no lock.
 * One component for the run page's passes in view, the compare page's runs and the Sweep (they all use `OutputRow`).
 */
export function ScrollLock({ group, outputs }: { group: RefObject<HTMLElement | null>; outputs: number }) {
  const [locked, setLocked] = useScrollLockPref();
  const show = outputs >= 2;
  useScrollSync(group, locked && show);
  if (!show) return null;
  return (
    <span className={css.lock} data-part="scroll-lock">
      <ToggleChips
        aria-label="Output scroll"
        size="sm"
        variant="plain"
        options={[
          {
            value: 'lock',
            label: (
              <span className={css.label}>
                <Icon name="lock" size={12} />
                {locked ? 'Scroll locked' : 'Lock scroll'}
              </span>
            ),
            title: locked ? 'Let each output scroll on its own' : 'Scroll all the outputs together',
          },
        ]}
        value={locked ? ['lock'] : []}
        onChange={(next) => setLocked(next.includes('lock'))}
      />
    </span>
  );
}

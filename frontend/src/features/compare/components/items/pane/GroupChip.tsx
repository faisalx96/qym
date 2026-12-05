/**
 * The one-press switch of a band of outputs (owner, 2 Dec: "i need to be able to disable all runs of A or B in one
 * click"): a chip of the on/off chips' recipe (`ToggleChips`, plain) with the platform check box at its start, which is
 * empty (no output of the band in view), checked (all of them) or a bar (some). It reads as a toggle button with
 * `aria-pressed` true, false or "mixed". A press on a full band hides it; on any other band it shows every output.
 * The last outputs in view stay on (the pane keeps at least one output in view), as the chips of `ToggleChips` do.
 */
import type { ReactNode } from 'react';
import { Focusable } from 'react-aria-components';
import { Icon, Tooltip } from '@/ui';
import css from './groupChip.module.css';

export type GroupState = 'all' | 'some' | 'none';

export function GroupChip({
  name,
  label,
  state,
  locked,
  onChange,
}: {
  /** The accessible name: "Side A: seed-json-a, all outputs". */
  name: string;
  /** What the chip shows after its box: the side's tile and name, or the run's name. */
  label: ReactNode;
  state: GroupState;
  /** Hiding the band would leave no output in view: the chip does not switch off. */
  locked: boolean;
  /** True: show every output of the band. False: hide them all. */
  onChange: (on: boolean) => void;
}) {
  const hint = locked ? 'Keep at least one on' : state === 'all' ? `Hide ${name}` : `Show ${name}`;
  return (
    <Tooltip content={hint}>
      <Focusable>
        <button
          type="button"
          className={css.chip}
          aria-label={name}
          aria-pressed={state === 'all' ? true : state === 'some' ? 'mixed' : false}
          aria-disabled={locked || undefined}
          data-part="output-group-toggle"
          data-state={state}
          onClick={() => {
            if (state === 'all') {
              if (!locked) onChange(false);
            } else onChange(true);
          }}
        >
          <span className={css.box} aria-hidden="true">
            {state === 'all' ? (
              <Icon name="check" size={12} />
            ) : state === 'some' ? (
              <Icon name="minus" size={12} />
            ) : null}
          </span>
          <span className={css.label}>{label}</span>
        </button>
      </Focusable>
    </Tooltip>
  );
}

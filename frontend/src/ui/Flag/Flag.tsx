import type { HTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';
import styles from './Flag.module.css';

export type FlagTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

export interface FlagProps extends HTMLAttributes<HTMLSpanElement> {
  /** Default neutral: muted text. A toned flag is the tone's text colour at 600. */
  tone?: FlagTone;
  /** Optional decorative glyph before the word. */
  icon?: IconName;
  children: ReactNode;
}

/**
 * A fact attached to an item (Private test set, Restricted, View only, Duplicate, Irreversible): an optional icon and
 * the word in the tone colour, no pill, outline or fill (DESIGN_LANGUAGE §3.3 "Flag"). A lifecycle status is a
 * `StatusMark`, not a Flag.
 */
export function Flag({ tone = 'neutral', icon, className, children, ...rest }: FlagProps) {
  return (
    <span className={[styles.flag, className].filter(Boolean).join(' ')} data-tone={tone} {...rest}>
      {icon ? <Icon name={icon} size={12} className={styles.icon} /> : null}
      {children}
    </span>
  );
}

/** The off words of an item that is normally on, each with its glyph (DESIGN_LANGUAGE §3.3 "On/off state"). */
const OFF_STATE = {
  revoked: { word: 'Revoked', icon: 'ban' },
  disabled: { word: 'Disabled', icon: 'ban' },
  archived: { word: 'Archived', icon: 'archive' },
} as const satisfies Record<string, { word: string; icon: IconName }>;

export type OffState = keyof typeof OFF_STATE;

export interface OnOffFlagProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  /** True: the item is on (Active). */
  on: boolean;
  /** What the item is when it is off: the word and glyph. */
  off: OffState;
}

/**
 * The on/off state of a row in a list that holds both (an API key, a token, a user, a project, an environment, a
 * target): green Active with a check, or the off word with its glyph in `--text-secondary`. It sits in the list's
 * Status column, and the table quiets the off row with `rowState="off"` (DESIGN_LANGUAGE §3.3 "On/off state").
 */
export function OnOffFlag({ on, off, ...rest }: OnOffFlagProps) {
  if (on)
    return (
      <Flag tone="success" icon="check" data-status="active" data-onoff="on" {...rest}>
        Active
      </Flag>
    );
  const { word, icon } = OFF_STATE[off];
  return (
    <Flag icon={icon} data-status={off} data-onoff="off" {...rest}>
      {word}
    </Flag>
  );
}

/** 'Required' after a slot or field name: the red Field star, then the word in the neutral Flag look (B-12). */
export function RequiredFlag(props: Omit<FlagProps, 'children' | 'tone' | 'icon'>) {
  return (
    <Flag {...props} tone="neutral" title={props.title ?? 'Required'}>
      <span className={styles.star} aria-hidden="true">
        *
      </span>
      Required
    </Flag>
  );
}

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import styles from './Skeleton.module.css';

/**
 * One loading episode shares one reveal clock: every bone on screen fades in 300 ms after the first bone of the episode
 * mounted. When the route skeleton hands over to the page's own skeleton (new elements), the new bones take the
 * remaining delay, so the hand-off never blinks. An episode ends when no bone has been mounted for a moment.
 */
export const BONE_WAIT_MS = 300;
const EPISODE_GAP_MS = 150;
let mounted = 0;
let episodeStart = 0;
let lastUnmount = -Infinity;

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** The animation delay (ms) for a bone mounting now. */
export function useBoneDelay(): number {
  const [delay] = useState(() => {
    const t = now();
    if (mounted === 0 && t - lastUnmount > EPISODE_GAP_MS) episodeStart = t;
    return Math.max(0, Math.round(BONE_WAIT_MS - (t - episodeStart)));
  });
  useEffect(() => {
    mounted += 1;
    return () => {
      mounted -= 1;
      lastUnmount = now();
    };
  }, []);
  return delay;
}

/**
 * True while the current episode's bones are on screen and past their wait. A loading frame that mounts now takes over
 * bones the user already sees, so it must show its own at once rather than hide them for another wait.
 */
export function boneEpisodeShown(): boolean {
  const t = now();
  const live = mounted > 0 || t - lastUnmount <= EPISODE_GAP_MS;
  return live && t - episodeStart >= BONE_WAIT_MS;
}

/** How many bones are mounted now (lib/crossfade fades data in over them). */
export function bonesMounted(): number {
  return mounted;
}

/** Test hook: start a fresh episode. */
export function resetBoneClock() {
  mounted = 0;
  episodeStart = 0;
  lastUnmount = -Infinity;
}

export interface BoneProps {
  /** Width: a number is px; a string is any CSS length ('12ch', '60%'). */
  w?: number | string;
  /** Height (block bones). Inline bones take 0.72em of the line they sit in. */
  h?: number | string;
  /** block: a box of its own (chart, avatar, card body); inline (default): text inside a real line box. */
  block?: boolean;
  /** Stands in for a control (select, search, button): the control height and radius. */
  control?: boolean;
  round?: boolean;
  /** Card radius (a block standing in for a card or a chart). */
  card?: boolean;
  className?: string;
  style?: CSSProperties;
}

/**
 * A placeholder that sits inside the real layout: a title bone inside the real PageHeader title, a value bone inside
 * the real StatStrip cell, a cell bone inside the real table row. The real chrome (titles, labels, column headers, card
 * borders) shows at once; only the bones wait 300 ms, so a fast load shows the chrome and then the data, never a flash.
 * Always aria-hidden: wrap the loading region in an element with aria-busy (or `SkeletonFrame`).
 */
export function Bone({ w = '8ch', h, block, control, round, card, className, style }: BoneProps) {
  const delay = useBoneDelay();
  return (
    <span
      aria-hidden="true"
      className={[styles.b, className].filter(Boolean).join(' ')}
      data-bone=""
      data-inline={!block && !control ? '' : undefined}
      data-block={block ? '' : undefined}
      data-control={control ? '' : undefined}
      data-round={round ? '' : undefined}
      data-card={card ? '' : undefined}
      style={{ inlineSize: w, blockSize: h, ['--bone-delay' as string]: `${delay}ms`, ...style }}
    />
  );
}

/** Widths that vary row to row but are stable between renders (no jitter as the page re-renders). */
export function boneWidth(seed: number, min = 45, spread = 40): string {
  return `${min + ((seed * 37 + 11) % spread)}%`;
}

export interface SkeletonFrameProps {
  /** What is loading, for assistive tech ("Loading runs"). */
  label: string;
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'span';
  style?: CSSProperties;
}

/** A loading region: role=status + aria-busy with a label; the bones inside are aria-hidden. */
export function SkeletonFrame({ label, children, className, as: As = 'div', style }: SkeletonFrameProps) {
  return (
    <As
      role="status"
      aria-busy="true"
      aria-label={label}
      className={className}
      data-skeleton-frame=""
      style={style}
    >
      {children}
    </As>
  );
}

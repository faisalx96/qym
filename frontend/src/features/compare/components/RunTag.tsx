/**
 * Run identity for the whole compare page (round 18, owner note 1): ONE mark, the letter tile filled with the run's
 * series colour (the letter is the unique key beyond 8 runs and for colour-blind readers), then the run's name. There
 * is no separate colour swatch. The Baseline is the platform `Tag` (info tone, star glyph) a gap after the name,
 * centred on the name's first line; a long name wraps beside it and never pushes it under the tile. Hovering or
 * focusing a tag highlights that run everywhere (SeriesHighlightRoot dims every `[data-mark][data-series]` of another
 * run).
 */
import { useContext, type CSSProperties, type FocusEvent } from 'react';
import { Link } from 'react-router-dom';
import { Icon, isBareRunId, Tag, useSeriesHighlight } from '@/ui';
import { CompareCtx, letterOf, runColor, runSeries, useRunSlot } from '../CompareContext';
import styles from './RunTag.module.css';
import linkStyles from './RunLink.module.css';

/** Props that make an element part of the run-focus linking: it dims when another run is hovered or focused. */
export function useRunMark(index: number) {
  // r26 (D9): the series is the run's colour slot (its display rank), the same as its letter tile's colour
  const series = runSeries(useRunSlot()(index));
  const handlers = useSeriesHighlight(series);
  return {
    'data-mark': '',
    'data-series': series,
    ...handlers,
    // Keyboard focus highlights the run; a mouse click that leaves focus behind does not hold the dimming.
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (e.target.matches(':focus-visible')) handlers.onFocus();
    },
  };
}

export interface RunTagProps {
  /** Position of the run among the compared runs (palette and letter). */
  index: number;
  name?: string;
  /** Show the letter tile (default true). */
  showLetter?: boolean;
  /** Show the name (default true when given). */
  showName?: boolean;
  baseline?: boolean;
  compact?: boolean;
  /** Full label for the tooltip. */
  title?: string;
  /** Letter to show in place of the context letter of index (cohort sides 'A' / 'B'). */
  letter?: string;
  /** Inside an element that already carries `useRunMark`: no marks or handlers of its own. */
  bare?: boolean;
  /** Round 25: the name is a link to this path (the run page), in the run hero's quiet entity-link style. */
  href?: string;
  className?: string;
}

/** The run's single mark: its letter on a tile of its series colour (dark text on the colour, at least 4.5:1). */
export function RunLetter({
  index,
  letter,
  compact,
  className,
}: {
  index: number;
  letter?: string;
  compact?: boolean;
  className?: string;
}) {
  const ctxLetter = useContext(CompareCtx)?.letter ?? letterOf;
  const slot = useRunSlot();
  return (
    <span
      className={[styles.letter, className].filter(Boolean).join(' ')}
      style={{ '--run': runColor(slot(index)) } as CSSProperties}
      data-compact={compact ? '' : undefined}
      data-part="run-letter"
      aria-hidden
    >
      {letter ?? ctxLetter(index)}
    </span>
  );
}

/** The Baseline mark: the platform tag (info tone) with the star glyph. */
export function BaselineTag({ className }: { className?: string }) {
  return (
    <Tag tone="info" data-part="baseline-tag" className={[styles.base, className].filter(Boolean).join(' ')}>
      <Icon name="star" size={12} />
      Baseline
    </Tag>
  );
}

function Inner({
  index,
  name,
  showLetter = true,
  showName = true,
  baseline,
  compact,
  title,
  letter,
  href,
  className,
  rest,
}: RunTagProps & { rest: object }) {
  const id = isBareRunId(name ?? '') ? '' : undefined;
  return (
    <span
      className={[styles.tag, className].filter(Boolean).join(' ')}
      data-compact={compact ? '' : undefined}
      data-testid="run-tag"
      data-part="run-name"
      title={title ?? name}
      {...rest}
    >
      {showLetter ? <RunLetter index={index} letter={letter} compact={compact} /> : null}
      {showName && name ? (
        href ? (
          <Link
            to={href}
            className={`${styles.name} ${linkStyles.entityLink}`}
            data-id={id}
            data-part="run-link"
            data-link="name"
          >
            {name}
          </Link>
        ) : (
          <span className={styles.name} data-id={id}>
            {name}
          </span>
        )
      ) : null}
      {baseline ? <BaselineTag /> : null}
    </span>
  );
}

function Marked(props: RunTagProps) {
  const mark = useRunMark(props.index);
  return <Inner {...props} rest={mark} />;
}

export function RunTag(props: RunTagProps) {
  return props.bare ? <Inner {...props} rest={{}} /> : <Marked {...props} />;
}
export const RunName = RunTag;

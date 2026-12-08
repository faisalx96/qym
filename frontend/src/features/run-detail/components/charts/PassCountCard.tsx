/**
 * "Passes correct per item" (round 25): ONE card for the run page's Repeat section and the compare Overview. A
 * ChartCard with one column per k = 0..n (items right in exactly k of the n passes or runs): `--score-1` for none,
 * `--score-5` for all and `--score-3` between; every count is printed (0 too), an empty column cannot filter, and a
 * click on a column filters the items by that bucket (a second click clears it, as the page's filter does). The title
 * names the columns ("Passes" for the passes of one repeat run, "Runs" for different runs); the caption is one
 * wording on both pages.
 */
import { plural } from '@/features/shell/plural';
import { BarColumns, type BarSpec } from './Charts';
import { ChartCard } from './ChartCard';
import styles from './PassCountCard.module.css';

export type PassCountNoun = 'passes' | 'runs';

export interface PassCountBarsInput {
  /** Items per bucket, index k = right in exactly k of the n passes or runs (length n + 1). */
  counts: number[];
  noun: PassCountNoun;
  /** The bucket the items are filtered by, if any. */
  selected: number | null;
  onPick: (k: number) => void;
}

/** The columns of the card (exported for tests). */
export function passCountBars({ counts, noun, selected, onPick }: PassCountBarsInput): BarSpec[] {
  const last = counts.length - 1;
  return counts.map((count, k) => {
    const bucket = `Correct in ${k} of ${last} ${noun}`;
    return {
      key: k,
      count,
      label: String(k),
      color: k === last ? 'var(--score-5-fill)' : k === 0 ? 'var(--score-1-fill)' : 'var(--score-3-fill)',
      tip: `${bucket}: ${plural(count, 'item')}`,
      name: `${bucket}: ${plural(count, 'item')}, filter the items`,
      onPick: () => onPick(k),
      selected: selected === k,
      disabled: count === 0,
      zero: 'show',
      data: { 'data-correct': k },
    };
  });
}

/** The plot alone (one column per bucket). */
export function PassCountBars(props: PassCountBarsInput) {
  return <BarColumns bars={passCountBars(props)} name={`Items by number of ${props.noun} correct`} />;
}

export function passCountTitle(noun: PassCountNoun): string {
  return `${noun === 'passes' ? 'Passes' : 'Runs'} correct per item`;
}

export interface PassCountCardProps extends PassCountBarsInput {
  /** What "right" means, e.g. "≥80%" (omitted for a pass/fail metric). */
  rule?: string | null;
}

export function PassCountCard({ rule, ...bars }: PassCountCardProps) {
  const n = bars.counts.length - 1;
  return (
    <ChartCard
      title={passCountTitle(bars.noun)}
      data-testid="pass-count-card"
      intro={
        <p className={styles.introCopy}>
          Items by how many of the {n} {bars.noun} got them right{rule ? ` (score ${rule})` : ''}: 0 never,{' '}
          {n} always. Click a bar to filter the items.
        </p>
      }
    >
      <div className={styles.plot} data-part="distribution-bar">
        <PassCountBars {...bars} />
      </div>
    </ChartCard>
  );
}

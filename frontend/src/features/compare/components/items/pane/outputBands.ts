/**
 * The bands of the outputs of a compare item (owner, 2 Dec: "whne laying them out, split them so i know which pass is
 * for which run!!!"). A cohort compare has one band per side. Otherwise the passes of one run make one band per run.
 * With one band only, or when every column is its own run, there are no bands: the outputs stand together. Bands and
 * the columns in them keep the order of `cols` (the display order, baseline first): a band comes where its first column
 * is.
 */

export interface BandColumn {
  i: number;
  run: { ref: string; base: string; label: string };
}

export interface Band<C extends BandColumn> {
  key: string;
  kind: 'side' | 'run';
  /** The side of a cohort compare. */
  letter?: 'A' | 'B';
  /** The side's name ("seed-json-a"), or the run's name with no pass. */
  name: string;
  cols: C[];
}

export interface BandSides {
  left: string[];
  right: string[];
  leftLabel: string;
  rightLabel: string;
}

const noPass = (label: string) => label.replace(/ · pass \d+$/, '');

export function outputBands<C extends BandColumn>(
  cols: C[],
  cohorts: BandSides | null,
  nameOf: (col: C) => string = (col) => col.run.label,
): Band<C>[] | null {
  const bands = sideBands(cols, cohorts) ?? runBands(cols, nameOf);
  if (bands.length < 2 || bands.every((b) => b.cols.length === 1)) return null;
  return bands;
}

function sideBands<C extends BandColumn>(cols: C[], cohorts: BandSides | null): Band<C>[] | null {
  if (!cohorts) return null;
  const on = (refs: string[], col: C) => refs.includes(col.run.ref) || refs.includes(col.run.base);
  const a = cols.filter((col) => on(cohorts.left, col));
  const b = cols.filter((col) => !on(cohorts.left, col) && on(cohorts.right, col));
  if (a.length + b.length !== cols.length) return null;
  const bands = [
    { key: 'A', kind: 'side' as const, letter: 'A' as const, name: cohorts.leftLabel, cols: a },
    { key: 'B', kind: 'side' as const, letter: 'B' as const, name: cohorts.rightLabel, cols: b },
  ].filter((band) => band.cols.length);
  // the columns come in display order (lib/order): the side of the first column (the baseline's) comes first
  return bands.sort((x, y) => cols.indexOf(x.cols[0]!) - cols.indexOf(y.cols[0]!));
}

function runBands<C extends BandColumn>(cols: C[], nameOf: (col: C) => string): Band<C>[] {
  const by = new Map<string, Band<C>>();
  for (const col of cols) {
    const band = by.get(col.run.base);
    if (band) band.cols.push(col);
    else by.set(col.run.base, { key: col.run.base, kind: 'run', name: noPass(nameOf(col)), cols: [col] });
  }
  return [...by.values()];
}

/** The accessible name of a band: "Side A: seed-json-a", or the run's name. */
export const bandLabel = (band: Band<BandColumn>) =>
  band.kind === 'side' ? `Side ${band.letter}: ${band.name}` : band.name;

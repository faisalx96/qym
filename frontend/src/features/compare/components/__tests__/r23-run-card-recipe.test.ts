/**
 * r23 NAV: the compare run card is the run page in small (the hero's Fact cells and the Overview counts), and the
 * sticky section nav draws no line at rest and one hairline only while stuck.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runGridLayout } from '../RunCards';

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) => readFileSync(join(here, '..', '..', '..', rel), 'utf-8');

/** The row sizes and spans of `count` cards at the step of at most `per` a row. */
function rowsAt(count: number, per: number) {
  const { grid, items, alone } = runGridLayout(count);
  const tracks = Number((grid as Record<string, number>)[`--mg-tracks-${per}`]);
  const spans = items.map((s) => Number((s as Record<string, number>)[`--mg-span-${per}`]));
  const rows: number[] = [];
  let used = 0;
  for (const span of spans) {
    if (used === 0) rows.push(0);
    rows[rows.length - 1] = (rows[rows.length - 1] ?? 0) + 1;
    used += span;
    expect(used, `${count} at ${per}: a row never overflows`).toBeLessThanOrEqual(tracks);
    if (used === tracks) used = 0;
  }
  expect(used, `${count} at ${per}: the last row ends at the edge`).toBe(0);
  const lone = alone.map((a) => (a ?? '').split(' ').includes(String(per)));
  return { rows, lone };
}

describe('run cards fill every row (r23)', () => {
  it('splits the cards into the fewest, most even rows at each step', () => {
    expect(rowsAt(5, 4).rows).toEqual([3, 2]);
    expect(rowsAt(5, 3).rows).toEqual([3, 2]);
    expect(rowsAt(5, 2).rows).toEqual([2, 2, 1]);
    expect(rowsAt(7, 4).rows).toEqual([4, 3]);
    expect(rowsAt(6, 4).rows).toEqual([3, 3]);
    expect(rowsAt(3, 2).rows).toEqual([2, 1]);
    expect(rowsAt(4, 3).rows).toEqual([2, 2]);
    expect(rowsAt(8, 4).rows).toEqual([4, 4]);
  });

  it('never leaves an empty slot for 1 to 12 cards at any step', () => {
    for (let n = 1; n <= 12; n += 1) for (let per = 1; per <= 4; per += 1) rowsAt(n, per);
  });

  it('marks a card with a row to itself, so it takes the lone card layout', () => {
    expect(rowsAt(5, 2).lone).toEqual([false, false, false, false, true]);
    expect(rowsAt(5, 3).lone.some(Boolean)).toBe(false);
    expect(rowsAt(1, 4).lone).toEqual([true]);
  });

  it('reads the tracks and spans per step in the stylesheet; a lone card drops the subgrid', () => {
    const css = src('compare/components/RunCards.module.css');
    for (const per of [2, 3, 4]) {
      expect(css).toContain(`repeat(var(--mg-tracks-${per}, 1), minmax(0, 1fr))`);
      expect(css).toContain(`grid-column: span var(--mg-span-${per}, 1);`);
      expect(css).toContain(`.item:not([data-alone~='${per}'])`);
    }
    expect(css).not.toMatch(/--cols/);
  });
});

describe('compare run card recipe (r23)', () => {
  const tsx = src('compare/components/RunCards.tsx');
  const css = src('compare/components/RunCards.module.css');

  it('uses the run hero Fact cells and its tags and formatters', () => {
    expect(tsx).toMatch(/import \{ Fact \} from '@\/features\/run-detail\/components\/RunHero'/);
    for (const name of [
      '<TaskTag',
      '<DatasetVersionTag',
      '<ModelTag',
      '<UserName',
      'formatIsoDateTime(',
      'formatDurationMs(',
    ])
      expect(tsx, name).toContain(name);
    expect(tsx).not.toMatch(/<dt>/);
  });

  it('uses the run page Overview counts: compact-header strip, close tile, red only above zero', () => {
    expect(tsx).toContain('variant="compact-header"');
    expect(tsx).not.toContain('variant="mini"');
    expect(tsx).not.toContain('<Icon name="warning"');
    expect(tsx).toMatch(/counts\.errors > 0 \? \('danger' as const\) : undefined/);
  });

  it('keeps one end group: status, the menu place, the remove X', () => {
    expect(tsx).toMatch(
      /data-part="run-card-end"[\s\S]*data-part="run-status"[\s\S]*run-actions-slot[\s\S]*run-remove/,
    );
    expect(css).toMatch(/\.cards:has\(\[data-part='run-actions'\]\) \.menuSlot/);
    expect(css).toMatch(/grid-template-rows: subgrid/);
  });
});

describe('section nav lines (r23)', () => {
  const css = src('run-detail/components/SectionNav.module.css');
  const tsx = src('run-detail/components/SectionNav.tsx');

  it('draws no line at rest and no top sheen', () => {
    expect(css).toMatch(/border-bottom: 1px solid transparent;/);
    expect(css).not.toMatch(/box-shadow/);
  });

  it('draws one hairline only while stuck', () => {
    expect(css).toMatch(/\.nav\[data-stuck\] \{\s*border-bottom-color: var\(--border-subtle\);\s*\}/);
    expect(tsx).toContain("nav.toggleAttribute('data-stuck', stuck)");
  });
});

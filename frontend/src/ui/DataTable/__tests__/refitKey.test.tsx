/**
 * `refitKey` (feedback 22 Nov: "after filtering the runs list, all columns should auto adjust their widths"): the
 * content fit is measured once per column set and kept through sort, page and poll (C020); a new `refitKey` (the
 * caller's filters) measures it afresh, so a column also becomes narrower.
 */
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataTable, type Column } from '..';
import { FIT_PAD } from '../model';

interface Row {
  id: string;
  name: string;
  note: string;
}
const COLS: Column<Row>[] = [
  { id: 'name', header: 'N', accessor: (r) => r.name },
  { id: 'note', header: 'T', accessor: (r) => r.note },
];
const row = (id: string, name: number, note: number): Row => ({
  id,
  name: 'n'.repeat(name),
  note: 't'.repeat(note),
});
const WIDE = [row('a', 40, 30), row('b', 12, 8)];
const NARROW = [row('b', 12, 8)];
const CHAR = 10;

const widths = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('colgroup col')).map((c) => parseFloat(c.style.width));
const table = (rows: Row[], refitKey?: string) => (
  <DataTable<Row> aria-label="t" columns={COLS} rows={rows} rowKey={(r) => r.id} refitKey={refitKey} />
);

describe('DataTable refitKey', () => {
  beforeEach(() => {
    // a 200 px scroller (narrower than the content, so each column keeps its content width) and 10 px per character
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ top: 0, left: 0, right: 200, bottom: 40, width: 200, height: 40, x: 0, y: 0 }) as DOMRect,
    );
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return (this.textContent ?? '').length * CHAR;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps the measured widths when the rows change under the same key', () => {
    const view = render(table(WIDE, 'all'));
    expect(widths(view.container)).toEqual([40 * CHAR + FIT_PAD, 30 * CHAR + FIT_PAD]);
    view.rerender(table(NARROW, 'all'));
    expect(widths(view.container)).toEqual([40 * CHAR + FIT_PAD, 30 * CHAR + FIT_PAD]);
  });

  it('measures afresh when the key changes, so a column becomes narrower and wider again', () => {
    const view = render(table(WIDE, 'all'));
    view.rerender(table(NARROW, 'status=done'));
    expect(widths(view.container)).toEqual([12 * CHAR + FIT_PAD, 8 * CHAR + FIT_PAD]);
    view.rerender(table(WIDE, 'all'));
    expect(widths(view.container)).toEqual([40 * CHAR + FIT_PAD, 30 * CHAR + FIT_PAD]);
  });

  it('keeps the last widths while the new row set is empty, then fits the rows that arrive', () => {
    const view = render(table(WIDE, 'all'));
    view.rerender(table([], 'status=none'));
    expect(widths(view.container)).toEqual([40 * CHAR + FIT_PAD, 30 * CHAR + FIT_PAD]);
    view.rerender(table(NARROW, 'status=none'));
    expect(widths(view.container)).toEqual([12 * CHAR + FIT_PAD, 8 * CHAR + FIT_PAD]);
  });
});

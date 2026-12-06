/** The value view of the item pane: table detection, the fields of a JSON value in the JSON viewer's kinds, raw JSON, the fold. */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TABLE_PAGE } from '../../../../lib/metricTables';
import {
  BIG_VALUE,
  FOLD_LINES,
  FieldList,
  FieldsOrJson,
  PaneFold,
  Value,
  countParts,
  detailIsCompact,
  isLongText,
  summaryOf,
  tableOf,
} from '../values';

describe('tableOf', () => {
  it('reads a list of like objects as a table, with the union of their keys', () => {
    const t = tableOf([
      { id: 1, name: 'a' },
      { id: 2, city: 'x' },
    ])!;
    expect(t.columns).toEqual(['id', 'name', 'city']);
    expect(t.rows).toHaveLength(2);
    expect(t.total).toBe(2);
  });
  it('reads {columns, rows} with rows as arrays', () => {
    const t = tableOf({
      columns: ['a', 'b'],
      rows: [
        [1, 'x'],
        [2, 'y'],
      ],
    })!;
    expect(t.columns).toEqual(['a', 'b']);
    expect(t.rows[1]).toEqual({ a: 2, b: 'y' });
  });
  it('refuses a scalar list, an empty list, a plain object and a list with a nested value', () => {
    expect(tableOf([1, 2, 3])).toBeNull();
    expect(tableOf([])).toBeNull();
    expect(tableOf({ a: 1 })).toBeNull();
    expect(tableOf([{ a: { b: 1 } }])).toBeNull();
  });
});

describe('detailIsCompact', () => {
  it('is true for short facts only', () => {
    expect(detailIsCompact({ judge: 'gpt-4.1', duration_ms: 12, tags: ['a', 'b'] })).toBe(true);
    expect(detailIsCompact({ rows: [{ a: 1 }] })).toBe(false);
    expect(
      detailIsCompact({
        note: 'A long sentence that explains at length why the answer was not the right one.',
      }),
    ).toBe(false);
  });
});

describe('Value', () => {
  it('shows plain text as prose', () => {
    render(<Value value="Plain answer" label="Output" />);
    expect(screen.getByText('Plain answer')).toBeTruthy();
    expect(document.querySelector('dl')).toBeNull();
  });

  it('shows each key of a JSON value above its value, the value in the kind of the JSON viewer', () => {
    render(
      <Value
        value={JSON.stringify({ channel: 'chat', count: 3, vip: true, note: null, user: { id: 'u1' } })}
        label="Input"
      />,
    );
    const list = screen.getByLabelText('Input');
    const keys = Array.from(list.querySelectorAll('[data-part="key"]')).map((k) => k.textContent);
    expect(keys.slice(0, 4)).toEqual(['channel', 'count', 'vip', 'note']);
    const kind = (text: string) => within(list).getByText(text).getAttribute('data-kind');
    expect(kind('chat')).toBe('string');
    expect(kind('3')).toBe('number');
    expect(kind('true')).toBe('boolean');
    expect(kind('null')).toBe('null');
    // a nested object is a group of fields under its key
    expect(list.querySelector('dl[data-nested]')).not.toBeNull();
    expect(within(list).getByText('1 field')).toBeTruthy();
  });

  it('shows a list of like objects as a table and a query as code', () => {
    render(
      <Value
        value={{
          rows: [
            { sku: 'A-1', qty: 2 },
            { sku: 'B-2', qty: 5 },
          ],
          sql: 'select sku from stock where qty > 1',
        }}
        label="Output"
      />,
    );
    // the platform table (DataTable), named by its key
    expect(document.querySelector('[data-shape="table"] [aria-label="rows"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-shape="table"] tbody tr')).toHaveLength(2);
    expect(screen.getByText('2 rows')).toBeTruthy();
    const code = document.querySelector('pre[data-lang="sql"]')!;
    expect(code.textContent).toBe('select sku\nfrom stock\nwhere qty > 1');
    expect(Array.from(code.querySelectorAll('[data-t="keyword"]')).map((k) => k.textContent)).toEqual([
      'select',
      'from',
      'where',
    ]);
  });

  it('cuts a long table to its first rows, also inside a box that scrolls, and opens and closes it', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ sku: `S-${i}`, qty: i }));
    render(
      <PaneFold.Provider value={false}>
        <Value value={{ rows }} label="Output" />
      </PaneFold.Provider>,
    );
    const count = () => document.querySelectorAll('[data-shape="table"] tbody tr').length;
    expect(count()).toBe(TABLE_PAGE);
    fireEvent.click(screen.getByRole('button', { name: `Show ${30 - TABLE_PAGE} more` }));
    expect(count()).toBe(30);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(count()).toBe(TABLE_PAGE);
  });
  it('shows the raw JSON with a token class for each kind (the --json-* colours)', () => {
    render(<Value value={{ a: 'x', n: 1, ok: false, none: null }} label="Input" raw />);
    const pre = screen.getByLabelText('Input, raw JSON');
    expect(pre.getAttribute('data-lang')).toBe('json');
    const kinds = new Set(Array.from(pre.querySelectorAll('[data-t]')).map((n) => n.getAttribute('data-t')));
    expect([...kinds].sort()).toEqual(['boolean', 'key', 'null', 'number', 'punct', 'string']);
    expect(document.querySelector('dl')).toBeNull();
  });

  it('marks the words of an output that Expected does not have', () => {
    render(
      <Value
        value="Refunds take 7 days in total"
        other="Refunds take 3 days in total"
        side="after"
        label="Output"
      />,
    );
    const marks = Array.from(document.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual(['7']);
  });

  it('says so when nothing was recorded', () => {
    render(<Value value="" label="Output" />);
    expect(screen.getByText('Nothing was recorded')).toBeTruthy();
  });
});

describe('the fold of a very long value', () => {
  it('knows a long text by its lines or by its length', () => {
    expect(isLongText('short')).toBe(false);
    expect(isLongText(Array.from({ length: FOLD_LINES + 1 }, () => 'x').join('\n'))).toBe(true);
    expect(isLongText('x'.repeat(FOLD_LINES * 60 + 1))).toBe(true);
  });

  it('shows a text up to the fold in full, with no button', () => {
    render(<Value value={'A line of text.\n'.repeat(10)} label="Output" />);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('folds a longer text behind Show more and opens it', () => {
    render(<Value value={'A line of text.\n'.repeat(FOLD_LINES + 20)} label="Output" />);
    const more = screen.getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-folded]')).not.toBeNull();
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-folded]')).toBeNull();
  });
});

describe('a large JSON value', () => {
  // two groups of groups, well over BIG_VALUE values
  const big = {
    totals: { revenue: 100, orders: 12 },
    regions: Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`r${i}`, { revenue: i * 10, growth: i / 10, top: `c${i}` }]),
    ),
    debug: { steps: { parse: 1, plan: 2 }, cache: { hit: true } },
  };

  it('counts its values up to a cap', () => {
    expect(countParts({ a: 1, b: [1, 2] })).toBe(5);
    expect(countParts(big)).toBe(BIG_VALUE + 2);
  });

  it('opens its first level and keeps the groups below it closed, each with its count', () => {
    render(<Value value={JSON.stringify(big)} label="Output" />);
    const regions = screen.getByRole('button', { name: /^regions/ });
    expect(regions.getAttribute('aria-expanded')).toBe('true');
    expect(regions.textContent).toContain('12 fields');
    const r0 = screen.getByRole('button', { name: /^r0/ });
    expect(r0.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(r0);
    expect(r0.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(regions);
    expect(regions.getAttribute('aria-expanded')).toBe('false');
  });

  it('opens and closes every group with Expand all and Collapse all', () => {
    render(<Value value={JSON.stringify(big)} label="Output" />);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    const toggles = () =>
      Array.from(document.querySelectorAll('button[aria-expanded]')).map((b) =>
        b.getAttribute('aria-expanded'),
      );
    expect(toggles().every((x) => x === 'true')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(toggles().every((x) => x === 'false')).toBe(true);
  });

  it('leaves a small value open, with no fold toolbar', () => {
    render(<Value value={JSON.stringify({ a: { b: 1 }, c: 2 })} label="Output" />);
    expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull();
    expect(document.querySelector('button[aria-expanded]')).toBeNull();
  });
});

/* r7: deep item metadata (task_metadata.raw_events, 4-5 levels deep) was a wall of open boxes in boxes */
const events = Array.from({ length: 40 }, (_, i) => ({
  type: i % 2 ? 'tool_call' : 'message',
  ts: `2026-11-0${(i % 9) + 1}T10:00:00Z`,
  actor: { role: 'agent', name: `step-${i}` },
  payload: { args: { query: `q${i}`, filters: { region: 'r2', limit: 5 } }, tags: ['a', 'b'] },
}));
const deepMeta = {
  lang: 'en',
  task_metadata: { source: 'seed', raw_events: events, owner: { team: 'eval', tier: 2 } },
  raw_events: events,
};

describe('FieldList with deep data (the item metadata)', () => {
  it('shows only the first layer: every nested value, the first level too, is one closed row with its summary', () => {
    render(<FieldList data={deepMeta} label="Item metadata" />);
    // r18 note 9: scalars in full, task_metadata and raw_events closed on their summary line
    expect(screen.getByText('en')).toBeTruthy();
    expect(screen.queryByText('source')).toBeNull();
    const toggles = screen.getAllByRole('button', { expanded: false });
    expect(toggles.map((b) => b.textContent!.split(/[{[]/)[0]!.trim())).toEqual([
      'task_metadata',
      'raw_events',
    ]);
    const task = toggles[0]!;
    expect(task.textContent).toContain('{ 3 fields }');
    expect(task.textContent).toContain('source, raw_events, owner');
    // the whole row is the toggle (a real disclosure button, so the keyboard reaches it)
    expect(task.hasAttribute('data-row')).toBe(true);
    // opening it shows its own first layer; its nested values are closed again
    fireEvent.click(task);
    expect(task.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('source')).toBeTruthy();
    const closed = screen.getAllByRole('button', { expanded: false });
    const owner = closed.find((b) => b.textContent!.startsWith('owner'))!;
    expect(owner.textContent).toContain('{ 2 fields }');
    expect(owner.textContent).toContain('team, tier');
    expect(screen.queryByText('eval')).toBeNull();
    const nested = closed.find((b) => b.textContent!.startsWith('raw_events'))!;
    expect(nested.textContent).toContain('[ 40 items ]');
    expect(nested.textContent).toContain('{ type, ts, actor, payload }');
    fireEvent.click(owner);
    expect(owner.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('eval')).toBeTruthy();
    // a nested level is a hairline, not a tile: every list of fields in deep data says so
    for (const dl of document.querySelectorAll('dl')) expect(dl.hasAttribute('data-deep')).toBe(true);
  });

  it('opens a list of objects closed, then its entries closed, each on its summary', () => {
    render(<FieldList data={{ rows: [{ id: 1, sub: { a: 1 } }] }} label="Item metadata" />);
    const rows = screen.getByRole('button', { expanded: false });
    expect(rows.textContent).toContain('[ 1 item ]');
    fireEvent.click(rows);
    const entry = screen.getAllByRole('button', { expanded: false })[0]!;
    expect(entry.textContent).toContain('{ 2 fields }');
    fireEvent.click(entry);
    const sub = screen.getAllByRole('button').find((b) => b.textContent!.startsWith('sub'))!;
    expect(sub.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows the first 5 entries of a long list, each closed on its summary, then Show N more', () => {
    render(<FieldList data={{ raw_events: events }} label="Item metadata" />);
    fireEvent.click(screen.getByRole('button', { name: /^raw_events/ }));
    const list = document.querySelector('ol[data-deep]')!;
    expect(list.querySelectorAll(':scope > li')).toHaveLength(5);
    const entry = within(list as HTMLElement).getAllByRole('button')[0]!;
    expect(entry.getAttribute('aria-expanded')).toBe('false');
    expect(entry.textContent).toContain('{ 4 fields }');
    const more = screen.getByRole('button', { name: 'Show 35 more' });
    fireEvent.click(more);
    expect(list.querySelectorAll(':scope > li')).toHaveLength(40);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(list.querySelectorAll(':scope > li')).toHaveLength(5);
    // an entry opens one level: its fields, their own nested values closed again
    fireEvent.click(entry);
    expect(entry.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('message')).toBeTruthy();
    const actor = screen.getAllByRole('button').find((b) => b.textContent!.startsWith('actor'))!;
    expect(actor.getAttribute('aria-expanded')).toBe('false');
  });

  it('writes the summary of an object, a list of values and a list of objects', () => {
    expect(summaryOf({ a: 1, b: 2 })).toEqual({ count: '{ 2 fields }', preview: 'a, b' });
    expect(summaryOf([1, 'x', null])).toEqual({ count: '[ 3 items ]', preview: '1, "x", null' });
    expect(summaryOf([{ id: 1, name: 'a' }])).toEqual({ count: '[ 1 item ]', preview: '{ id, name }' });
  });

  it('leaves the value of a block and the details of a metric as they were: no fold below the first level', () => {
    const { unmount } = render(<Value value={JSON.stringify({ a: { b: { c: 1 } } })} label="Output" />);
    expect(document.querySelector('button[aria-expanded]')).toBeNull();
    expect(screen.getByText('c')).toBeTruthy();
    unmount();
    render(<FieldList data={{ a: { b: { c: 1 } } }} label="Details" detail />);
    expect(document.querySelector('button[aria-expanded]')).toBeNull();
    expect(document.querySelector('[data-deep]')).toBeNull();
  });
});

describe('FieldsOrJson (the Metadata section)', () => {
  it('switches between the fields and the pretty-printed JSON in a box that scrolls, with a copy action', () => {
    render(<FieldsOrJson data={{ lang: 'en', task_metadata: { source: 'seed' } }} label="Item metadata" />);
    const group = screen.getByRole('radiogroup', { name: 'Show item metadata as' });
    expect(within(group).getByRole('radio', { name: 'Fields' })).toBeChecked();
    expect(screen.getByText('source')).toBeTruthy();
    fireEvent.click(within(group).getByRole('radio', { name: 'JSON' }));
    const box = screen.getByRole('region', { name: 'Item metadata, JSON' });
    expect(box.textContent).toContain('"task_metadata": {');
    expect(box.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('button', { name: 'Copy item metadata as JSON' })).toBeTruthy();
    // back to the fields for the next test (the choice is one preference for every pane)
    fireEvent.click(within(group).getByRole('radio', { name: 'Fields' }));
  });
});

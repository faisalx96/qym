/**
 * The item pane of the compare page: the approved order, one Output for each run, the platform's baseline flag, count
 * tag, table and on/off chips, and the row contract of the item list (aria-current, Escape gives the focus back).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { CompareCtx, type CompareValue } from '../../../../CompareContext';
import type { CompareController } from '../../../../hooks/useCompareController';
import { useColumns } from '../../../../hooks/useColumnStats';
import { DetailsProvider, DetailsStore } from '../../../../hooks/useDetails';
import type { CohortGroups } from '../../../../lib/cohort';
import { makePayload, type FixtureRun } from '../../../../lib/__tests__/fixtures';
import { emptyView, type CompareView, type FilteredItem } from '../../../../lib/filters';
import { buildCompareModel } from '../../../../lib/model';
import { itemOutcomes, metricCtx } from '../../../../lib/scoring';
import { ItemList } from '../../ItemList';
import { ItemsUiHost } from '../../ItemsUi';

const ids = ['q1', 'q2', 'q3'];
const run = (id: string, score: number): FixtureRun => ({
  id,
  model: id,
  scores: Object.fromEntries(ids.map((item) => [item, { correct: score >= 0.5 ? 1 : 0, quality: score }])),
});

function Harness({
  runs,
  cohorts = null,
  baseline = null,
  entry = '/projects/demo/compare',
  reasons = false,
}: {
  runs: FixtureRun[];
  cohorts?: CohortGroups | null;
  baseline?: string | null;
  entry?: string;
  /** Give each run a reason on `quality`. */
  reasons?: boolean;
}) {
  const model = useMemo(
    () =>
      buildCompareModel(
        makePayload(runs),
        runs.map((r) => r.id),
      ),
    [runs],
  );
  const store = useMemo(() => {
    const s = new DetailsStore(() => new Promise(() => {}));
    for (const r of model.runs)
      for (const row of r.byItem.values())
        s.put(r.base, {
          ...row,
          input_full: JSON.stringify({ message: `Question ${row.item_id}`, tier: 'gold' }),
          expected_full: `Gold ${row.item_id}`,
          output_full: `Answer of ${r.base} to ${row.item_id}`,
          ...(reasons ? { metric_meta: { quality: { reason: `Reason of ${r.base}` } } } : {}),
        });
    return s;
  }, [model, reasons]);
  const [view, setViewState] = useState<CompareView>(() => ({ ...emptyView(), metric: 'quality', baseline }));
  const ctx = useMemo(() => metricCtx(model, 'quality', {}), [model]);
  const info = useColumns(model, view, cohorts)!;
  const items = useMemo<FilteredItem[]>(
    () => model.itemIds.map((itemId) => ({ itemId, ...itemOutcomes(model, itemId, ctx) })),
    [model, ctx],
  );
  const c = {
    view,
    thresholds: {},
    setView: (patch: Partial<CompareView>) => setViewState((v) => ({ ...v, ...patch })),
  } as unknown as CompareController;
  const value = {
    c,
    model,
    metric: 'quality',
    ctx,
    columns: info.columns,
    baseline: info.baseline,
    order: info.order,
    items,
    itemIds: model.itemIds,
    defs: [],
    slug: 'demo',
    searchPending: false,
    letter: (i: number) => 'ABCDEFGH'[i] ?? String(i + 1),
    cohorts,
  } as unknown as CompareValue;
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[entry]}>
        <DetailsProvider store={store}>
          <CompareCtx.Provider value={value}>
            <ItemsUiHost>
              <ItemList />
            </ItemsUiHost>
          </CompareCtx.Provider>
        </DetailsProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

// r18: the list is the run page's items table (agent A); a row opens its item
const heads = () => Array.from(document.querySelectorAll<HTMLElement>('tr[data-part="item-row"]'));
const pane = () => screen.queryByTestId('item-pane');
const frame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
const two = [run('a', 0.9), run('b', 0.4)];

describe('the compare item list', () => {
  it('has rows that open the item in the pane; the open one is the current row (r18: the items table)', () => {
    render(<Harness runs={two} />);
    const head = heads()[0]!;
    expect(document.querySelector('[data-part="item-chevron"]')).toBeNull();
    expect(head.hasAttribute('aria-expanded')).toBe(false);
    // the row text is the item's prompt (never the braces of a JSON input), else its id
    expect(head.querySelector('[data-part="item-title"]')!.textContent).toMatch(/^[^{]/);
    fireEvent.click(head);
    expect(pane()!.getAttribute('data-item-id')).toBe('q1');
    expect(heads()[0]!.hasAttribute('aria-current')).toBe(true);
    // a press on the next row moves the pane to it
    fireEvent.click(heads()[1]!);
    expect(pane()!.getAttribute('data-item-id')).toBe('q2');
    expect(heads()[0]!.hasAttribute('aria-current')).toBe(false);
  });

  it('r7: gives the number one slot and the text its own direction; a chip equal to the baseline has no mark', () => {
    render(<Harness runs={[run('a', 0.9), run('b', 0.4), run('c', 0.9)]} />);
    const list = screen.getByTestId('item-list');
    // three items: "#" and one digit
    expect(list.style.getPropertyValue('--item-no-w')).toBe('2ch');
    expect(heads()[0]!.querySelector('[data-part="item-index"]')!.textContent).toBe('#1');
    expect(heads()[0]!.querySelector('[data-part="item-title"]')!.getAttribute('dir')).toBe('auto');
    // c scores as the baseline a: no "≈", but the tooltip and the spoken text say "same as the baseline"
    const same = Array.from(
      list.querySelectorAll<HTMLElement>('[data-part="item-score-chip"][data-move="same"]'),
    );
    expect(same.length).toBeGreaterThan(0);
    for (const chip of same) {
      expect(chip.querySelector('[data-part="item-chip-delta"]')).toBeNull();
      expect(chip.textContent).not.toContain('≈');
      expect(chip.getAttribute('title')).toMatch(/same as the baseline$/);
    }
    const worse = list.querySelector<HTMLElement>('[data-part="item-score-chip"][data-move="regressed"]')!;
    expect(worse.querySelector('[data-part="item-chip-delta"]')!.textContent).toMatch(/^▼ −/);
  });

  it('closes on Escape and gives the focus back to the row', async () => {
    render(<Harness runs={two} />);
    fireEvent.click(heads()[1]!);
    expect(pane()).not.toBeNull();
    act(() => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect(pane()).toBeNull();
    await frame();
    expect(document.activeElement).toBe(heads()[1]!);
  });
});

describe('ComparePane', () => {
  it('Copy link keeps every run of the compare (repeated runs= and thr=) and sets item', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(
      <Harness
        runs={two}
        entry="/projects/demo/compare?runs=a&runs=b&thr=quality:0.5&thr=correct:1&item=q1"
      />,
    );
    fireEvent.click(heads()[1]!);
    fireEvent.click(within(pane()!).getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const url = new URL(String((writeText.mock.calls[0] as unknown[])[0]));
    expect(url.pathname).toBe('/projects/demo/compare');
    expect(url.searchParams.getAll('runs')).toEqual(['a', 'b']);
    expect(url.searchParams.getAll('thr')).toEqual(['quality:0.5', 'correct:1']);
    expect(url.searchParams.getAll('item')).toEqual(['q2']);
  });

  it('shows Input, Expected, then the Output row with one Output for each run, then Metrics, Execution and Root cause', () => {
    render(<Harness runs={two} />);
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    expect(p.getAttribute('data-design')).toBe('compare-page');
    const parts = Array.from(p.querySelectorAll('[data-part]'))
      .map((n) => n.getAttribute('data-part')!)
      .filter((x) =>
        ['input', 'expected', 'output', 'metrics-section', 'execution', 'root-cause'].includes(x),
      );
    expect(parts).toEqual([
      'input',
      'expected',
      'output',
      'output',
      'metrics-section',
      'execution',
      'root-cause',
    ]);
    expect(p.querySelector('[data-part="expected"]')!.getAttribute('data-tone')).toBe('gold');
    const tones = Array.from(p.querySelectorAll('[data-part="output"]')).map((o) =>
      o.getAttribute('data-tone'),
    );
    expect(tones).toEqual(['success', 'danger']);
    // Expected stands beside the outputs at first: the first column of the row
    const row = p.querySelector<HTMLElement>('[data-part="output-row"]')!;
    expect(row.querySelectorAll('[data-part="output"]')).toHaveLength(2);
    expect(row.querySelector('[data-part="expected"], [data-part="output"]')).toBe(
      row.querySelector('[data-part="expected"]'),
    );
    // the switch in the head of the row (with the other controls of the row) gives Expected a row of its own
    const layout = within(row).getByRole('radiogroup', { name: 'Expected layout' });
    fireEvent.click(within(layout).getByRole('radio', { name: 'Stacked' }));
    expect(row.querySelector('[data-part="expected"]')).toBeNull();
    expect(row.querySelectorAll('[data-part="output"]')).toHaveLength(2);
    expect(p.querySelector('[data-part="expected"]')).not.toBeNull();
    fireEvent.click(within(layout).getByRole('radio', { name: 'Side by side' }));
    expect(row.querySelector('[data-part="expected"]')).not.toBeNull();
  });

  it('marks the baseline with the platform flag and counts the failed metrics in a count tag', () => {
    render(<Harness runs={two} />);
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    const flags = p.querySelectorAll('[data-part="baseline-tag"]');
    expect(flags.length).toBeGreaterThan(0);
    for (const f of flags) expect(f.getAttribute('data-tone')).toBe('info');
    expect(p.querySelector('[data-count="failed"]')!.textContent).toMatch(/^\d+ failed$/);
    expect(within(p).getByRole('table', { name: 'Metrics of each run' })).toBeTruthy();
    // D12-B: execution is the run page's tile strip, one strip for each run (no table)
    expect(p.querySelector('[data-part="execution"] table')).toBeNull();
    expect(within(p).getByRole('group', { name: 'Execution of a' })).toBeTruthy();
  });

  it('D12-B: the metrics are the run page table: pills, a column per run then Mean and Pass if; reasons open on a row click', () => {
    render(<Harness runs={two} reasons />);
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    const table = within(p).getByRole('table', { name: 'Metrics of each run' });
    const head = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(head).toContain('Metric');
    expect(head).toContain('Mean');
    expect(head).toContain('Pass if');
    // the baseline column comes first and carries the star; the run letters stay
    const letters = Array.from(table.querySelectorAll('[data-part="run-letter"]')).map((t) => t.textContent);
    expect(letters.slice(0, 2)).toEqual(['A', 'B']);
    expect(within(table).getAllByLabelText('Baseline')).toHaveLength(1);
    // the run page's value pill, with the change against the baseline beside the pill of b
    const quality = within(table)
      .getAllByRole('row')
      .find((r) => r.querySelector('[data-part="metric-name"]')?.textContent === 'quality')!;
    expect(quality.querySelectorAll('[data-variant="pill"]').length).toBeGreaterThanOrEqual(3);
    expect(quality.textContent).toMatch(/▼/);
    // the reasons wait behind a click on the row, a column per run
    expect(within(p).queryByText('Reason of a')).toBeNull();
    fireEvent.click(quality);
    expect(quality.hasAttribute('data-open')).toBe(true);
    expect(within(quality).getByText('Reason of a')).toBeTruthy();
    expect(within(quality).getByText('Reason of b')).toBeTruthy();
    expect(within(quality).getByRole('group', { name: 'quality, a' })).toBeTruthy();
    // one edit button per metric; the run it writes to is picked above the field
    fireEvent.click(within(quality).getByRole('button', { name: 'Edit the quality score' }));
    expect(within(p).getByRole('radiogroup', { name: 'Run to edit' })).toBeTruthy();
  });

  it('D12-B: execution is a strip per run, the baseline first: latency of each run, the change under each value', () => {
    render(<Harness runs={two} />);
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    const strips = Array.from(p.querySelectorAll<HTMLElement>('[data-part="run-execution"]'));
    expect(strips).toHaveLength(2);
    expect(strips[0]!.querySelector('[data-part="baseline-tag"]')).not.toBeNull();
    expect(strips[1]!.querySelector('[data-part="baseline-tag"]')).toBeNull();
    // every run keeps its own latency
    for (const s of strips) expect(within(s).getByText('Latency')).toBeTruthy();
    // the baseline has no change; the other run has one under its latency
    expect(strips[0]!.textContent).not.toMatch(/[▲▼≈]/);
    expect(strips[1]!.textContent).toMatch(/▲ \+\d+%|≈ same/);
    // the baseline keeps an empty change line on each tile (hidden, no text), so its tiles are as tall as the others
    const empty = strips[0]!.querySelectorAll('[data-empty][aria-hidden="true"]');
    expect(empty.length).toBeGreaterThan(0);
    expect(empty.length).toBe(strips[1]!.querySelectorAll('[data-move]').length);
    for (const e of empty) expect(e.textContent).toBe('');
  });

  it('with four runs or more, picks the outputs in view with the on/off chips; one stays on', () => {
    render(<Harness runs={[run('a', 0.9), run('b', 0.4), run('c', 0.8), run('d', 0.3)]} />);
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    const group = within(p).getByRole('group', { name: 'Outputs in view' });
    expect(group.hasAttribute('data-toggle-chips')).toBe(true);
    // four runs of their own: no bands, no band switch
    expect(p.querySelector('[data-part="output-group"]')).toBeNull();
    expect(p.querySelector('[data-part="output-group-toggle"]')).toBeNull();
    const chips = within(group).getAllByRole('button');
    expect(chips).toHaveLength(4);
    expect(p.querySelectorAll('[data-part="output"]')).toHaveLength(4);
    fireEvent.click(chips[0]!);
    expect(chips[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(p.querySelectorAll('[data-part="output"]')).toHaveLength(3);
    fireEvent.click(chips[1]!);
    fireEvent.click(chips[2]!);
    fireEvent.click(chips[3]!);
    expect(p.querySelectorAll('[data-part="output"]')).toHaveLength(1);
    fireEvent.click(within(p).getByRole('button', { name: 'All' }));
    expect(p.querySelectorAll('[data-part="output"]')).toHaveLength(4);
  });

  it('a cohort compare puts the outputs of each side in a labelled band; one press hides or shows a side', () => {
    const cohorts: CohortGroups = {
      left: ['a', 'b', 'c'],
      right: ['d', 'e', 'f'],
      leftLabel: 'side-one',
      rightLabel: 'side-two',
      explicit: true,
      k: 3,
    };
    render(
      <Harness
        runs={[run('a', 0.9), run('b', 0.4), run('c', 0.8), run('d', 0.3), run('e', 0.9), run('f', 0.2)]}
        cohorts={cohorts}
      />,
    );
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    const row = p.querySelector<HTMLElement>('[data-part="output-row"]')!;
    const bands = () => Array.from(row.querySelectorAll<HTMLElement>('[data-part="output-group"]'));
    // one band per side, named for it, with its three outputs; the head says how many are in view
    expect(bands().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Side A: side-one',
      'Side B: side-two',
    ]);
    expect(bands().map((b) => b.querySelectorAll('[data-part="output"]').length)).toEqual([3, 3]);
    expect(bands()[0]!.textContent).toContain('3 of 3 in view');
    expect(
      Array.from(bands()[1]!.querySelectorAll('[data-part="output"]')).map((o) =>
        o.getAttribute('aria-label'),
      ),
    ).toEqual(['Output of d', 'Output of e', 'Output of f']);
    // the switch of a side: pressed while all its outputs are in view
    const sideA = within(p).getByRole('button', { name: 'Side A: side-one, all outputs' });
    const sideB = within(p).getByRole('button', { name: 'Side B: side-two, all outputs' });
    expect(sideA).toHaveAttribute('aria-pressed', 'true');
    // one press hides side A: its band leaves the section, its chips are off
    fireEvent.click(sideA);
    expect(sideA).toHaveAttribute('aria-pressed', 'false');
    expect(bands().map((b) => b.getAttribute('aria-label'))).toEqual(['Side B: side-two']);
    const chipsA = within(within(p).getByRole('group', { name: 'Outputs of Side A: side-one' })).getAllByRole(
      'button',
    );
    for (const chip of chipsA) expect(chip).toHaveAttribute('aria-pressed', 'false');
    // side B is all that is in view: its switch does not switch off (one output stays in view)
    expect(sideB).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(sideB);
    expect(row.querySelectorAll('[data-part="output"]')).toHaveLength(3);
    // one chip of side A back on: the side is mixed, its band shows 1 of 3
    fireEvent.click(chipsA[1]!);
    expect(sideA).toHaveAttribute('aria-pressed', 'mixed');
    expect(bands()[0]!.textContent).toContain('1 of 3 in view');
    // a press on a mixed side shows all of it
    fireEvent.click(sideA);
    expect(sideA).toHaveAttribute('aria-pressed', 'true');
    expect(row.querySelectorAll('[data-part="output"]')).toHaveLength(6);
    // the keyboard reaches the switch: a native button, in the tab order
    expect(sideA.tagName).toBe('BUTTON');
    expect(sideA.tabIndex).toBe(0);
  });

  it('round 23: puts the baseline first in the outputs, Metrics and Execution when it is last in URL order', () => {
    render(<Harness runs={[run('a', 0.9), run('b', 0.4), run('c', 0.8)]} baseline="c" />);
    fireEvent.click(heads()[0]!);
    const p = pane()!;
    const outputs = Array.from(
      p.querySelectorAll<HTMLElement>('[data-part="output-row"] [data-part="output"]'),
    );
    expect(outputs.map((o) => o.getAttribute('aria-label'))).toEqual([
      'Output of c',
      'Output of a',
      'Output of b',
    ]);
    // the baseline flag sits on the first output; the letter stays the run's own (C)
    expect(outputs[0]!.querySelector('[data-part="baseline-tag"]')).not.toBeNull();
    expect(outputs[0]!.querySelector('[data-part="run-letter"]')!.textContent).toBe('C');
    const lettersIn = (el: Element) =>
      Array.from(el.querySelectorAll('[data-part="run-letter"]')).map((t) => t.textContent);
    // the Metrics table and the Execution table list the runs in the same order
    const metrics = within(p).getAllByRole('table', { name: 'Metrics of each run' })[0]!;
    expect(lettersIn(metrics).slice(0, 3)).toEqual(['C', 'A', 'B']);
    expect(lettersIn(p.querySelector('[data-part="execution"]')!).slice(0, 3)).toEqual(['C', 'A', 'B']);
  });

  it('round 23: puts side B first when the baseline is on side B; the side letters stay', () => {
    const cohorts: CohortGroups = {
      left: ['a', 'b'],
      right: ['c', 'd'],
      leftLabel: 'side-one',
      rightLabel: 'side-two',
      explicit: true,
      k: 2,
    };
    render(
      <Harness
        runs={[run('a', 0.9), run('b', 0.4), run('c', 0.8), run('d', 0.3)]}
        cohorts={cohorts}
        baseline="d"
      />,
    );
    fireEvent.click(heads()[0]!);
    const row = pane()!.querySelector<HTMLElement>('[data-part="output-row"]')!;
    const bands = Array.from(row.querySelectorAll<HTMLElement>('[data-part="output-group"]'));
    expect(bands.map((b) => b.getAttribute('aria-label'))).toEqual(['Side B: side-two', 'Side A: side-one']);
    expect(
      Array.from(bands[0]!.querySelectorAll('[data-part="output"]')).map((o) => o.getAttribute('aria-label')),
    ).toEqual(['Output of d', 'Output of c']);
  });

  it('the passes of several runs make one band per run; one run of several passes has none', () => {
    const multi = (id: string, score: number): FixtureRun => ({
      ...run(id, score),
      samples: 2,
      scores: Object.fromEntries(ids.map((item) => [item, { correct: [1, 0], quality: [score, score / 2] }])),
    });
    const { unmount } = render(<Harness runs={[multi('a', 0.9), multi('b', 0.4)]} />);
    fireEvent.click(heads()[0]!);
    let p = pane()!;
    const bands = Array.from(p.querySelectorAll<HTMLElement>('[data-part="output-group"]'));
    expect(bands.map((b) => b.getAttribute('aria-label'))).toEqual(['a', 'b']);
    expect(bands.map((b) => b.querySelectorAll('[data-part="output"]').length)).toEqual([2, 2]);
    expect(within(p).getByRole('button', { name: 'a, all passes' })).toHaveAttribute('aria-pressed', 'true');
    unmount();
    render(<Harness runs={[multi('a', 0.9)]} />);
    fireEvent.click(heads()[0]!);
    p = pane()!;
    expect(p.querySelectorAll('[data-part="output"]')).toHaveLength(2);
    expect(p.querySelector('[data-part="output-group"]')).toBeNull();
    expect(p.querySelector('[data-part="output-group-toggle"]')).toBeNull();
  });
});

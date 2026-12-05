/**
 * The compare hero (round 19): the run page's hero card. Band 1 holds the title, the page controls and Export HTML;
 * the facts follow; a cohort compare adds the "Compare sides" band, whose chips rename a side and list its runs.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useMemo } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { CompareCtx, runLetters, type CompareValue } from '../../CompareContext';
import type { CompareController } from '../../hooks/useCompareController';
import { useColumns } from '../../hooks/useColumnStats';
import { makePayload, type FixtureRun } from '../../lib/__tests__/fixtures';
import { resolveCohorts } from '../../lib/cohort';
import { emptyView, type CompareView } from '../../lib/filters';
import { buildCompareModel } from '../../lib/model';
import { metricCtx } from '../../lib/scoring';
import { CompareHero, SWEEP_NEEDS_SIDES } from '../CompareHero';

const ids = ['q1', 'q2', 'q3'];
const run = (id: string, model: string): FixtureRun => ({
  id,
  model,
  scores: Object.fromEntries(ids.map((item) => [item, { correct: 1, quality: 0.8 }])),
});

interface Spies {
  setCohortLabels: ReturnType<typeof vi.fn>;
  setView: ReturnType<typeof vi.fn>;
}

function Harness({ runs, sides, spies }: { runs: FixtureRun[]; sides?: [string[], string[]]; spies: Spies }) {
  const model = useMemo(
    () =>
      buildCompareModel(
        makePayload(runs),
        runs.map((r) => r.id),
      ),
    [runs],
  );
  const view: CompareView = { ...emptyView(), metric: 'quality' };
  const cohorts = useMemo(
    () =>
      sides
        ? resolveCohorts(model, {
            left: sides[0],
            right: sides[1],
            leftLabel: 'Side one',
            rightLabel: 'Side two',
          })
        : null,
    [model, sides],
  );
  const ctx = useMemo(() => metricCtx(model, 'quality', {}), [model]);
  const info = useColumns(model, view)!;
  const letters = runLetters(
    model.runs.map((r) => r.ref),
    cohorts,
  );
  const c = {
    view,
    thresholds: {},
    cohorts,
    setView: spies.setView,
    setCohortLabels: spies.setCohortLabels,
  } as unknown as CompareController;
  const value = {
    c,
    model,
    metric: 'quality',
    ctx,
    columns: info.columns,
    baseline: info.baseline,
    items: [],
    itemIds: model.itemIds,
    defs: [],
    cohorts,
    slug: undefined,
    searchPending: false,
    letter: (i: number) => letters[i] ?? String(i + 1),
  } as unknown as CompareValue;
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/compare']}>
        <CompareCtx.Provider value={value}>
          <CompareHero />
        </CompareCtx.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const spiesOf = (): Spies => ({ setCohortLabels: vi.fn(), setView: vi.fn() });
const COHORT_RUNS = [run('r1', 'model-a'), run('r2', 'model-a'), run('r3', 'model-b'), run('r4', 'model-b')];
const SIDES: [string[], string[]] = [
  ['r1', 'r2'],
  ['r3', 'r4'],
];

describe('CompareHero', () => {
  it('holds the title, the page controls and Export HTML in band 1, then the facts', () => {
    render(<Harness runs={[run('r1', 'model-a'), run('r2', 'model-b')]} spies={spiesOf()} />);
    const hero = screen.getByTestId('compare-hero');
    expect(hero.tagName).toBe('SECTION');
    const actions = hero.querySelector<HTMLElement>('[data-part="page-actions"]')!;
    expect(actions.querySelector('[data-part="baseline-control"]')).not.toBeNull();
    const exportLink = within(actions).getByText('Export HTML').closest('a')!;
    expect(exportLink.getAttribute('href')).toContain('/api/compare/export-html?files=r1&files=r2');
    // r26 (D8): without cohorts the Compare | Sweep switch stays, Sweep is off with its reason; no sides band
    const view = within(hero).getByRole('radiogroup', { name: 'View' });
    const sweep = within(view).getByRole('radio', { name: 'Sweep' });
    expect(sweep).toHaveProperty('disabled', true);
    const wrap = sweep.closest<HTMLElement>('[data-disabled-reason]')!;
    expect(wrap.dataset.reason).toBe(SWEEP_NEEDS_SIDES);
    expect(document.getElementById(sweep.getAttribute('aria-describedby')!)?.textContent).toBe(
      SWEEP_NEEDS_SIDES,
    );
    expect(view.hasAttribute('data-reason-group')).toBe(true);
    expect(within(hero).queryByRole('group', { name: 'Compare sides' })).toBeNull();
    const facts = screen.getByTestId('compare-hero-facts');
    expect(within(facts).getByText('Runs')).toBeTruthy();
    expect(within(facts).getByText('Models')).toBeTruthy();
    expect(within(facts).getByTestId('compare-aligned-items').textContent).toBe('3');
  });

  it('r24: the passes of one run say why Export HTML is off, on hover and on keyboard focus', () => {
    render(<Harness runs={[{ ...run('68a54b96', 'model-a'), samples: 2 }]} spies={spiesOf()} />);
    const actions = screen
      .getByTestId('compare-hero')
      .querySelector<HTMLElement>('[data-part="page-actions"]')!;
    const exportLink = within(actions).getByText('Export HTML').closest('a')!;
    expect(exportLink.getAttribute('aria-disabled')).toBe('true');
    expect(exportLink.getAttribute('href')).toBeNull();
    // focusable, and the reason is its description (the platform's disabled-reason recipe), not "Download …"
    expect(exportLink.tabIndex).toBe(0);
    expect(exportLink.getAttribute('title')).toBeNull();
    const reason = document.getElementById(exportLink.getAttribute('aria-describedby')!)!;
    expect(reason.textContent).toBe(
      'Export needs two or more runs. To export these passes, use Export HTML on the run page.',
    );
    expect(exportLink.closest('[data-disabled-reason]')!.getAttribute('data-reason')).toBe(
      reason.textContent,
    );
  });

  it('r24: a run id in the title is mono, as on the run page; a run name is not', () => {
    const { unmount } = render(
      <Harness runs={[{ ...run('68a54b96', 'model-a'), samples: 2 }]} spies={spiesOf()} />,
    );
    const title = screen.getByTestId('compare-title');
    expect(title.textContent).toBe('2 passes of 68a54b96');
    const id = title.querySelector('[data-id]')!;
    expect(id.textContent).toBe('68a54b96');
    expect(getComputedStyle(id).fontFamily).toContain('var(--font-mono)');
    unmount();
    render(
      <Harness
        runs={[
          { ...run('r1', 'model-a'), name: 'seed-run-a' },
          { ...run('r2', 'model-b'), name: 'seed-run-b' },
        ]}
        spies={spiesOf()}
      />,
    );
    expect(screen.getByTestId('compare-title').querySelector('[data-id]')).toBeNull();
  });

  it('switches Compare and Sweep from band 1 of a cohort compare', () => {
    const spies = spiesOf();
    render(<Harness runs={COHORT_RUNS} sides={SIDES} spies={spies} />);
    const view = screen.getByRole('radiogroup', { name: 'View' });
    fireEvent.click(within(view).getByText('Sweep'));
    expect(spies.setView).toHaveBeenCalledWith({ tab: 'sweep' });
  });

  it('renames a side with the pencil: Enter saves, Escape cancels', () => {
    const spies = spiesOf();
    render(<Harness runs={COHORT_RUNS} sides={SIDES} spies={spies} />);
    const band = screen.getByRole('group', { name: 'Compare sides' });
    const chips = band.querySelectorAll('[data-part="cohort-side"]');
    expect(chips).toHaveLength(2);
    expect(chips[0]!.textContent).toContain('Side one');
    expect(chips[1]!.textContent).toContain('Side two');

    fireEvent.click(within(band).getByRole('button', { name: 'Rename cohort A' }));
    const field = within(band).getByRole('textbox', { name: 'Label for cohort A' });
    fireEvent.change(field, { target: { value: 'Fast prompt' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(spies.setCohortLabels).toHaveBeenCalledWith({ leftLabel: 'Fast prompt' });
    expect(within(band).queryByRole('textbox')).toBeNull();

    spies.setCohortLabels.mockClear();
    fireEvent.click(within(band).getByRole('button', { name: 'Rename cohort B' }));
    const second = within(band).getByRole('textbox', { name: 'Label for cohort B' });
    fireEvent.change(second, { target: { value: 'Ignored' } });
    fireEvent.keyDown(second, { key: 'Escape' });
    expect(within(band).queryByRole('textbox')).toBeNull();
    expect(spies.setCohortLabels).not.toHaveBeenCalled();
  });

  it('does not write an unchanged label', () => {
    const spies = spiesOf();
    render(<Harness runs={COHORT_RUNS} sides={SIDES} spies={spies} />);
    const band = screen.getByRole('group', { name: 'Compare sides' });
    fireEvent.click(within(band).getByRole('button', { name: 'Rename cohort A' }));
    fireEvent.keyDown(within(band).getByRole('textbox', { name: 'Label for cohort A' }), { key: 'Enter' });
    expect(spies.setCohortLabels).not.toHaveBeenCalled();
  });

  it('lists the runs of a side in a popover', async () => {
    render(<Harness runs={COHORT_RUNS} sides={SIDES} spies={spiesOf()} />);
    const band = screen.getByRole('group', { name: 'Compare sides' });
    const trigger = band.querySelectorAll<HTMLElement>('[data-part="cohort-side-runs"]')[1]!;
    expect(trigger.textContent).toContain('2 runs');
    await act(async () => {
      fireEvent.click(trigger);
    });
    const list = document.querySelector<HTMLElement>('[data-part="cohort-side-members"]')!;
    expect(list.textContent).toContain('Side B');
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(list.textContent).toContain('r3');
    expect(list.textContent).toContain('r4');
  });
});

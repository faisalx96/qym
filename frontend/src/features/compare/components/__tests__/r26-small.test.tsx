/**
 * Round 26 (agent SMALL): the baseline is A (D9), the off Sweep says why (D8), one boolean recipe for a cell of many
 * passes (D7 note), and the Tokens per item card only when the counts differ (S5).
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { showTokensCard } from '@/features/run-detail/components/panels/OverviewTab';
import type { Row } from '@/features/run-detail/types';
import { formatBooleanCell, rowPassCount } from '@/lib/metrics';
import { SegmentedControl } from '@/ui';
import { CompareCtx, displayLetters, type CompareValue } from '../../CompareContext';
import type { CompareModel, CompareRun } from '../../lib/model';
import { columnCellFor, metricCellFor } from '../../lib/rowCells';
import { RunLetter } from '../RunTag';

describe('D9: letters follow the display order (the baseline is A)', () => {
  const refs = ['r1', 'r2', 'r3'];

  it('letters the baseline A and the rest in their display order', () => {
    expect(displayLetters(refs, [0, 1, 2], null)).toEqual(['A', 'B', 'C']);
    // the last run is the baseline (J5): it is A, the others follow it
    expect(displayLetters(refs, [2, 0, 1], null)).toEqual(['B', 'C', 'A']);
    expect(displayLetters(refs, [1, 0, 2], null)).toEqual(['B', 'A', 'C']);
  });

  it('keeps the side letters of a cohort compare and numbers each side in display order', () => {
    const cohorts = { left: ['r1', 'r2'], right: ['r3'] };
    expect(displayLetters(refs, [1, 0, 2], cohorts)).toEqual(['A2', 'A1', 'B1']);
  });

  it('letters every run when the order is missing or short (model order for the rest)', () => {
    expect(displayLetters(refs, undefined, null)).toEqual(['A', 'B', 'C']);
    expect(displayLetters(refs, [2], null)).toEqual(['B', 'C', 'A']);
  });

  it('gives the letter tile the colour of its display slot: the baseline takes the first series colour', () => {
    const letters = displayLetters(refs, [2, 0, 1], null);
    const slots = new Map([
      [2, 0],
      [0, 1],
      [1, 2],
    ]);
    const value = {
      letter: (i: number) => letters[i]!,
      slot: (i: number) => slots.get(i) ?? i,
    } as unknown as CompareValue;
    render(
      <CompareCtx.Provider value={value}>
        <RunLetter index={2} />
        <RunLetter index={0} />
      </CompareCtx.Provider>,
    );
    const tiles = document.querySelectorAll<HTMLElement>('[data-part="run-letter"]');
    expect(tiles[0]!.textContent).toBe('A');
    expect(tiles[0]!.style.getPropertyValue('--run')).toBe('var(--chart-1)');
    expect(tiles[1]!.textContent).toBe('B');
    expect(tiles[1]!.style.getPropertyValue('--run')).toBe('var(--chart-2)');
  });
});

describe('D8: a disabled segmented option says why', () => {
  it('wraps the off option in the disabled-reason recipe and describes it', () => {
    render(
      <SegmentedControl<'compare' | 'sweep'>
        label="View"
        value="compare"
        onChange={() => {}}
        options={[
          { value: 'compare', label: 'Compare' },
          { value: 'sweep', label: 'Sweep', disabled: true, disabledReason: 'Sweep compares two sides.' },
        ]}
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'View' });
    expect(group.hasAttribute('data-reason-group')).toBe(true);
    const sweep = screen.getByRole('radio', { name: 'Sweep' });
    expect(sweep).toHaveProperty('disabled', true);
    const wrap = sweep.closest<HTMLElement>('[data-disabled-reason]')!;
    expect(wrap.dataset.reason).toBe('Sweep compares two sides.');
    expect(document.getElementById(sweep.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Sweep compares two sides.',
    );
    // the option that is on has no wrap; keyboard focus inside the group shows the reason (Button.module.css)
    expect(screen.getByRole('radio', { name: 'Compare' }).closest('[data-disabled-reason]')).toBeNull();
  });

  it('adds no wrap when the option is on, even with a reason', () => {
    render(
      <SegmentedControl<'a' | 'b'>
        label="Pick"
        value="a"
        onChange={() => {}}
        options={[
          { value: 'a', label: 'One' },
          { value: 'b', label: 'Two', disabledReason: 'not used' },
        ]}
      />,
    );
    expect(document.querySelector('[data-disabled-reason]')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Pick' }).hasAttribute('data-reason-group')).toBe(false);
  });
});

describe('D7 note: a boolean of many passes reads as a rate', () => {
  it('formats one value True / False and an aggregate as a percent', () => {
    expect(formatBooleanCell(1, false)).toBe('True');
    expect(formatBooleanCell(0, false)).toBe('False');
    expect(formatBooleanCell(1, true)).toBe('100%');
    expect(formatBooleanCell(0, true)).toBe('0%');
    expect(formatBooleanCell(11 / 12, true)).toBe('92%');
    // a single value between 0 and 1 (an edited mean) still reads as a rate
    expect(formatBooleanCell(0.5, false)).toBe('50%');
  });

  it('counts the passes a row aggregates; a pass-scoped row is one value', () => {
    expect(rowPassCount(null, 'correct')).toBe(1);
    expect(rowPassCount({ pass_scores: { correct: [1, 1, 0] } } as unknown as Row, 'correct')).toBe(3);
    expect(rowPassCount({ pass_scores: { correct: [1] } } as unknown as Row, 'correct')).toBe(1);
    expect(
      rowPassCount({ pass_scores: { correct: [1, 0] }, __pass_scope: true } as unknown as Row, 'correct'),
    ).toBe(1);
  });

  const model = {
    types: { correct: 'boolean' },
    directions: { correct: 'maximize' },
    specs: {},
    runs: [{ metricIndex: { correct: 0 } }, { metricIndex: { correct: 0 } }],
  } as unknown as CompareModel;
  const run = model.runs[0] as CompareRun;

  it('a compare cell of a multi-pass row reads the rate, a single pass reads True / False', () => {
    const multi = { metric_values: [1], pass_scores: { correct: [1, 1, 1] } } as unknown as Row;
    expect(metricCellFor(model, run, multi, 'correct').text).toBe('100%');
    const single = { metric_values: [1] } as unknown as Row;
    expect(metricCellFor(model, run, single, 'correct').text).toBe('True');
  });

  it('a Run average column of passes reads the rate', () => {
    const rows = [{ metric_values: [1] }, { metric_values: [1] }] as unknown as Row[];
    expect(columnCellFor(model, [0, 1], rows, 'correct')?.text).toBe('100%');
    expect(columnCellFor(model, [0], rows, 'correct')?.text).toBe('True');
  });
});

describe('S5: the Tokens per item card', () => {
  it('shows only when enough items carry token counts and the counts differ', () => {
    expect(showTokensCard([{ v: 120 }, { v: 120 }, { v: 120 }])).toBe(false);
    expect(showTokensCard([{ v: 120 }, { v: 80 }, { v: 120 }])).toBe(true);
    expect(showTokensCard([{ v: 0 }, { v: 0 }])).toBe(false);
    expect(showTokensCard([{ v: 120 }])).toBe(false);
  });
});

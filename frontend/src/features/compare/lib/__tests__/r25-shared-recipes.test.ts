/**
 * Round 25: the compare page uses the run page's recipes. The nav counts Errors and Root cause over every item (an
 * item counts once when one compared run has it), the Step timings explanation is the section description, and a
 * compared run's name opens its run page (a pass column adds ?pass=N).
 */
import { describe, expect, it } from 'vitest';
import { columnHref } from '../../components/panel/AveragesMatrix';
import { stepsDescription } from '../../components/panel/StepsTab';
import { columnRunHref } from '../labels';
import { buildCompareModel } from '../model';
import { compareNavErrorCount, compareRootCauseCount } from '../navCounts';
import { makePayload } from './fixtures';

function model() {
  const payload = makePayload([
    {
      id: 'a',
      name: 'seed-run-a',
      scores: {
        i1: { correct: 1, quality: 0.9 },
        i2: { correct: 'error', quality: 0.3 },
        i3: { correct: 1, quality: 1 },
      },
      taskErrors: ['i3'],
      metaByItem: { i1: { root_cause: 'wrong-join' } },
    },
    {
      id: 'b',
      name: 'seed-run-b',
      scores: {
        i1: { correct: 1, quality: 0.8 },
        i2: { correct: 0, quality: 0.2 },
        i3: { correct: 0, quality: 0.4 },
      },
      taskErrors: ['i3'],
      metaByItem: { i1: { root_cause: 'wrong-join' }, i2: { root_cause: 'missing-filter' } },
    },
  ]);
  for (const p of payload.runs) p.run.project = { slug: 'seed-project' } as (typeof p.run)['project'];
  return buildCompareModel(payload, ['a', 'b']);
}

describe('compare nav counts (round 25)', () => {
  it('counts an item with an error in at least one compared run once, with the run page tooltip', () => {
    const errors = compareNavErrorCount(model(), false);
    expect(errors.items).toBe(2); // i2 (metric error in a), i3 (task error in both)
    expect(errors.tip).toBe('2 items with a task or metric error in at least one compared run');
  });

  it('names passes in the tooltip when the columns are passes', () => {
    expect(compareNavErrorCount(model(), true).tip).toContain('in at least one compared pass');
  });

  it('counts an item with a root cause in at least one compared run once', () => {
    expect(compareRootCauseCount(model())).toBe(2); // i1 (both runs), i2 (b)
  });
});

describe('Step timings description (round 25)', () => {
  it('follows the view', () => {
    expect(stepsDescription(false, false, 'run')).toMatch(
      /^How long one call of each step takes, one line per run\./,
    );
    expect(stepsDescription(true, true, 'pass')).toMatch(
      /^How much time each kind of work takes.*one line per pass\./,
    );
    expect(stepsDescription(true, false, 'run')).toMatch(/^The average trace, step by step/);
  });
});

describe('run links (round 25)', () => {
  it('links a run to its run page and a pass to its pass view', () => {
    expect(columnRunHref('r1', 'seed-project')).toBe('/projects/seed-project/runs/r1');
    expect(columnRunHref('r1', 'seed-project', 3)).toBe('/projects/seed-project/runs/r1?pass=3');
    expect(columnRunHref('r1', null)).toBeNull();
  });

  it('links a single-run column of the averages, never a merged one', () => {
    const m = model();
    expect(columnHref(m, [0])).toBe('/projects/seed-project/runs/a');
    expect(columnHref(m, [0, 1])).toBeNull();
  });
});

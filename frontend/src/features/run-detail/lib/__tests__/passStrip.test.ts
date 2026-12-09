/**
 * r27 (D7b): the Status of an item with many passes is a strip of its passes, no word. The size rule keeps it inside the
 * Status column at 12, 50 and 100 passes; above 100 passes consecutive passes group and show the worst outcome.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { effectiveThresholds, emptyView } from '../filterRules';
import { itemVerdict } from '../itemVerdict';
import {
  passKinds,
  showsPassStrip,
  stripLayout,
  stripMarks,
  stripSummary,
  stripTitle,
  STRIP_MAX_MARKS,
} from '../passStrip';
import type { StatusKind } from '../rowDisplay';
import { buildRunModel } from '../runModel';
import type { Row, RunPayload } from '../../types';

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../../components/items/PassStrip.module.css'),
  'utf-8',
);

const SCORER_ERROR = { status: 'error', error: 'scorer timed out' };
const specs = {
  accuracy: { score_type: 'percentage', direction: 'maximize', pass_threshold: 0.7, schema_version: 2 },
};
const names = ['accuracy'];

function ctxFor(rows: Row[], samples: number, pass: number | null = null) {
  const payload = {
    run: { run_id: 'r', status: 'COMPLETED', metric_names: names, metric_specs: specs, samples },
    snapshot: { rows, metric_names: names, metric_specs: specs },
  } as unknown as RunPayload;
  const model = buildRunModel(payload, pass);
  return {
    model,
    thresholds: effectiveThresholds(model, emptyView()),
    selectedMetric: 'accuracy',
    repeatAggregate: samples > 1 && !model.viewPass,
  };
}

const repeatItem = (itemId: string, scores: number[], metas: object[], value: number) =>
  ({
    index: 0,
    item_id: itemId,
    status: 'completed',
    metric_values: [value],
    pass_scores: { accuracy: scores },
    pass_metric_meta: { accuracy: metas },
    pass_attempts: scores.map(() => ({ status: 'completed' })),
  }) as unknown as Row;

const repeat = (kind: StatusKind, n: number) => Array.from({ length: n }, () => kind);

describe('pass strip: the size rule', () => {
  it('up to 12 passes: one row of fixed segments', () => {
    expect(stripLayout(1)).toEqual({ group: 1, marks: 1, cols: 1, rows: 1, fixed: true });
    expect(stripLayout(4)).toEqual({ group: 1, marks: 4, cols: 4, rows: 1, fixed: true });
    expect(stripLayout(12)).toEqual({ group: 1, marks: 12, cols: 12, rows: 1, fixed: true });
  });

  it('13 to 100 passes: one segment per pass, at most 25 a line and 4 lines, sharing the width', () => {
    expect(stripLayout(13)).toEqual({ group: 1, marks: 13, cols: 13, rows: 1, fixed: false });
    expect(stripLayout(25)).toEqual({ group: 1, marks: 25, cols: 25, rows: 1, fixed: false });
    expect(stripLayout(26)).toEqual({ group: 1, marks: 26, cols: 13, rows: 2, fixed: false });
    expect(stripLayout(50)).toEqual({ group: 1, marks: 50, cols: 25, rows: 2, fixed: false });
    expect(stripLayout(51)).toEqual({ group: 1, marks: 51, cols: 17, rows: 3, fixed: false });
    expect(stripLayout(100)).toEqual({ group: 1, marks: 100, cols: 25, rows: 4, fixed: false });
  });

  it('more than 100 passes: passes group so the strip has at most 100 marks', () => {
    expect(stripLayout(101)).toEqual({ group: 2, marks: 51, cols: 17, rows: 3, fixed: false });
    expect(stripLayout(250)).toEqual({ group: 3, marks: 84, cols: 21, rows: 4, fixed: false });
    for (const n of [1, 12, 13, 50, 99, 100, 101, 199, 200, 201, 1000, 5000]) {
      const l = stripLayout(n);
      expect(l.marks).toBeLessThanOrEqual(STRIP_MAX_MARKS);
      expect(l.cols).toBeLessThanOrEqual(25);
      expect(l.rows).toBeLessThanOrEqual(4);
      expect(l.cols * l.rows).toBeGreaterThanOrEqual(l.marks);
    }
  });
});

describe('pass strip: the marks', () => {
  it('one mark per pass, in pass order; a fail, an error and a lost pass each have their own look', () => {
    const marks = stripMarks(['pass', 'fail', 'error', 'not_received', 'running', 'pending', 'done']);
    expect(marks.map((m) => [m.kind, m.tone, m.from, m.to])).toEqual([
      ['pass', 'pass', 1, 1],
      ['fail', 'fail', 2, 2],
      ['error', 'error', 3, 3],
      ['not_received', 'not-received', 4, 4],
      ['running', 'running', 5, 5],
      ['pending', 'neutral', 6, 6],
      ['done', 'neutral', 7, 7],
    ]);
  });

  it('the looks are tokens: fail red, error the ⚠ marker colour, a lost pass hollow amber', () => {
    const rule = (seg: string) => {
      const m = css.match(new RegExp(`\\.seg\\[data-seg='${seg}'\\]\\s*\\{([^}]*)\\}`));
      return (m?.[1] ?? '').replace(/\s+/g, ' ').trim();
    };
    expect(rule('pass')).toBe('background: var(--success-fill);');
    expect(rule('fail')).toBe('background: var(--error-fill);');
    expect(rule('error')).toBe('background: var(--metric-error-fill);');
    expect(rule('not-received')).toBe('background: transparent; box-shadow: inset 0 0 0 1px var(--warning);');
    expect(rule('running')).toBe('background: var(--info);');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('a grouped mark shows the worst outcome of its passes', () => {
    // 101 passes: marks of 2; pass 4 failed, pass 7 errored, pass 8 failed
    const kinds = repeat('pass', 101);
    kinds[3] = 'fail';
    kinds[6] = 'error';
    kinds[7] = 'fail';
    const marks = stripMarks(kinds);
    expect(marks).toHaveLength(51);
    expect(marks.slice(0, 5).map((m) => m.kind)).toEqual(['pass', 'fail', 'pass', 'error', 'pass']);
    expect(marks[3]).toMatchObject({ from: 7, to: 8 });
    expect(marks[50]).toMatchObject({ kind: 'pass', from: 101, to: 101 });
  });
});

describe('pass strip: the words', () => {
  it('names the counts', () => {
    const kinds: StatusKind[] = [...repeat('pass', 9), 'fail', 'fail', 'error'];
    expect(stripSummary(kinds)).toBe('9 of 12 passed, 2 failed, 1 error');
    expect(stripSummary(repeat('error', 4))).toBe('0 of 4 passed, 4 errors');
    expect(stripSummary(repeat('pass', 12))).toBe('12 of 12 passed');
    expect(stripSummary(['pass', 'not_received', 'running', 'pending', 'done'])).toBe(
      '1 of 5 passed, 1 not received, 1 running, 1 pending, 1 no verdict',
    );
  });

  it('the tooltip names the passes that did not pass, and the group size', () => {
    const kinds: StatusKind[] = [...repeat('pass', 9), 'fail', 'fail', 'error'];
    expect(stripTitle(kinds)).toBe(
      '9 of 12 passed, 2 failed, 1 error\nFailed: passes 10, 11\nError: pass 12',
    );
    // more than 8 passes of one outcome: the count only
    expect(stripTitle(repeat('fail', 9))).toBe('0 of 9 passed, 9 failed');
    const many = repeat('pass', 250);
    many[0] = 'fail';
    expect(stripTitle(many)).toBe(
      '249 of 250 passed, 1 failed\nFailed: pass 1\nEach mark is 3 passes and shows the worst of them.',
    );
  });
});

describe('pass strip: the passes of an item', () => {
  it('judges each pass as the item pane does: a scorer error is that pass’s Error', () => {
    const row = repeatItem('some', [1, 0.5, 0, 1], [{}, {}, SCORER_ERROR, {}], 0.625);
    const ctx = ctxFor([row], 4);
    expect(passKinds(ctx, ctx.model.rows[0]!, 'accuracy')).toEqual(['pass', 'fail', 'error', 'pass']);
    // the item bar counts the same passes
    expect(itemVerdict(ctx, ctx.model.rows[0]!, 'accuracy').label).toBe('2 of 4 passed');
  });

  it('an item whose outcome never arrived: every pass is not received', () => {
    const row = {
      index: 0,
      item_id: 'lost',
      status: 'not_received',
      metric_values: [null],
    } as unknown as Row;
    const ctx = ctxFor([row], 3);
    expect(passKinds(ctx, ctx.model.rows[0]!, 'accuracy')).toEqual(repeat('not_received', 3));
  });

  it('shows only in the all-passes view of a repeat run', () => {
    const row = repeatItem('some', [1, 1, 1, 1], [{}, {}, {}, {}], 1);
    expect(showsPassStrip(ctxFor([row], 4))).toBe(true);
    expect(showsPassStrip(ctxFor([row], 4, 2))).toBe(false);
    expect(showsPassStrip(ctxFor([repeatItem('one', [1], [{}], 1)], 1))).toBe(false);
  });
});

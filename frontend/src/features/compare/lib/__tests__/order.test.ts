/** Round 23 (owner: "always the baseline is the first run in order, everywhere"): the one display-order function. */
import { describe, expect, it } from 'vitest';
import { metricColumns, resolveBaseline } from '../baseline';
import { discoverExportColumns } from '../csv';
import { buildFieldDefs, defsInDisplayOrder } from '../filters';
import { buildCompareModel } from '../model';
import { displayBases, displayOrder, displayRank, inDisplayOrder, orderColumns, sideOrder } from '../order';
import { makePayload } from './fixtures';

const one = (q: number) => ({ i1: { correct: q > 0.5 ? 1 : 0, quality: q } });
const five = makePayload(
  ['A', 'B', 'C', 'D', 'E'].map((id, k) => ({ id, name: `run-${id}`, scores: one(k / 5) })),
);
const model5 = buildCompareModel(five, ['A', 'B', 'C', 'D', 'E']);
const cols5 = metricColumns(model5, 'each');
const base = (key: string) => resolveBaseline(cols5, key, model5)!;
const refsOf = (order: number[]) => order.map((i) => model5.runs[i]!.ref);

describe('displayOrder over runs', () => {
  it('keeps the selection order when the baseline is the first run', () => {
    expect(refsOf(displayOrder(model5, base('A')))).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('moves a middle baseline to the front and keeps the rest in order', () => {
    expect(refsOf(displayOrder(model5, base('C')))).toEqual(['C', 'A', 'B', 'D', 'E']);
  });

  it('moves the last run to the front when it is the baseline (J5: E, A, B, C, D)', () => {
    expect(refsOf(displayOrder(model5, base('E')))).toEqual(['E', 'A', 'B', 'C', 'D']);
  });

  it('follows a change of baseline at once, and never renumbers the runs', () => {
    const before = displayOrder(model5, base('B'));
    const after = displayOrder(model5, base('D'));
    expect(refsOf(before)).toEqual(['B', 'A', 'C', 'D', 'E']);
    expect(refsOf(after)).toEqual(['D', 'A', 'B', 'C', 'E']);
    // the model, its positions and its column keys stay as they were
    expect(model5.runs.map((r) => r.position)).toEqual([0, 1, 2, 3, 4]);
    expect(cols5.map((c) => c.key)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('falls back to model order without a baseline', () => {
    expect(displayOrder(model5, null)).toEqual([0, 1, 2, 3, 4]);
  });

  it('ranks each model index by its place', () => {
    const rank = displayRank(displayOrder(model5, base('E')));
    expect([0, 1, 2, 3, 4].map((i) => rank.get(i))).toEqual([1, 2, 3, 4, 0]);
  });
});

describe('orderColumns', () => {
  it('puts the baseline column first and reorders the same objects', () => {
    const ordered = orderColumns(cols5, displayOrder(model5, base('E')));
    expect(ordered.map((c) => c.key)).toEqual(['E', 'A', 'B', 'C', 'D']);
    expect(ordered[0]).toBe(cols5[4]);
    // the run indexes of each column stay the model indexes
    expect(ordered.map((c) => c.runIdxs[0])).toEqual([4, 0, 1, 2, 3]);
  });

  it('puts a run-average baseline column first with every pass of the run', () => {
    const payload = makePayload([
      { id: 'one', name: 'single', scores: one(0.4) },
      {
        id: 'rep',
        name: 'repeat',
        samples: 3,
        scores: { i1: { correct: [1, 0, 1], quality: [0.9, 0.2, 0.8] } },
      },
    ]);
    const model = buildCompareModel(payload, ['one', 'rep']);
    const runCols = metricColumns(model, 'run');
    const baseline = resolveBaseline(runCols, 'rep', model)!;
    const order = displayOrder(model, baseline);
    expect(order.map((i) => model.runs[i]!.ref)).toEqual(['rep::pass1', 'rep::pass2', 'rep::pass3', 'one']);
    expect(orderColumns(runCols, order).map((c) => c.key)).toEqual(['rep', 'one']);
    expect(displayBases(model, order)).toEqual(['rep', 'one']);
  });
});

describe('displayOrder over passes', () => {
  const payload = makePayload([
    {
      id: 'rep',
      name: 'repeat',
      samples: 5,
      scores: { i1: { correct: [1, 0, 1, 0, 1], quality: [0.9, 0.2, 0.8, 0.1, 0.7] } },
    },
  ]);
  const model = buildCompareModel(payload, ['rep']);
  const cols = metricColumns(model, 'each');
  const passesOf = (key: string) => {
    const order = displayOrder(model, resolveBaseline(cols, key, model));
    return order.map((i) => model.runs[i]!.pass);
  };

  it('puts the baseline pass first, then the rest in pass order', () => {
    expect(passesOf('rep::pass1')).toEqual([1, 2, 3, 4, 5]);
    expect(passesOf('rep::pass4')).toEqual([4, 1, 2, 3, 5]);
    expect(passesOf('rep::pass5')).toEqual([5, 1, 2, 3, 4]);
  });

  it('orders the pass columns the same way', () => {
    const order = displayOrder(model, resolveBaseline(cols, 'rep::pass4', model));
    expect(orderColumns(cols, order).map((c) => c.key)).toEqual([
      'rep::pass4',
      'rep::pass1',
      'rep::pass2',
      'rep::pass3',
      'rep::pass5',
    ]);
  });
});

describe('displayOrder over cohort sides', () => {
  const ids = ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'];
  const payload = makePayload(ids.map((id, k) => ({ id, name: `run-${id}`, scores: one(k / 6) })));
  const model = buildCompareModel(payload, ids);
  const cols = metricColumns(model, 'each');
  const cohorts = { left: ['L1', 'L2', 'L3'], right: ['R1', 'R2', 'R3'] };
  const orderFor = (key: string) =>
    displayOrder(model, resolveBaseline(cols, key, model), cohorts).map((i) => model.runs[i]!.ref);

  it('keeps side A first when the baseline is on side A, the baseline first inside it', () => {
    expect(orderFor('L1')).toEqual(['L1', 'L2', 'L3', 'R1', 'R2', 'R3']);
    expect(orderFor('L3')).toEqual(['L3', 'L1', 'L2', 'R1', 'R2', 'R3']);
    expect(sideOrder(model, resolveBaseline(cols, 'L2', model), cohorts)).toEqual(['left', 'right']);
  });

  it('puts side B first when the baseline is on side B (C: the last run of side B)', () => {
    expect(orderFor('R3')).toEqual(['R3', 'R1', 'R2', 'L1', 'L2', 'L3']);
    expect(orderFor('R1')).toEqual(['R1', 'R2', 'R3', 'L1', 'L2', 'L3']);
    expect(sideOrder(model, resolveBaseline(cols, 'R3', model), cohorts)).toEqual(['right', 'left']);
  });

  it('follows the cohort lists, not the selection order', () => {
    const mixed = { left: ['R1', 'L1'], right: ['L2', 'R2', 'L3', 'R3'] };
    const order = displayOrder(model, resolveBaseline(cols, 'R2', model), mixed).map(
      (i) => model.runs[i]!.ref,
    );
    // side B first, the baseline first inside it, the rest of each side in selection (model) order
    expect(order).toEqual(['R2', 'L2', 'L3', 'R3', 'L1', 'R1']);
  });
});

describe('inDisplayOrder and displayBases', () => {
  it('lists per-run values in display order with their model index', () => {
    const order = displayOrder(model5, base('D'));
    expect(inDisplayOrder(['a', 'b', 'c', 'd', 'e'], order)).toEqual([
      { item: 'd', index: 3 },
      { item: 'a', index: 0 },
      { item: 'b', index: 1 },
      { item: 'c', index: 2 },
      { item: 'e', index: 4 },
    ]);
  });

  it('keeps model order without an order (test contexts)', () => {
    expect(inDisplayOrder(['a', 'b'], undefined).map((e) => e.index)).toEqual([0, 1]);
  });

  it('lists the base runs with the baseline first', () => {
    expect(displayBases(model5, displayOrder(model5, base('E')))).toEqual(['E', 'A', 'B', 'C', 'D']);
  });
});

describe('consumers of the order', () => {
  const order = displayOrder(model5, base('E'));

  it('groups the CSV export columns per run in display order, with the model-index keys', () => {
    const items = model5.itemIds.map((itemId) => ({
      itemId,
      rows: model5.runs.map((r) => r.byItem.get(itemId) ?? null),
    }));
    const groups = discoverExportColumns(model5, items, 4, order).slice(-5);
    expect(groups.map((g) => g.group)).toEqual([4, 0, 1, 2, 3].map((i) => model5.runs[i]!.label));
    expect(groups[0]!.columns.every((c) => c.key.startsWith('run:4:'))).toBe(true);
  });

  it('lists the per-run filter fields and Winner choices in display order, with the model-index ids', () => {
    const defs = defsInDisplayOrder(buildFieldDefs(model5, 'quality'), order);
    expect(defs.filter((d) => d.id.startsWith('score:')).map((d) => d.id)).toEqual([
      'score:4',
      'score:0',
      'score:1',
      'score:2',
      'score:3',
    ]);
    const winner = defs.find((d) => d.id === 'winner')!;
    expect(winner.choices!.map((c) => c.value).slice(0, 3)).toEqual(['tie', 'win_4', 'only_4']);
    // the fields that are not per run keep their places
    const plain = (list: typeof defs) => list.filter((d) => !d.id.startsWith('score:')).map((d) => d.id);
    expect(plain(defs)).toEqual(plain(buildFieldDefs(model5, 'quality')));
  });
});

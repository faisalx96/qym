import { describe, expect, it } from 'vitest';
import { flattenSteps, normalizeLatency, walkSteps } from '@/features/run-detail/lib/latencyModel';
import type { StepLatencyGroup, StepLatencyPayload, StepLatencyTreeNode } from '@/features/run-detail/types';
import {
  columnRowsCsv,
  compareStepsCsv,
  compareStepsSvg,
  csvCell,
  laneModels,
  mergedFacts,
  mergeOrder,
  mergeSteps,
  stepChange,
  type StepLane,
} from '../stepTimings';

function group(over: Partial<StepLatencyGroup> = {}, ms = 200): StepLatencyGroup {
  return {
    phase: 'task',
    kind: 'LLM',
    step_type: 'llm:test',
    n: 4,
    error_count: 0,
    mean_ms: ms,
    median_ms: ms,
    min_ms: ms,
    max_ms: ms,
    p5_ms: ms,
    p25_ms: ms,
    p75_ms: ms,
    p95_ms: ms,
    cv: 0,
    ...over,
  };
}

function tnode(
  name: string | null,
  kind: string,
  ms: number,
  over: Partial<StepLatencyTreeNode> = {},
  children: StepLatencyTreeNode[] = [],
): StepLatencyTreeNode {
  const { phase: _phase, step_type: _st, ...g } = group({}, ms);
  return {
    ...g,
    name,
    kind,
    phase: 'task',
    step: !children.length,
    models: [],
    in_traces: 4,
    calls: 4,
    time_per_trace_ms: ms,
    tokens_total: 0,
    children,
    ...over,
  };
}

/** A run of 4 traces: an agent with a plan step, an optional rerank, an answer step. */
function run(plan: number, answer: number, rerank: number | null = null, groups = true): StepLatencyPayload {
  const kids = [
    tnode('plan', 'LLM', plan, { models: ['model-small'] }),
    ...(rerank != null ? [tnode('rerank', 'RETRIEVER', rerank)] : []),
    tnode('answer', 'LLM', answer, { models: ['model-large'] }),
  ];
  return {
    run_ids: ['r'],
    rollup: 'site',
    trace_count: 4,
    groups: [group({ step_type: 'llm:plan', name: 'plan' }, plan)],
    ...(groups
      ? {
          tree: tnode(null, 'CHAIN', plan + answer + (rerank ?? 0), { step: false }, [
            tnode('agent', 'AGENT', plan + answer, { step: false }, kids),
          ]),
          kinds: [
            {
              ...group({}, plan + answer),
              kind: 'LLM',
              calls: 8,
              in_traces: 4,
              avg_call_ms: 1,
              time_per_trace_ms: 1,
            },
          ],
        }
      : {}),
  };
}

const lane = (i: number, over: Partial<StepLane> = {}): StepLane => ({
  key: `k${i}`,
  index: i,
  letter: 'ABCD'[i]!,
  name: `run-${i}`,
  baseline: i === 0,
  ...over,
});

const ORDER = { key: 'order' as const, dir: -1 as const };

describe('mergeOrder: one sibling order for every column', () => {
  it('keeps the first list and puts an extra id after its left sibling', () => {
    expect(
      mergeOrder([
        [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
        [{ id: 'a' }, { id: 'x' }, { id: 'b' }, { id: 'y' }],
        [{ id: 'z' }],
      ]),
    ).toEqual(['z', 'a', 'x', 'b', 'y', 'c']);
  });
});

describe('mergeSteps: one row per step, one line per column', () => {
  const lanes = [lane(0), lane(1), lane(2)];
  const models = () =>
    laneModels([
      normalizeLatency(run(400, 1500)),
      normalizeLatency(run(440, 2400)),
      normalizeLatency(run(280, 1400, 130)),
    ]);

  it('keeps a step that only one column ran, in its trace position, with the others empty', () => {
    const merged = mergeSteps(models(), lanes);
    const rows = flattenSteps(merged.roots, { query: '', sort: ORDER, traces: 1, isOpen: () => true });
    expect(rows.map((r) => r.node.name)).toEqual(['Whole trace', 'agent', 'plan', 'rerank', 'answer']);
    const rerank = rows.find((r) => r.node.name === 'rerank')!.node;
    const lines = merged.lanes.get(rerank.id)!;
    expect(lines.map((n) => (n ? n.stats.med : null))).toEqual([null, null, 130]);
    expect(rerank.facts).toBe('only in C');
  });

  it('gives every line its own numbers and the row the baseline numbers', () => {
    const merged = mergeSteps(models(), lanes);
    const answer = walkSteps(merged.roots).find((n) => n.name === 'answer')!;
    expect(answer.stats.med).toBe(1500);
    expect(merged.lanes.get(answer.id)!.map((n) => n!.stats.med)).toEqual([1500, 2400, 1400]);
    expect(merged.perTrace).toBe(true);
  });

  it('sorts rows by the baseline column, and by the next column when the baseline lacks the step', () => {
    const merged = mergeSteps(models(), [
      lane(0, { baseline: false }),
      lane(1, { baseline: true }),
      lane(2, { baseline: false }),
    ]);
    const rows = flattenSteps(merged.roots, {
      query: '',
      sort: { key: 'med', dir: -1 },
      traces: 1,
      isOpen: () => true,
    });
    const agentKids = rows.filter((r) => r.depth === 2).map((r) => r.node.name);
    expect(agentKids).toEqual(['answer', 'plan', 'rerank']);
  });

  it('names the columns that lack a step, and ignores a column with no answer', () => {
    const merged = mergeSteps([...models().slice(0, 2), null], lanes);
    // C has no answer: it says nothing about where plan runs, so A and B (both run it) leave no note.
    const plan = walkSteps(merged.roots).find((n) => n.name === 'plan')!;
    expect(plan).toBeDefined();
    expect(plan.facts).toBeNull();
    expect(merged.lanes.get(plan.id)!.map(Boolean)).toEqual([true, true, false]);
    expect(mergedFacts([{} as never, null, null], lanes)).toBe('only in A');
    expect(mergedFacts([{} as never, null, {} as never], lanes)).toBe('not in B');
    expect(mergedFacts([{} as never, null, null], lanes, [true, false, true])).toBe('only in A');
  });

  it('reads every column by step sites when one column has no average trace', () => {
    const ms = laneModels([normalizeLatency(run(400, 1500)), normalizeLatency(run(440, 2400, null, false))]);
    expect(ms.every((m) => m && !m.perTrace)).toBe(true);
  });

  it('merges the By kind rows too', () => {
    const merged = mergeSteps(models(), lanes);
    expect(merged.kinds.map((k) => k.name).length).toBeGreaterThan(0);
    const llm = merged.kinds[0]!;
    expect(merged.lanes.get(llm.id)!.every(Boolean)).toBe(true);
  });
});

describe('stepChange: the median against the baseline line', () => {
  const node = (med: number) => ({ stats: { med } }) as never;
  it('says slower or faster, flat inside 2%, nothing for the baseline or a missing line', () => {
    expect(stepChange(node(112), node(100))).toEqual({ text: '12% slower', verdict: 'slower' });
    expect(stepChange(node(92), node(100))).toEqual({ text: '8% faster', verdict: 'faster' });
    expect(stepChange(node(101), node(100))?.verdict).toBe('flat');
    expect(stepChange(null, node(100))).toBeNull();
    expect(stepChange(node(100), null)).toBeNull();
    const same = node(100);
    expect(stepChange(same, same)).toBeNull();
  });
});

describe('exports', () => {
  const lanes = [lane(0), lane(1)];
  const merged = mergeSteps(
    laneModels([normalizeLatency(run(400, 1500)), normalizeLatency(run(440, 1200, 90))]),
    lanes,
  );
  const rows = flattenSteps(merged.roots, { query: '', sort: ORDER, traces: 1, isOpen: () => true });

  it('CSV summary: one line per row and column, the change against the baseline, none for a missing line', () => {
    const csv = compareStepsCsv(rows, merged, lanes).trim().split('\n');
    expect(csv[0]!.startsWith('column,baseline,path,')).toBe(true);
    expect(csv[0]!.endsWith(',median_change')).toBe(true);
    const answer = csv.filter((l) => l.includes('Whole trace / agent / answer'));
    expect(answer).toHaveLength(2);
    expect(answer[0]!.startsWith('run-0,yes,')).toBe(true);
    expect(answer[1]!.endsWith(',20% faster')).toBe(true);
    expect(csv.filter((l) => l.includes('/ rerank'))).toHaveLength(1);
  });

  it('CSV cells: quotes, and a leading formula sign is defused', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(NaN)).toBe('');
    expect(columnRowsCsv([{ column: 'A run', rows: [{ x: 1 }, { y: 'z' }] }])).toBe(
      'column,x,y\nA run,1,\nA run,,z\n',
    );
  });

  it('SVG: a legend of the columns, a line per column, escaped names', () => {
    const svg = compareStepsSvg(
      rows,
      merged,
      [
        { ...lanes[0]!, color: 'var(--chart-1)' },
        { ...lanes[1]!, name: 'a<b', color: 'var(--chart-2)' },
      ],
      { x: () => 50, ticks: [100, 1000] },
      (t) => t,
    );
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('A run-0 (baseline)');
    expect(svg).toContain('B a&lt;b');
    expect(svg).not.toContain('a<b');
    expect(svg).toContain('not here');
  });
});

/**
 * Step timings across compared columns (runs or passes). Each column's step timings is the run page's model
 * (`stepsModel` of its own answer); this module merges them by row id into one tree, so a step reads as one row with
 * one line per column, and builds the compare exports. A step that only some columns ran keeps its row; the other
 * columns show no plot there.
 */
import {
  fmtMs,
  stepsModel,
  stepTone,
  tickLabel,
  type LatencyData,
  type StepNode,
  type StepRow,
  type StepsAxis,
  type StepsModel,
} from '@/features/run-detail/lib/latencyModel';
import type { StepLatencyGroup } from '@/features/run-detail/types';
import { latencyChange } from './baseline';

/** One compared column as the step timings see it. */
export interface StepLane {
  key: string;
  /** Position of the column's first run: palette and letter. */
  index: number;
  letter: string;
  name: string;
  baseline: boolean;
}

export interface MergedSteps {
  /** Each plot is the time in one trace (every column has an average trace); false: one call. */
  perTrace: boolean;
  /** By step: one carrier node per row, the baseline column's numbers (sorting), the union of the children. */
  roots: StepNode[];
  kinds: StepNode[];
  /** Each row's node in each column (null: the column has no such row). */
  lanes: ReadonlyMap<string, ReadonlyArray<StepNode | null>>;
  /** Each column's model (null: the column has no answer yet or no traces). */
  models: ReadonlyArray<StepsModel | null>;
}

/**
 * The run page's model of every column. When one column's traces do not merge into an average trace, every column
 * reads its step sites, so the rows of all columns match.
 */
export function laneModels(data: ReadonlyArray<LatencyData | null>): Array<StepsModel | null> {
  const allTrees = data.every((d) => !d || !!d.tree);
  return data.map((d) => (d ? stepsModel(allTrees ? d : { ...d, tree: null }) : null));
}

/** The ids of sibling lists in one order: the first list's order, another list's extra ids after their left sibling. */
export function mergeOrder(lists: ReadonlyArray<ReadonlyArray<{ id: string }>>): string[] {
  const order: string[] = [];
  for (const list of lists) {
    let prev = -1;
    for (const n of list) {
      const at = order.indexOf(n.id);
      if (at >= 0) {
        prev = at;
        continue;
      }
      order.splice(prev + 1, 0, n.id);
      prev += 1;
    }
  }
  return order;
}

/** The facts under a row's name: which columns lack the step, else the columns' shared facts. */
export function mergedFacts(
  nodes: ReadonlyArray<StepNode | null>,
  lanes: ReadonlyArray<StepLane>,
  known: ReadonlyArray<boolean> = lanes.map(() => true),
): string | null {
  // A column with no answer (no traces, or a failed read) says nothing about where a step runs.
  const present = lanes.filter((_, i) => known[i] && !!nodes[i]).map((l) => l.letter);
  const missing = lanes.filter((_, i) => known[i] && !nodes[i]).map((l) => l.letter);
  const facts = Array.from(new Set(nodes.filter((n): n is StepNode => !!n).map((n) => n.facts)));
  const shared = facts.length === 1 ? facts[0] : null;
  const where = !missing.length
    ? null
    : present.length === 1
      ? `only in ${present[0]}`
      : `not in ${missing.join(', ')}`;
  return [where, shared].filter(Boolean).join(' · ') || null;
}

function mergeForest(
  forests: ReadonlyArray<ReadonlyArray<StepNode> | null>,
  lanes: ReadonlyArray<StepLane>,
  traces: ReadonlyArray<number>,
  baseline: number,
  known: ReadonlyArray<boolean>,
  out: Map<string, Array<StepNode | null>>,
): StepNode[] {
  const lists = forests.map((f) => f ?? []);
  return mergeOrder(lists).map((id) => {
    const nodes = lists.map((list) => list.find((n) => n.id === id) ?? null);
    out.set(id, nodes);
    const at = nodes[baseline] ? baseline : nodes.findIndex((n) => !!n);
    const base = nodes[at]!;
    const kids = nodes.some((n) => n?.children?.length)
      ? mergeForest(
          nodes.map((n) => n?.children ?? null),
          lanes,
          traces,
          baseline,
          known,
          out,
        )
      : null;
    return {
      ...base,
      models: Array.from(new Set(nodes.flatMap((n) => n?.models ?? []))),
      // Calls per trace of the sorting column, so the rows sort with one trace count (1).
      calls: traces[at] ? base.calls / traces[at]! : 0,
      facts: mergedFacts(nodes, lanes, known),
      children: kids,
    };
  });
}

/** One tree for the compared columns: By step and By kind, each row with its node in every column. */
export function mergeSteps(
  models: ReadonlyArray<StepsModel | null>,
  lanes: ReadonlyArray<StepLane>,
): MergedSteps {
  const baseline = Math.max(
    0,
    lanes.findIndex((l) => l.baseline),
  );
  const traces = models.map((m) => m?.traces ?? 0);
  const known = models.map((m) => !!m);
  const lanesById = new Map<string, Array<StepNode | null>>();
  const roots = mergeForest(
    models.map((m) => m?.roots ?? null),
    lanes,
    traces,
    baseline,
    known,
    lanesById,
  );
  const kinds = mergeForest(
    models.map((m) => m?.kinds ?? null),
    lanes,
    traces,
    baseline,
    known,
    lanesById,
  );
  const present = models.filter((m): m is StepsModel => !!m);
  return {
    perTrace: present.length > 0 && present.every((m) => m.perTrace),
    roots,
    kinds,
    lanes: lanesById,
    models,
  };
}

/** A column's change against the baseline on a row's median ('12% slower'), or null without both numbers. */
export function stepChange(
  node: StepNode | null,
  base: StepNode | null,
): { text: string; verdict: 'slower' | 'faster' | 'flat' } | null {
  if (!node || !base || node === base) return null;
  const a = node.stats.med;
  const b = base.stats.med;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= 0) return null;
  return latencyChange((a - b) / b);
}

/** The time per trace of a node, or NaN when none of its calls was timed. */
export const timePerTrace = (n: StepNode) => (n.stats.n ? n.perTrace : NaN);

// ── exports ────────────────────────────────────────────────────────────────────────────────────────────────────

/** One CSV cell: quoted, and a leading formula sign defused (the run page's rule). */
export function csvCell(v: string | number | null | undefined): string {
  if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return '';
  let s = typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const line = (cells: Array<string | number | null | undefined>) => cells.map(csvCell).join(',');

/**
 * The rows of the view as CSV (Export, CSV summary): one line per row and column, with its path from the top and
 * the change of its median against the baseline.
 */
export function compareStepsCsv(
  rows: ReadonlyArray<StepRow>,
  merged: Pick<MergedSteps, 'lanes' | 'models' | 'perTrace'>,
  lanes: ReadonlyArray<StepLane>,
): string {
  const head = [
    'column',
    'baseline',
    'path',
    'depth',
    'name',
    'kind',
    'phase',
    'models',
    'plot',
    'in_traces',
    'traces',
    'calls',
    'calls_per_trace',
    'time_per_trace_ms',
    'timed',
    'errors',
    'mean_ms',
    'p5_ms',
    'p25_ms',
    'median_ms',
    'p75_ms',
    'p95_ms',
    'tokens',
    'median_change',
  ];
  const b = Math.max(
    0,
    lanes.findIndex((l) => l.baseline),
  );
  const out: string[] = [head.join(',')];
  const path: string[] = [];
  for (const { node: carrier, depth } of rows) {
    path.length = depth;
    path.push(carrier.name);
    const nodes = merged.lanes.get(carrier.id) ?? [];
    lanes.forEach((lane, i) => {
      const node = nodes[i];
      if (!node) return;
      const traces = merged.models[i]?.traces ?? 0;
      const st = node.stats;
      out.push(
        line([
          lane.name,
          lane.baseline ? 'yes' : '',
          path.join(' / '),
          depth,
          node.name,
          node.rawKind,
          node.phase,
          node.models.join(' · '),
          merged.perTrace && node.inTraces != null ? 'one trace' : 'one call',
          node.inTraces,
          traces,
          node.calls,
          traces ? node.calls / traces : null,
          node.perTrace,
          st.n,
          st.err,
          st.mean,
          st.p5,
          st.p25,
          st.med,
          st.p75,
          st.p95,
          st.tok || null,
          stepChange(node, nodes[b] ?? null)?.text ?? null,
        ]),
      );
    });
  }
  return out.join('\n') + '\n';
}

/** Rows of objects as CSV with a leading column name: the union of the keys, in first-seen order. */
export function columnRowsCsv(parts: ReadonlyArray<{ column: string; rows: ReadonlyArray<object> }>): string {
  const keys: string[] = [];
  for (const p of parts)
    for (const r of p.rows) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
  const cell = (v: unknown) =>
    typeof v === 'number' || typeof v === 'string' || v == null
      ? (v as string | number | null)
      : JSON.stringify(v);
  const out = [['column', ...keys].join(',')];
  for (const p of parts)
    for (const r of p.rows) {
      const rec = r as Record<string, unknown>;
      out.push(line([p.column, ...keys.map((k) => cell(rec[k]))]));
    }
  return out.join('\n') + '\n';
}

/** Each column's step sites (CSV by step and model) from the answers already on the page. */
export function compareSitesCsv(
  parts: ReadonlyArray<{ column: string; groups: ReadonlyArray<StepLatencyGroup> }>,
): string {
  return columnRowsCsv(parts.map((p) => ({ column: p.column, rows: p.groups })));
}

const xmlEsc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The visible rows as a standalone SVG (Export, SVG plot): the run page's plot with one line per column, the column's
 * letter in its colour, and a legend of the columns. `color` resolves a token such as `var(--chart-4)`.
 */
export function compareStepsSvg(
  rows: ReadonlyArray<StepRow>,
  merged: Pick<MergedSteps, 'lanes'>,
  lanes: ReadonlyArray<StepLane & { color: string }>,
  axis: StepsAxis,
  color: (token: string) => string,
  caption = '',
): string {
  const W = 1180;
  const LABEL = 340;
  const TAG = 40;
  const NUM = 200;
  const laneH = 24;
  const gap = 8;
  const legendH = 26;
  const top = 34 + legendH;
  const trackW = W - LABEL - TAG - NUM - 24;
  const X = (v: number) => LABEL + TAG + (trackW * axis.x(v)) / 100;
  const blockH = lanes.length * laneH + gap;
  const H = top + rows.length * blockH + (caption ? 30 : 12);
  const c = (name: string) => color(`var(${name})`);
  const b = Math.max(
    0,
    lanes.findIndex((l) => l.baseline),
  );
  let s =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ` +
    `font-family="ui-monospace, Menlo, Consolas, monospace" font-size="11">` +
    `<rect width="100%" height="100%" fill="${c('--bg-surface')}"/>`;
  let lx = 8;
  lanes.forEach((l) => {
    const label = `${l.letter} ${l.name}${l.baseline ? ' (baseline)' : ''}`;
    s +=
      `<rect x="${lx}" y="10" width="10" height="10" rx="2" fill="${color(l.color)}"/>` +
      `<text x="${lx + 14}" y="19" fill="${c('--text-primary')}" font-family="system-ui, sans-serif">${xmlEsc(label)}</text>`;
    lx += 14 + label.length * 6.6 + 18;
  });
  const bottom = top + rows.length * blockH;
  axis.ticks.forEach((t) => {
    s +=
      `<line x1="${X(t)}" x2="${X(t)}" y1="${top - 6}" y2="${bottom}" stroke="${c('--border-subtle')}"/>` +
      `<text x="${X(t)}" y="${top - 12}" text-anchor="middle" fill="${c('--text-muted')}">${tickLabel(t)}</text>`;
  });
  rows.forEach(({ node: carrier, depth }, i) => {
    const y0 = top + i * blockH;
    const nodes = merged.lanes.get(carrier.id) ?? [];
    const tone = color(stepTone(carrier));
    const models = carrier.models.filter((m) => m !== carrier.name);
    const name = carrier.name + (models.length ? ' · ' + models.join(' · ') : '');
    s +=
      `<rect x="${8 + depth * 14}" y="${y0 + laneH / 2 - 5}" width="10" height="10" rx="2" fill="${tone}"/>` +
      `<text x="${24 + depth * 14}" y="${y0 + laneH / 2 + 4}" fill="${c('--text-primary')}">${xmlEsc(name)}</text>`;
    lanes.forEach((l, j) => {
      const y = y0 + j * laneH + laneH / 2;
      const node = nodes[j];
      s += `<text x="${LABEL + 4}" y="${y + 4}" fill="${color(l.color)}" font-weight="700">${xmlEsc(l.letter)}</text>`;
      if (!node) {
        s += `<text x="${LABEL + TAG}" y="${y + 4}" fill="${c('--text-muted')}" font-family="system-ui, sans-serif">not here</text>`;
        return;
      }
      const st = node.stats;
      if (Number.isFinite(st.med)) {
        s +=
          `<line x1="${X(st.p5)}" x2="${X(st.p95)}" y1="${y}" y2="${y}" stroke="${tone}" stroke-opacity=".6" stroke-width="1.5"/>` +
          `<rect x="${X(st.p25)}" y="${y - 5}" width="${Math.max(2, X(st.p75) - X(st.p25))}" height="10" rx="3" fill="${tone}" fill-opacity=".8"/>` +
          `<rect x="${X(st.med) - 1}" y="${y - 8}" width="2" height="16" fill="${c('--text-primary')}"/>`;
      }
      const change = j === b ? null : stepChange(node, nodes[b] ?? null);
      const fill =
        change?.verdict === 'slower'
          ? c('--error-text')
          : change?.verdict === 'faster'
            ? c('--success')
            : c('--text-secondary');
      s += `<text x="${W - NUM + 70}" y="${y + 4}" text-anchor="end" fill="${c('--text-secondary')}">${fmtMs(st.med)}</text>`;
      if (change)
        s += `<text x="${W - 12}" y="${y + 4}" text-anchor="end" fill="${fill}">${xmlEsc(change.text)}</text>`;
    });
  });
  if (caption)
    s += `<text x="8" y="${H - 10}" fill="${c('--text-muted')}" font-family="system-ui, sans-serif">${xmlEsc(caption)}</text>`;
  return s + '</svg>';
}

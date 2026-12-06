/**
 * Run labels (compare.html compareRunLabels): columns tell runs apart by model
 * and start date; when every run uses one model the label is the part of the
 * run name the runs do not share. Full names go in the title.
 */
import { runPath } from '@/app/routes';
import { formatShortDay, formatTableDate, toDate } from '@/lib/dates';
export interface LabelInput {
  base: string;
  name: string;
  model: string;
  started: string;
}

export interface RunLabel {
  label: string;
  title: string;
}

export function modelShortName(raw: unknown): string {
  const text = String(raw ?? '').trim();
  return text ? (text.split('/').filter(Boolean).pop() ?? '') : '';
}

/** 'Sep 14' or the table form 'Sep 14 · 19:05' (lib/dates, C048). */
export function dateLabel(value: string, withTime = false, now: Date = new Date()): string {
  if (!value || !toDate(value)) return '';
  return withTime ? formatTableDate(value, now) : formatShortDay(value, now);
}

/** The distinct part of each name after the prefix they all share; null when none is worth stripping. */
export function stripSharedPrefix(names: string[]): string[] | null {
  if (names.length < 2) return null;
  let prefix = names[0] ?? '';
  for (const name of names.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < name.length && prefix[i] === name[i]) i += 1;
    prefix = prefix.slice(0, i);
  }
  const boundary = Math.max(...['-', '_', ' ', '.', '/', ':'].map((sep) => prefix.lastIndexOf(sep)));
  const cut = boundary + 1;
  if (cut < 3) return null;
  const rests = names.map((name) => name.slice(cut).replace(/^[-_\s.,/:]+/, ''));
  return rests.every(Boolean) ? rests : null;
}

export function computeRunLabels(inputs: LabelInput[], now?: Date): Record<string, RunLabel> {
  const models = new Set(inputs.map((i) => i.model));
  let labels: string[] | null = null;
  if (models.size === 1) labels = stripSharedPrefix(inputs.map((i) => i.name));
  if (labels && new Set(labels).size !== labels.length) labels = null;
  if (!labels) {
    const byDate = inputs.map((i) =>
      [i.model || i.name, dateLabel(i.started, false, now)].filter(Boolean).join(' · '),
    );
    const withTime: string[] = inputs.map((entry, index) =>
      byDate.filter((other) => other === byDate[index]).length > 1
        ? [entry.model || entry.name, dateLabel(entry.started, true, now)].filter(Boolean).join(' · ')
        : (byDate[index] ?? ''),
    );
    const counts: Record<string, number> = {};
    labels = withTime.map((label) => {
      if (withTime.filter((other) => other === label).length < 2) return label;
      counts[label] = (counts[label] ?? 0) + 1;
      return `${label} #${counts[label]}`;
    });
  }
  const out: Record<string, RunLabel> = {};
  const finalLabels = labels;
  inputs.forEach((entry, index) => {
    out[entry.base] = {
      label: finalLabels[index] || entry.name,
      title: [entry.name, entry.model, entry.started].filter(Boolean).join(' · '),
    };
  });
  return out;
}

/**
 * The name a run goes by in the report (legacy run cards, legend and banner): the run's own `run_name` when it has one
 * that differs from the disambiguated label, else that label. A pass of a repeat run keeps its pass suffix.
 */
export function runShortName(run: {
  label: string;
  pass?: number | null;
  run?: { run_name?: string | null; pass_count?: number; pass_only?: boolean } | null;
}): string {
  if (run.pass && run.run?.pass_only) return `Pass ${run.pass}`;
  const own = (run.run?.run_name ?? '').trim().replace(/ · pass \d+$/, '');
  const label = run.label.replace(/ · pass \d+$/, '');
  const base = own && own !== label ? own : label;
  // C162: '· pass N' only on the columns of a run with more than one pass
  const multi = (run.run?.pass_count ?? 2) > 1;
  return run.pass && multi ? `${base} · pass ${run.pass}` : base;
}

/**
 * r7: every compared column is a pass of one repeat run (C215 `pass_only`), so the page's text says "pass", not "run".
 * A mixed comparison (runs and passes) keeps "run".
 */
export function comparesPasses(
  runs: ReadonlyArray<{ pass?: number | null; run?: { pass_only?: boolean } | null }>,
): boolean {
  return runs.length > 1 && runs.every((r) => !!r.pass && !!r.run?.pass_only);
}

/** The Errors row of the averages (r7): only the kinds that occurred, '2 task errors · 1 scorer error', else 'none'. */
export function errorsLabel(task: number, scorer: number): string {
  const part = (n: number, kind: string) => `${n} ${kind} error${n === 1 ? '' : 's'}`;
  const parts = [task ? part(task, 'task') : null, scorer ? part(scorer, 'scorer') : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'none';
}

/**
 * The order of the Step latency rows (r7): the task phase first, then the other phases in their first-seen order; in a
 * phase the slowest step of the baseline column first, steps the baseline did not record last.
 */
export function sortSteps<T extends { phase: string }>(
  rows: T[],
  baselineMs: (row: T) => number | null,
): T[] {
  const phases = Array.from(new Set(rows.map((r) => r.phase)));
  const rank = (phase: string) => (phase === 'task' ? -1 : phases.indexOf(phase));
  return rows
    .map((row, i) => ({ row, i, ms: baselineMs(row) }))
    .sort((a, b) => {
      const byPhase = rank(a.row.phase) - rank(b.row.phase);
      if (byPhase) return byPhase;
      if (a.ms === null || b.ms === null) return a.ms === b.ms ? a.i - b.i : a.ms === null ? 1 : -1;
      return b.ms - a.ms || a.i - b.i;
    })
    .map((e) => e.row);
}

/**
 * Round 25: the run page of a compared column (the run name links there): the run, or `?pass=N` for one pass of a
 * repeat run (the run page's By pass link). Null when the run has no project to route under.
 */
export function columnRunHref(
  base: string,
  slug: string | null | undefined,
  pass?: number | null,
): string | null {
  if (!slug) return null;
  const path = runPath(slug, base);
  return pass ? `${path}?pass=${pass}` : path;
}

/** The noun for a compared column: 'run' / 'runs', or 'pass' / 'passes' when the columns are passes of one run. */
export function columnNoun(passes: boolean, plural = false): string {
  if (passes) return plural ? 'passes' : 'pass';
  return plural ? 'runs' : 'run';
}

/**
 * Round 8 (D2): the name a run goes by is its run name; two different runs that share a name get their start time
 * appended in every place the name is shown (`name · Oct 1 3:00 PM`), so a swatch + name never reads the same twice.
 * `bases` identifies the run (passes of one repeat run share it and share the name on purpose).
 */
export function disambiguateRunNames(
  entries: Array<{ base: string; name: string; started: string }>,
  now?: Date,
): string[] {
  const basesByName = new Map<string, Set<string>>();
  for (const e of entries) basesByName.set(e.name, (basesByName.get(e.name) ?? new Set()).add(e.base));
  const named = entries.map((e) => {
    if ((basesByName.get(e.name)?.size ?? 0) < 2) return e.name;
    const when = dateLabel(e.started, true, now);
    return when ? `${e.name} · ${when}` : e.name;
  });
  // Runs that started at the same minute still read the same: number them in selection order.
  const basesByLabel = new Map<string, string[]>();
  named.forEach((label, i) => {
    const list = basesByLabel.get(label) ?? [];
    if (!list.includes(entries[i]!.base)) list.push(entries[i]!.base);
    basesByLabel.set(label, list);
  });
  return named.map((label, i) => {
    const list = basesByLabel.get(label)!;
    return list.length < 2 ? label : `${label} #${list.indexOf(entries[i]!.base) + 1}`;
  });
}

/** The compare page title (K1, C245; K2, C215): it names what is compared, in the page and the browser tab. */
import { isBareRunId } from '@/ui/EntityTag/EntityTag';
import type { MetricColumn } from './baseline';
import type { CompareModel } from './model';

/** One piece of the title; `id` marks a run name that is a bare run id (drawn in mono, as the run page title). */
export interface TitlePart {
  text: string;
  id?: boolean;
}

function runName(model: CompareModel, base: string): TitlePart {
  const run = model.runs.find((r) => r.base === base)?.run;
  const text = String(run?.base_run_name || run?.run_name || base).replace(/ · pass \d+$/, '');
  return isBareRunId(text, base) ? { text, id: true } : { text };
}

/**
 * The title in pieces, so a run id in it takes the run page's id style (r24 QA: "2 passes of <id>" showed the id in
 * sans). The passes of one repeat run: "12 passes of <run>". Two runs: "<run> vs <baseline>". More runs: "<N> runs on
 * <dataset>", or "<N> runs" when they evaluated different datasets.
 */
export function compareTitleParts(
  model: CompareModel,
  baseline: Pick<MetricColumn, 'base'> | null,
): TitlePart[] {
  const bases = model.bases;
  if (bases.length === 1 && bases[0])
    return [{ text: `${model.runs.length} passes of ` }, runName(model, bases[0])];
  if (bases.length === 2) {
    const base = baseline?.base && bases.includes(baseline.base) ? baseline.base : bases[0]!;
    const other = bases.find((b) => b !== base) ?? bases[1]!;
    return [runName(model, other), { text: ' vs ' }, runName(model, base)];
  }
  const datasets = new Set(
    bases.map((b) => String(model.runs.find((r) => r.base === b)?.run.dataset_name ?? '').trim()),
  );
  const [dataset] = Array.from(datasets);
  return [
    { text: datasets.size === 1 && dataset ? `${bases.length} runs on ${dataset}` : `${bases.length} runs` },
  ];
}

/** The title as one string (the browser tab, the stuck nav, the tooltip). */
export function compareTitle(model: CompareModel, baseline: Pick<MetricColumn, 'base'> | null): string {
  return compareTitleParts(model, baseline)
    .map((p) => p.text)
    .join('');
}

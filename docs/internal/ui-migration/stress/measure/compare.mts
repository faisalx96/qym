/**
 * Before / after report of two stress result files (stress.mts output), as Markdown:
 *
 *   node --experimental-strip-types compare.mts results/before.json results/after.json > results/REPORT.md
 *
 * Every metric is "lower is better" except fps. The factor column is before / after (fps: after / before), so 10x
 * means ten times better; a factor under 1 is a regression and is flagged.
 */
import { readFileSync } from 'node:fs';

type Doc = { base: string; cpu: number; reps: number; at: string; results: Record<string, Record<string, unknown>> };
const [bPath, aPath] = process.argv.slice(2);
if (!bPath || !aPath) throw new Error('usage: compare.mts before.json after.json');
const B = JSON.parse(readFileSync(bPath, 'utf8')) as Doc;
const A = JSON.parse(readFileSync(aPath, 'utf8')) as Doc;

/** [field, label, unit]; `marks.x` reads a milestone. */
const METRICS: Array<[string, string, string]> = [
  ['marks.skeleton', 'skeleton shown', 'ms'],
  ['marks.hero', 'header painted', 'ms'],
  ['marks.overview', 'overview cards', 'ms'],
  ['marks.rows', 'first rows', 'ms'],
  ['marks.backToList', 'back to the list', 'ms'],
  ['blankMs', 'blank screen', 'ms'],
  ['settledMs', 'settled after the storm', 'ms'],
  ['hopMsMedian', 'tab hop (median)', 'ms'],
  ['hopMsWorst', 'tab hop (worst)', 'ms'],
  ['tbtMs', 'total blocking time', 'ms'],
  ['backTbtMs', 'blocking time on back', 'ms'],
  ['longTasks', 'long tasks', ''],
  ['worstTaskMs', 'worst task', 'ms'],
  ['worstLoafMs', 'worst frame (LoAF)', 'ms'],
  ['inpMs', 'worst interaction (INP)', 'ms'],
  ['inpP75', 'interaction p75', 'ms'],
  ['frameP95', 'frame time p95', 'ms'],
  ['frameP99', 'frame time p99', 'ms'],
  ['jankPct', 'janky frames (>33 ms)', '%'],
  ['fps', 'average fps', ''],
  ['cls', 'layout shift (CLS)', ''],
  ['commits', 'React commits', ''],
  ['domNodes', 'DOM nodes at the end', ''],
  ['heapMB', 'JS heap at the end', 'MB'],
];
const HIGHER_BETTER = new Set(['fps']);
const NOISE = new Set(['commits', 'domNodes', 'heapMB', 'longTasks']);

const read = (m: Record<string, unknown> | undefined, k: string): number | null => {
  if (!m) return null;
  const v = k.startsWith('marks.') ? (m.marks as Record<string, unknown> | undefined)?.[k.slice(6)] : m[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const fmt = (v: number | null, unit: string) =>
  v == null ? '—' : `${v >= 100 ? Math.round(v).toLocaleString('en-US') : Number(v.toFixed(v < 1 && v > 0 ? 3 : 1))}${unit ? ` ${unit}` : ''}`;
/** before / after, with a floor so a metric that reaches 0 reads as a large but finite factor. */
function factor(k: string, b: number, a: number): number | null {
  if (HIGHER_BETTER.has(k)) return b > 0 ? a / b : null;
  const floor = k === 'cls' ? 0.001 : k === 'jankPct' ? 0.1 : 1;
  if (b <= floor && a <= floor) return 1;
  return Math.max(b, floor) / Math.max(a, floor);
}
const fx = (f: number | null) => (f == null ? '' : f >= 1 ? `**${f >= 10 ? Math.round(f) : f.toFixed(1)}×**` : `⚠ ${f.toFixed(2)}×`);

const out: string[] = [];
out.push('# Stress eval: before / after', '');
out.push(`CPU throttled ${B.cpu}× (before) / ${A.cpu}× (after); median of ${B.reps} / ${A.reps} reps.`);
out.push(`Before: ${B.at}. After: ${A.at}.`, '');

// headline: geometric mean of the before/after factors per key metric across scenarios
const headline: Array<[string, string]> = [
  ['tbtMs', 'total blocking time'],
  ['worstLoafMs', 'worst frame'],
  ['inpMs', 'worst interaction'],
  ['jankPct', 'janky frames'],
  ['frameP95', 'frame time p95'],
];
out.push('## Headline (geometric mean across scenarios)', '', '| metric | factor | scenarios |', '|---|---:|---:|');
for (const [k, label] of headline) {
  const fs: number[] = [];
  for (const name of Object.keys(B.results)) {
    const b = read(B.results[name], k);
    const a = read(A.results[name], k);
    if (b == null || a == null) continue;
    const f = factor(k, b, a);
    if (f != null && f > 0) fs.push(f);
  }
  const g = fs.length ? Math.exp(fs.reduce((n, f) => n + Math.log(f), 0) / fs.length) : null;
  out.push(`| ${label} | ${fx(g)} | ${fs.length} |`);
}
out.push('');

for (const name of Object.keys(B.results)) {
  const b = B.results[name];
  const a = A.results[name];
  out.push(`## ${name}`, '', '| metric | before | after | factor |', '|---|---:|---:|---:|');
  for (const [k, label, unit] of METRICS) {
    const vb = read(b, k);
    const va = read(a, k);
    if (vb == null && va == null) continue;
    const f = vb != null && va != null ? factor(k, vb, va) : null;
    out.push(`| ${label} | ${fmt(vb, unit)} | ${fmt(va, unit)} | ${NOISE.has(k) && f != null && f >= 1 ? (f >= 10 ? Math.round(f) : f.toFixed(1)) + '×' : fx(f)} |`);
  }
  const sb = (b?.worstLoafScripts as Array<{ d: number; i: string; u: string; f: string }> | undefined)?.[0];
  const sa = (a?.worstLoafScripts as Array<{ d: number; i: string; u: string; f: string }> | undefined)?.[0];
  if (sb || sa)
    out.push(
      '',
      `Worst frame's top script: before \`${sb ? `${sb.i} ${sb.u} ${sb.d} ms` : '—'}\`, after \`${sa ? `${sa.i} ${sa.u} ${sa.d} ms` : '—'}\`.`,
    );
  out.push('');
}
process.stdout.write(out.join('\n'));

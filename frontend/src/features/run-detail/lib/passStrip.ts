/**
 * The Status of an item with many passes (r27, owner decision D7b "C without the word"): one segment per pass, in pass
 * order, coloured by that pass's own status. No word: the words and the counts are the strip's accessible name and its
 * tooltip. With no word the colour is the visible cue, so an error must not look like a fail (`stripTone`):
 * pass `--success-fill`, fail `--error-fill` (the status colours as marks); error (task or scorer)
 * `--metric-error-fill`, the hue of the score's ⚠ error marker; not received a hollow `--warning` segment, so it is not the error's filled amber;
 * running `--info`; pending and no verdict `--text-muted`.
 *
 * The many-passes rule (`stripLayout`), for a strip that stays inside the 110px Status column (94px of content):
 * - up to 12 passes: one row, one 6px segment per pass, 2px apart (the strip the owner chose; 12 passes fill 94px);
 * - 13 to 100 passes: one segment per pass on at most 4 lines of at most 25 segments, 1px apart, sharing the 94px
 *   (a segment is at least 2.8px wide and 4px high); the passes split evenly over the lines, in reading order;
 * - more than 100 passes: consecutive passes group into marks of `group` passes (at most 100 marks); a mark takes the
 *   worst outcome in its group (error, fail, not received, running, pending, no verdict, pass), and the tooltip says
 *   how many passes one mark is.
 */
import type { FilterContext } from './filterRules';
import { scopeRowToPass } from './passScope';
import { rowStatus, type StatusKind } from './rowDisplay';
import type { Row } from '../types';

/** Up to this many passes the strip is one row of fixed 6px segments. */
export const STRIP_FIXED_MAX = 12;
/** Segments on one line of the strip, at most. */
export const STRIP_MAX_COLS = 25;
/** Lines of the strip, at most. */
export const STRIP_MAX_ROWS = 4;
/** Marks in one strip, at most; beyond it consecutive passes group. */
export const STRIP_MAX_MARKS = STRIP_MAX_COLS * STRIP_MAX_ROWS;

/** A repeat run's aggregate view: an item's Status is the strip of its passes. */
export function showsPassStrip(ctx: FilterContext): boolean {
  const { model } = ctx;
  return model.isRepeat && !model.viewPass && model.samples > 1;
}

/** The status of each pass of a repeat item, in pass order (the item pane judges a pass the same way). */
export function passKinds(ctx: FilterContext, row: Row, metric: string | null): StatusKind[] {
  const { model } = ctx;
  const notReceived = rowStatus(ctx, row, metric).kind === 'not_received';
  return Array.from({ length: model.samples }, (_, i) => {
    const kind = rowStatus(ctx, scopeRowToPass(row, model.metricNames, i + 1), metric).kind;
    // an item whose outcome never arrived has no pass data: its passes did not arrive either
    return notReceived && kind === 'pending' ? 'not_received' : kind;
  });
}

export interface StripLayout {
  /** Passes in one mark (1 = one segment per pass). */
  group: number;
  marks: number;
  cols: number;
  rows: number;
  /** Fixed 6px segments (12 passes or fewer), else the segments share the strip's width. */
  fixed: boolean;
}

export function stripLayout(passes: number): StripLayout {
  const n = Math.max(0, Math.floor(passes));
  const group = n > STRIP_MAX_MARKS ? Math.ceil(n / STRIP_MAX_MARKS) : 1;
  const marks = Math.ceil(n / group);
  if (marks <= STRIP_FIXED_MAX) return { group, marks, cols: Math.max(1, marks), rows: 1, fixed: true };
  const rows = Math.min(STRIP_MAX_ROWS, Math.ceil(marks / STRIP_MAX_COLS));
  return { group, marks, cols: Math.ceil(marks / rows), rows, fixed: false };
}

/** Worst first: the outcome a grouped mark shows. */
const SEVERITY: StatusKind[] = ['error', 'fail', 'not_received', 'running', 'pending', 'done', 'pass'];

/** A segment's look (PassStrip.module.css): one per outcome, so a fail, an error and a lost pass never look alike. */
export type StripTone = 'pass' | 'fail' | 'error' | 'not-received' | 'running' | 'neutral';

export function stripTone(kind: StatusKind): StripTone {
  switch (kind) {
    case 'pass':
    case 'fail':
    case 'error':
    case 'running':
      return kind;
    case 'not_received':
      return 'not-received';
    default:
      return 'neutral';
  }
}

export interface StripMark {
  kind: StatusKind;
  tone: StripTone;
  /** First and last pass of the mark, 1-based. */
  from: number;
  to: number;
}

export function stripMarks(kinds: StatusKind[]): StripMark[] {
  const { group } = stripLayout(kinds.length);
  const out: StripMark[] = [];
  for (let start = 0; start < kinds.length; start += group) {
    const slice = kinds.slice(start, start + group);
    const kind = SEVERITY.find((k) => slice.includes(k)) ?? 'done';
    out.push({ kind, tone: stripTone(kind), from: start + 1, to: start + slice.length });
  }
  return out;
}

const WORDS: [StatusKind, string][] = [
  ['fail', 'failed'],
  ['error', 'error'],
  ['not_received', 'not received'],
  ['running', 'running'],
  ['pending', 'pending'],
  ['done', 'no verdict'],
];

/** "9 of 12 passed, 2 failed, 1 error": the strip's accessible name, in words. */
export function stripSummary(kinds: StatusKind[]): string {
  const count = (k: StatusKind) => kinds.filter((x) => x === k).length;
  const parts = [`${count('pass')} of ${kinds.length} passed`];
  for (const [kind, word] of WORDS) {
    const k = count(kind);
    if (!k) continue;
    parts.push(`${k} ${kind === 'error' && k > 1 ? 'errors' : word}`);
  }
  return parts.join(', ');
}

/** Pass numbers named in the tooltip for one outcome, at most this many. */
const LIST_MAX = 8;

/** The tooltip: the summary, then which passes did not pass (pass numbers), and the group size when passes group. */
export function stripTitle(kinds: StatusKind[]): string {
  const lines = [stripSummary(kinds)];
  for (const [kind, word] of WORDS) {
    const at = kinds.flatMap((k, i) => (k === kind ? [i + 1] : []));
    if (!at.length || at.length > LIST_MAX) continue;
    const label = word[0]!.toUpperCase() + word.slice(1);
    lines.push(`${label}: pass${at.length === 1 ? '' : 'es'} ${at.join(', ')}`);
  }
  const { group } = stripLayout(kinds.length);
  if (group > 1) lines.push(`Each mark is ${group} passes and shows the worst of them.`);
  return lines.join('\n');
}

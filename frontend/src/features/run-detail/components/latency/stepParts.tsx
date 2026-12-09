/**
 * The pieces of Step timings that compare reuses: the search highlight, the interval track with its tooltip, the
 * legend keys and the file download helpers. The run page and the compare page draw a step the same way.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { toneFill } from '@/lib/toneFill';
import { useMarkTip } from '@/ui';
import {
  durText,
  fitTicks,
  fmtK,
  fmtMs,
  pct,
  stepTone,
  tickLabel,
  type StepNode,
  type StepsAxis,
} from '../../lib/latencyModel';
import { TipBody, cssVars } from './Tip';
import styles from './Steps.module.css';

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

/** The tooltip of a step's plot. `who` names the run or pass of a compare line (its first row). */
function trackTip(
  node: StepNode,
  traces: number,
  perTrace: boolean,
  byKind: boolean,
  who?: [string, string],
) {
  const st = node.stats;
  const title = node.name + (node.models.length ? ` · ${node.models.join(' · ')}` : '');
  const rows: Array<[string, string]> = who ? [who] : [];
  rows.push(
    ['p5 · p25', `${fmtMs(st.p5)} · ${fmtMs(st.p25)}`],
    ['Median', fmtMs(st.med)],
    ['Mean', fmtMs(st.mean)],
    ['p75 · p95', `${fmtMs(st.p75)} · ${fmtMs(st.p95)}`],
  );
  if (node.inTraces != null) rows.push(['Runs in', `${fmtInt(node.inTraces)} of ${fmtInt(traces)} traces`]);
  rows.push(['Calls / trace', (traces ? node.calls / traces : 0).toFixed(1)]);
  if (byKind && node.children) rows.push(['Steps', fmtInt(node.children.length)]);
  rows.push(['Errors', st.err ? `${fmtInt(st.err)} (${pct(st.err, st.n + st.err).toFixed(1)}%)` : '—']);
  if (st.tok && traces) rows.push(['Tokens / trace', fmtK(st.tok / traces)]);
  const hint =
    perTrace && node.inTraces != null
      ? byKind && node.children
        ? 'The kind’s time in one trace (all its calls).'
        : 'The time in one trace, over the traces it runs in.'
      : 'One call.';
  return <TipBody title={title} rows={rows} hint={hint} />;
}

/** A step's plot on the shared axis: p5–p95 whisker, middle 50% box, mean diamond and median tick. */
export function StepTrack({
  node,
  axis,
  traces,
  perTrace,
  byKind,
  who,
  className,
}: {
  node: StepNode;
  axis: StepsAxis;
  traces: number;
  perTrace: boolean;
  byKind: boolean;
  who?: [string, string];
  className?: string;
}) {
  const st = node.stats;
  const { handlers, describedBy } = useMarkTip(trackTip(node, traces, perTrace, byKind, who));
  const timed = Number.isFinite(st.med);
  const unit = perTrace && node.inTraces != null ? 'time in one trace' : 'one call';
  return (
    <div
      className={className ? `${styles.track} ${className}` : styles.track}
      role="img"
      aria-label={
        (who ? `${who[1]}: ` : '') +
        (timed
          ? `p5 ${durText(st.p5)}, median ${durText(st.med)}, p95 ${durText(st.p95)} (${unit})`
          : 'no timing')
      }
      aria-describedby={describedBy}
      onPointerEnter={handlers.onPointerEnter}
      onPointerLeave={handlers.onPointerLeave}
    >
      <TrackGrid axis={axis} />
      {timed ? (
        <div
          className={styles.iv}
          style={cssVars({ '--tone': stepTone(node), '--tone-fill': toneFill(stepTone(node)) })}
          aria-hidden="true"
        >
          <span className={styles.whisker} style={cssVars({ '--a': axis.x(st.p5), '--b': axis.x(st.p95) })} />
          <span className={styles.ivBox} style={cssVars({ '--a': axis.x(st.p25), '--b': axis.x(st.p75) })} />
          {Number.isFinite(st.mean) ? (
            <span className={styles.ivMean} style={cssVars({ '--a': axis.x(st.mean) })} />
          ) : null}
          <span className={styles.ivMed} style={cssVars({ '--a': axis.x(st.med) })} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The axis labels over the plot column (run page and compare page): only the ticks whose labels fit in the column's
 * measured width (r24 QA: a narrow log axis printed its labels over one another).
 */
export function AxisTicks({ axis }: { axis: StepsAxis }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={styles.ticks}>
      {fitTicks(axis, width).map((t) => (
        <span key={t} style={cssVars({ '--x': axis.x(t) })}>
          {tickLabel(t)}
        </span>
      ))}
    </div>
  );
}

/** The axis's grid lines behind a plot. */
export function TrackGrid({ axis }: { axis: StepsAxis }) {
  return (
    <div className={styles.gridLines} aria-hidden="true">
      {axis.ticks.map((t) => (
        <i key={t} style={cssVars({ '--x': axis.x(t) })} />
      ))}
    </div>
  );
}

/** The legend keys under the table: p5–p95, middle 50%, median, mean. */
export function StepsLegendKeys() {
  return (
    <>
      <span className={styles.legendKey}>
        <i className={styles.kWhisker} aria-hidden="true" />
        p5–p95
      </span>
      <span className={styles.legendKey}>
        <i className={styles.kBox} aria-hidden="true" />
        middle 50%
      </span>
      <span className={styles.legendKey}>
        <i className={styles.kMed} aria-hidden="true" />
        median
      </span>
      <span className={styles.legendKey}>
        <i className={styles.kMean} aria-hidden="true" />
        mean
      </span>
    </>
  );
}

export function download(href: string, name: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function downloadText(text: string, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  download(url, name);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A colour resolver for the SVG export: `var(--token)` read from an element's computed style. */
export function tokenColor(host: Element): (token: string) => string {
  const cs = getComputedStyle(host);
  return (token: string) => {
    const m = /^var\((--[\w-]+)\)$/.exec(token.trim());
    return (m ? cs.getPropertyValue(m[1]!).trim() : token) || 'gray';
  };
}

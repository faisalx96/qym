/**
 * The item pane of the run page on the compare page. The same frame and blocks: Input, then
 * Expected beside one Output per run, then the run page's metrics table (a column per run where the run page has a column
 * per pass: value pills with the change against the baseline, the mean, Pass if; a row opens to the reasons), then the
 * run page's execution tiles (a strip per run, the change against the baseline under each value), metadata and root
 * causes.
 */
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { runPath } from '@/app/routes';
import { formatLatency, getRowScore } from '@/lib/metrics';
import { useDelayedPending } from '@/lib/pending';
import {
  Button,
  ErrorState,
  Flag,
  Icon,
  SegmentedControl,
  StateTag,
  Tag,
  TextBlock,
  ToggleChips,
} from '@/ui';
import { Act, CopyAct } from '@/features/run-detail/components/items/pane/actions';
import {
  Block,
  FactStrip,
  MetadataSection,
  OutputRow,
  PaneSection,
  type CapKind,
} from '@/features/run-detail/components/items/pane/blocks';
import { useTextsLayout } from '@/features/run-detail/components/items/pane/prefs';
import {
  LinkAct,
  PaneShell,
  PaneSkeleton,
  type PanePeek,
} from '@/features/run-detail/components/items/pane/Frame';
import {
  MetricGrid,
  Score,
  ScoreHint,
  detailsOf,
  type MetricGridRow,
} from '@/features/run-detail/components/items/pane/metrics';
import {
  editTooltip,
  passIfText,
  promptLine,
  reasonOf,
  rowFacts,
  type Fact,
} from '@/features/run-detail/components/items/pane/model';
import {
  FoldActs,
  JsonToggle,
  Value,
  isStructuredValue,
  useDiffMarks,
  useValueFold,
} from '@/features/run-detail/components/items/pane/values';
import p from '@/features/run-detail/components/items/pane/pane.module.css';
import { bodyText, formatCompact, itemLink } from '@/features/run-detail/lib/itemText';
import {
  HIDDEN_METADATA_KEYS,
  getRowRootCauseAnalyses,
  rootCauseIssues,
} from '@/features/run-detail/lib/rowMeta';
import type { Row } from '@/features/run-detail/types';
import { useCompare } from '../../../CompareContext';
import { useDetailsStore, useEnsureBodies, useResolvedRows } from '../../../hooks/useDetails';
import { useRowPatch } from '../../../hooks/useRowPatch';
import { chipDelta, deltaKind } from '../../../lib/baseline';
import { visibleWhenOnlyDiffering, type FilteredItem } from '../../../lib/filters';
import { runShortName } from '../../../lib/labels';
import type { CompareRun } from '../../../lib/model';
import { inDisplayOrder } from '../../../lib/order';
import {
  cellVerdict,
  columnCellFor,
  metricCellFor,
  pillState,
  runReadOnly,
  runScoresLocked,
  type MetricCellView,
  type PillState,
} from '../../../lib/rowCells';
import { metricCtx, verdictOf } from '../../../lib/scoring';
import { CompareScoreEditor } from '../../rd/CompareScoreEditor';
import { RunTag } from '../../RunTag';
import { useItemsUi } from '../ItemsUi';
import { GroupChip } from './GroupChip';
import { Issues } from './Issues';
import { bandLabel, outputBands, type Band } from './outputBands';
import s from './comparePane.module.css';

/** Up to this many runs stand side by side as columns; more runs are rows. */
const MAX_COLUMNS = 4;

interface Col {
  i: number;
  run: CompareRun;
  row: Row;
  state: PillState;
}

const STATE_LABEL: Record<PillState, string> = {
  pass: 'Pass',
  fail: 'Fail',
  error: 'Task error',
  none: 'No score',
};

function outputOf(row: Row): unknown {
  if (String(row.status) === 'error' || row.error || row.output_received === false) return undefined;
  return row.output_full ?? row.output ?? undefined;
}

/** The run a column stands for: its colour and letter, its name as a link to the item in that run. */
function RunName({ col }: { col: Col }) {
  const slug = col.run.run.project?.slug;
  const name = runShortName(col.run);
  return (
    <span className={s.runName}>
      <RunTag index={col.i} showName={false} bare />
      {slug ? (
        <Link
          className={s.runLink}
          data-link="name"
          to={`${runPath(slug, col.run.base)}?item=${encodeURIComponent(col.row.item_id)}${col.run.pass ? `&pass=${col.run.pass}` : ''}`}
          title={`${col.run.title}. Open this item in the run`}
        >
          {name}
        </Link>
      ) : (
        <span className={s.runLink} title={col.run.title}>
          {name}
        </span>
      )}
    </span>
  );
}

/** The platform's baseline mark (the blue star Flag of `RunTag`): the run the others are read against. */
const BaselineTag = () => (
  <Flag tone="info" icon="star" data-part="baseline-tag" title="The run the others are read against">
    Baseline
  </Flag>
);

/* ---------- the output of one run ---------- */

/** The tone of the output of one run: its result (no result: neutral). */
function colTone(col: Col): 'success' | 'neutral' | 'danger' {
  return col.state === 'pass' ? 'success' : col.state === 'none' ? 'neutral' : 'danger';
}

function RunOutput({ col, against, isBase }: { col: Col; against: unknown; isBase: boolean }) {
  const ui = useItemsUi();
  const [raw, setRaw] = useState(false);
  const { row, run } = col;
  const failed = col.state === 'error' || String(row.status) === 'error' || !!row.error;
  const value = outputOf(row);
  const fold = useValueFold(value);
  const errorText = String(row.error || row.__execution_error || 'The task failed');
  const retries = Number(row.retry_count ?? 0);
  return (
    <Block
      title={<RunName col={col} />}
      tone={colTone(col)}
      part="output"
      fill
      cap="output"
      label={`Output of ${run.label}`}
      after={
        <>
          {col.state === 'none' ? null : (
            <StateTag tone={col.state === 'pass' ? 'success' : 'danger'}>{STATE_LABEL[col.state]}</StateTag>
          )}
          {row.latency_ms != null ? (
            <span className={p.metaNum}>{row.latency_ms === 0 ? '0ms' : formatLatency(row.latency_ms)}</span>
          ) : null}
          {isBase ? <BaselineTag /> : null}
        </>
      }
      actions={
        <>
          <Act
            label={`Open the trace of ${run.label}`}
            icon="trace"
            isDisabled={!row.trace_id}
            disabledReason="No trace was recorded for this item"
            onPress={() => ui.openTrace({ runId: run.base, itemId: row.item_id, pass: run.pass })}
          />
          {failed ? null : <FoldActs fold={fold} raw={raw} />}
          {value !== undefined && isStructuredValue(value) ? (
            <JsonToggle raw={raw} onChange={setRaw} />
          ) : null}
          <CopyAct text={failed ? errorText : bodyText(value)} label={`Copy the output of ${run.label}`} />
        </>
      }
    >
      {row.output_received === false ? (
        <p className={p.note}>Output not received: the outcome of this item never reached the platform</p>
      ) : run.run.items_restricted ? (
        <p className={p.note}>The item texts of this run are hidden</p>
      ) : failed ? (
        <div className={p.taskError} role="note">
          <p className={p.taskErrorLead}>
            <Icon name="warning" size={12} />
            The task failed before it gave an output
            {retries > 0 ? ` (${retries} ${retries === 1 ? 'retry' : 'retries'})` : ''}
          </p>
          <TextBlock text={errorText} code dir="ltr" className={p.errorText} />
        </div>
      ) : (
        <Value
          value={value}
          label={`Output of ${run.label}`}
          other={against}
          side="after"
          raw={raw}
          fold={fold}
        />
      )}
    </Block>
  );
}

/* ---------- metrics: the run page's table (MetricGrid), a column per run, the baseline first ---------- */

interface Cell {
  col: Col;
  /** Null when the run did not score the metric. */
  cell: MetricCellView | null;
  verdict: boolean | null;
  meta: Record<string, unknown>;
  reason: string;
  details: Record<string, unknown>;
  delta: number | null;
  taskError: boolean;
  canEdit: boolean;
}

interface MetricLine {
  metric: string;
  cells: Cell[];
  passIf: string;
  /** The value over the runs in view (`columnCellFor`, the formatter of the compare items table). */
  mean: MetricCellView | null;
  meanVerdict: boolean | null;
}

/** Every metric of the item with one cell per run: score, verdict, change against the baseline, reason and details. */
function useMetricLines(cols: Col[], baseIdx: number): MetricLine[] {
  const { model, c, metric: pageMetric } = useCompare();
  const ui = useItemsUi();
  const base = cols.find((x) => x.i === baseIdx) ?? null;
  const names = [...model.metrics].sort((a, b) => Number(b === pageMetric) - Number(a === pageMetric));
  // the rows of the runs in view by model index (the shape `columnCellFor` reads)
  const byIdx = model.runs.map((_, i) => cols.find((x) => x.i === i)?.row ?? null);
  return names.map((metric) => {
    const ctx = metricCtx(model, metric, c.thresholds);
    const spec = model.specs[metric];
    const type = model.types[metric] ?? 'score';
    const hasThreshold = spec ? spec.pass_threshold != null : type === 'score';
    const judged = hasThreshold || (ctx.isBoolean && !!ctx.direction);
    const baseCell =
      base && base.run.metricIndex[metric] !== undefined
        ? metricCellFor(model, base.run, base.row, metric)
        : null;
    const mean = columnCellFor(
      model,
      cols.map((x) => x.i),
      byIdx,
      metric,
    );
    const meanJudged = mean ? cellVerdict(model, ctx, mean) : null;
    const meanVerdict = meanJudged === null ? null : meanJudged === 'pass';
    const cells = cols.map((col): Cell => {
      const idx = col.run.metricIndex[metric];
      const cell = idx === undefined ? null : metricCellFor(model, col.run, col.row, metric);
      const scored = !!cell && (cell.value !== null || !!cell.error);
      const verdict =
        scored && judged && cell.value !== null && !cell.error
          ? (verdictOf(getRowScore(col.row, idx!, metric, ctx.direction), ctx) ?? null)
          : null;
      const meta = (col.row.metric_meta?.[metric] ?? {}) as Record<string, unknown>;
      const taskError = col.state === 'error';
      const reason = taskError || !scored ? '' : reasonOf(meta);
      const details = taskError || !scored ? {} : detailsOf(meta, ui.hiddenFields);
      const delta =
        col.i !== baseIdx &&
        baseCell &&
        baseCell.value !== null &&
        !baseCell.error &&
        cell &&
        cell.value !== null &&
        !cell.error
          ? cell.value - baseCell.value
          : null;
      return {
        col,
        cell: scored ? cell : null,
        verdict,
        meta,
        reason,
        details,
        delta,
        taskError,
        canEdit:
          !runReadOnly(col.run) &&
          !runScoresLocked(col.run) &&
          !col.run.run.items_restricted &&
          String(col.row.status) !== 'not_received',
      };
    });
    return {
      metric,
      cells,
      passIf: hasThreshold ? passIfText(type, ctx.threshold, ctx.direction) : '',
      mean,
      meanVerdict,
    };
  });
}

/** The score of one run on one metric: the run page's value pill, its change against the baseline beside it. */
function RunScore({ metric, x }: { metric: string; x: Cell }) {
  const { cell, verdict, delta } = x;
  if (!cell) {
    return (
      <span className={s.notScored} title={x.taskError ? 'The task failed: no score' : 'Not scored'}>
        —
      </span>
    );
  }
  const change = delta === null ? '' : chipDelta(delta, cell.type);
  return (
    <>
      <Score cell={cell} verdict={verdict} />
      {/* r7: no change against the baseline has no mark (chipDelta gives '') */}
      {change ? (
        <span
          className={s.delta}
          data-move={deltaKind(delta!, cell.direction)}
          title={`Change against the baseline on ${metric}`}
        >
          {change}
        </span>
      ) : null}
    </>
  );
}

/** The score editor of one metric on the compare page: the run it writes to (when several can take an edit), then the field. */
function RunScoreEdit({ metric, cells, done }: { metric: string; cells: Cell[]; done: () => void }) {
  const { model } = useCompare();
  const patch = useRowPatch();
  const editable = cells.filter((x) => x.cell && x.canEdit);
  // the first run below its threshold, else the first that can take an edit (the baseline first)
  const [ref, setRef] = useState(
    () => (editable.find((x) => x.verdict === false) ?? editable[0])?.col.run.ref ?? '',
  );
  const x = editable.find((e) => e.col.run.ref === ref) ?? editable[0];
  if (!x?.cell) return null;
  return (
    <>
      {editable.length > 1 ? (
        <SegmentedControl
          label="Run to edit"
          value={x.col.run.ref}
          onChange={setRef}
          options={editable.map((e) => ({ value: e.col.run.ref, label: runShortName(e.col.run) }))}
        />
      ) : null}
      <div className={s.edit}>
        <CompareScoreEditor
          key={x.col.run.ref}
          runId={x.col.run.base}
          filePath={x.col.run.base}
          row={x.col.row}
          metric={metric}
          spec={model.specs[metric]}
          initial={
            x.cell.value === null
              ? ''
              : x.cell.type === 'score'
                ? `${Math.round(x.cell.value * 1000) / 10}%`
                : String(x.cell.value)
          }
          passNumber={x.col.run.pass}
          passVersion={Number(x.col.run.run.metadata?.pass_revision ?? 0)}
          edited={x.cell.edited}
          onDone={(updated) => {
            done();
            patch(x.col.run.base, updated);
          }}
        />
        <ScoreHint spec={model.specs[metric]} />
      </div>
    </>
  );
}

/** The head of the column of one run: its tag and name, the baseline star after it. */
function RunHead({ col, isBase }: { col: Col; isBase: boolean }) {
  return (
    <span className={s.headRun}>
      <RunName col={col} />
      {isBase ? (
        <span className={s.baseStar} title="The baseline: the run the others are read against">
          <Icon name="star" size={12} aria-label="Baseline" />
        </span>
      ) : null}
    </span>
  );
}

/**
 * The smallest score column when a change against the baseline goes with the pill: wide enough for the pill and a short
 * change on one line; a longer change wraps under the pill, so five runs and the mean fit a 1440px page without a
 * sideways scroll.
 */
const SCORE_WITH_DELTA = 88;
/** The narrowest the metric name column gets before the run names in the heads are cut with an ellipsis. */
const NAME_FLOOR = 120;

/**
 * The metrics of each run: the run page's table (`MetricGrid`), a column per run in display order (the baseline first)
 * where the run page has a column per pass, then the mean over the runs and Pass if. A row opens to the reason and what
 * the scorer recorded, a column per run; one edit button per metric, the run it writes to picked above the field.
 */
function Metrics({ cols, baseIdx }: { cols: Col[]; baseIdx: number }) {
  const { metric: pageMetric } = useCompare();
  const lines = useMetricLines(cols, baseIdx);
  const failed = lines.filter((l) => l.cells.some((x) => x.verdict === false)).length;
  const multi = cols.length > 1;
  const heads = [
    ...cols.map((col) => ({ key: col.run.ref, node: <RunHead col={col} isBase={col.i === baseIdx} /> })),
    ...(multi ? [{ key: 'mean', node: 'Mean' }] : []),
  ];
  const anyDelta = lines.some((l) =>
    l.cells.some((x) => x.delta !== null && x.cell && chipDelta(x.delta, x.cell.type)),
  );
  const rows = lines.map(({ metric, cells, passIf, mean, meanVerdict }): MetricGridRow => {
    const edited = cells.find((x) => x.cell?.edited);
    const shown = cells.filter((x) => x.taskError || x.cell);
    return {
      metric,
      isPage: metric === pageMetric,
      edited: edited ? editTooltip(edited.meta) : null,
      failing: cells.some((x) => x.verdict === false),
      scores: [
        ...cells.map((x) => <RunScore key={x.col.run.ref} metric={metric} x={x} />),
        ...(multi
          ? [
              mean ? (
                <Score key="mean" cell={mean} verdict={meanVerdict} />
              ) : (
                <span key="mean" className={s.notScored}>
                  —
                </span>
              ),
            ]
          : []),
      ],
      passIf,
      reason: null,
      details: shown.map((x) => ({
        key: x.col.run.ref,
        head: <RunHead col={x.col} isBase={x.col.i === baseIdx} />,
        name: x.col.run.label,
        taskError: x.taskError,
        reason: x.reason,
        failing: x.verdict === false,
        error: !!x.cell?.error,
        details: x.details,
      })),
      expandable: shown.some(
        (x) => !x.taskError && (x.reason || x.cell?.error || Object.keys(x.details).length > 0),
      ),
      editLabel: cells.some((x) => x.cell && x.canEdit) ? `Edit the ${metric} score` : null,
      editor: (done) => <RunScoreEdit metric={metric} cells={cells} done={done} />,
    };
  });
  return (
    <MetricGrid
      label="Metrics of each run"
      multi={multi}
      single={false}
      heads={heads}
      reasonHead={null}
      rows={rows}
      none={lines.length ? null : 'No metrics were scored on this item'}
      scoreMin={anyDelta ? SCORE_WITH_DELTA : undefined}
      // the metric names give way before a run name in a head is cut
      nameFloor={multi ? NAME_FLOOR : undefined}
      // a problem count is a count tag in its tone (§3.3)
      description={
        failed ? (
          <Tag kind="count" tone="danger" data-count="failed">
            {failed} failed
          </Tag>
        ) : null
      }
    />
  );
}

/* ---------- execution facts: the run page's tile strip (FactStrip), one per run, the baseline first ---------- */

/** The order of the facts in a strip (`rowFacts` order), so every run lines its tiles up the same way. */
const FACT_ORDER = ['latency', 'tokens', 'cost', 'llm', 'tools', 'tool-errors', 'provider', 'retries'];

/** A change of a fact in its own unit, where a change in percent has no base (the baseline recorded 0). */
function factAmount(key: string, n: number): string {
  if (key === 'latency') return n === 0 ? '0ms' : formatLatency(n);
  if (key === 'cost') return '$' + n.toFixed(3);
  if (key === 'tokens') return formatCompact(n);
  return String(Math.round(n * 1000) / 1000);
}

/** The change of one fact against the baseline: the arrow and the sign say the direction, the colour says good or bad. */
function factChange(f: Fact, base: Fact): ReactNode {
  const diff = f.n - base.n;
  const rel = base.n !== 0 ? diff / base.n : null;
  const same = Math.abs(diff) < 1e-9 || (rel !== null && Math.abs(rel) < 0.005);
  const text = same
    ? '≈ same'
    : `${diff > 0 ? '▲ +' : '▼ −'}${rel !== null ? `${Math.round(Math.abs(rel) * 100)}%` : factAmount(f.key, Math.abs(diff))}`;
  const move =
    same || f.lowerBetter === null ? 'same' : diff < 0 === f.lowerBetter ? 'improved' : 'regressed';
  return (
    <span className={s.delta} data-move={move} title={`${f.label} against the baseline`}>
      {text}
    </span>
  );
}

/**
 * The execution facts of each run: the run page's tile strip, one strip per run in display order (the baseline first),
 * the change against the baseline under each value. A fact one run did not record shows a dash, so the tiles of every
 * run line up.
 */
function Execution({ cols, baseIdx }: { cols: Col[]; baseIdx: number }) {
  const perCol = cols.map((col) => ({ col, facts: rowFacts(col.row, true) }));
  const byKey = new Map<string, Fact>();
  for (const { facts } of perCol) for (const f of facts) if (!byKey.has(f.key)) byKey.set(f.key, f);
  const keys = FACT_ORDER.filter((k) => byKey.has(k));
  if (!keys.length) return null;
  const baseFacts = perCol.find((x) => x.col.i === baseIdx)?.facts ?? null;
  return (
    <PaneSection title="Execution" part="execution" collapsible>
      <div className={s.tileRuns} style={{ '--tiles': keys.length } as CSSProperties}>
        {perCol.map(({ col, facts }) => {
          const isBase = col.i === baseIdx;
          const shown = keys.map(
            (k): Fact =>
              facts.find((f) => f.key === k) ?? { ...byKey.get(k)!, value: '—', bad: false, n: NaN },
          );
          const subs: Record<string, ReactNode> = {};
          if (!isBase && baseFacts) {
            for (const f of shown) {
              const b = baseFacts.find((x) => x.key === f.key);
              if (b && Number.isFinite(f.n)) subs[f.key] = factChange(f, b);
            }
          }
          // a tile with no change (the baseline, a fact the baseline did not record) keeps the change line empty, so
          // every tile of the row is as tall as the others
          if (baseFacts && cols.length > 1)
            for (const f of shown)
              subs[f.key] ??= <span className={s.delta} aria-hidden="true" data-empty="" />;
          return (
            <div key={col.run.ref} className={s.tileRun} data-part="run-execution">
              <span className={s.tileHead}>
                <RunName col={col} />
                {isBase ? <BaselineTag /> : null}
                {col.state === 'error' ? <StateTag tone="danger">Task error</StateTag> : null}
              </span>
              <FactStrip facts={shown} label={`Execution of ${col.run.label}`} subs={subs} />
            </div>
          );
        })}
      </div>
    </PaneSection>
  );
}

/** The count of root-cause issues of the item over the runs, after the title of Root cause (the run page's words). */
function issueSummary(cols: Col[]): string {
  const n = cols.reduce(
    (sum, col) =>
      sum +
      getRowRootCauseAnalyses(col.row, 'all', false).reduce(
        (k, a) => k + rootCauseIssues(a, false).length,
        0,
      ),
    0,
  );
  const runs = `${cols.length} ${cols.length === 1 ? 'run' : 'runs'}`;
  return n === 0 ? `no issues yet, ${runs}` : `${n} ${n === 1 ? 'issue' : 'issues'} across ${runs}`;
}

/* ---------- the pane ---------- */

/** Input or Expected: one text of the item, shared by every run. */
function TextPart({
  title,
  tone,
  part,
  value,
  copyLabel,
  cap,
  stretch,
}: {
  title: string;
  tone: 'info' | 'gold';
  part: string;
  value: unknown;
  copyLabel: string;
  /** The body grows up to the cap of its part, then scrolls (as on the run page). */
  cap: CapKind;
  /** Beside the outputs: one column the full height of the output bands (no hole under it). */
  stretch?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const fold = useValueFold(value);
  return (
    <Block
      title={title}
      tone={tone}
      part={part}
      // r18: as on the run page, the title opens and closes the part
      collapsible
      cap={cap}
      stretch={stretch}
      actions={
        <>
          <FoldActs fold={fold} raw={raw} />
          {isStructuredValue(value) ? <JsonToggle raw={raw} onChange={setRaw} /> : null}
          <CopyAct text={bodyText(value)} label={copyLabel} />
        </>
      }
    >
      <Value value={value} label={title} raw={raw} fold={fold} />
    </Block>
  );
}

/** The side (its letter tile and name) or the run a band of outputs stands for. */
function BandName({ band }: { band: Band<Col> }) {
  return (
    <span className={s.bandName}>
      {/* r26 (D9): the side's colour is its first run's in display order (the cols come in display order) */}
      {band.letter ? (
        <RunTag index={band.cols[0]?.i ?? 0} letter={band.letter} showName={false} bare />
      ) : null}
      <span className={s.bandText}>{band.name}</span>
    </span>
  );
}

/**
 * The on/off chips of the outputs (the platform's chips, plain, as the passes of the run page): each chip shows the
 * run's colour and letter, and its name is the accessible name. `onChange` gets the columns now off.
 */
function RunChips({
  label,
  cols,
  hidden,
  min,
  onChange,
}: {
  label: string;
  cols: Col[];
  hidden: Set<number>;
  min: number;
  onChange: (off: number[]) => void;
}) {
  return (
    <ToggleChips
      aria-label={label}
      size="sm"
      variant="plain"
      min={min}
      options={cols.map((col) => ({
        value: String(col.i),
        label: (
          <span role="img" aria-label={col.run.label}>
            <RunTag index={col.i} showName={false} bare />
          </span>
        ),
        title: col.run.label,
      }))}
      value={cols.filter((col) => !hidden.has(col.i)).map((col) => String(col.i))}
      onChange={(on) => onChange(cols.filter((col) => !on.includes(String(col.i))).map((col) => col.i))}
    />
  );
}

type Against = 'expected' | 'baseline';

/**
 * `ident` stands after the item id in the header (the Sweep gives the passes of each cohort side). With `list` the
 * pane steps through that list (the Sweep table, as filtered and sorted) and its owner turns its own pages; without
 * it the pane steps through the compare page's item list and turns that list's page.
 */
export function ComparePane({
  item,
  at,
  pageSize,
  ident,
  list,
}: {
  item: FilteredItem;
  at: number;
  pageSize: number;
  ident?: ReactNode;
  list?: FilteredItem[];
}) {
  const { model, ctx, baseline, items: pageItems, c, cohorts, order } = useCompare();
  const items = list ?? pageItems;
  const ownList = list !== undefined;
  const [layout] = useTextsLayout();
  const ui = useItemsUi();
  const store = useDetailsStore();
  const location = useLocation();
  const itemId = item.itemId;
  const resolved = useResolvedRows(model.runs, itemId);
  const ensure = useEnsureBodies(model.runs);
  const prev = at > 0 ? items[at - 1] : undefined;
  const next = at < items.length - 1 ? items[at + 1] : undefined;
  const prevId = prev?.itemId;
  const nextId = next?.itemId;
  // the item's texts, and its neighbours' before they are asked for
  useEffect(() => {
    void ensure([itemId, prevId, nextId].filter((x): x is string => !!x));
  }, [ensure, itemId, prevId, nextId]);

  // ---- one item at a time: a new row replaces the open one
  const { expanded, toggleExpanded } = ui;
  useEffect(() => {
    for (const other of expanded) if (other !== itemId) toggleExpanded(other, false);
  }, [expanded, itemId, toggleExpanded]);

  const step = useCallback(
    (which: 'previous' | 'next') => {
      const target = which === 'next' ? next : prev;
      if (!target) return;
      toggleExpanded(target.itemId, true);
      if (!ownList) {
        const page = Math.floor(items.indexOf(target) / pageSize) + 1;
        // the view writes every param: name the new item too, or the old ?item= comes back and pulls the page back
        if (page !== c.view.page) c.setView({ page, item: target.itemId }, { keepPage: true });
      }
      requestAnimationFrame(() =>
        document.getElementById(`item-${target.itemId}`)?.scrollIntoView({ block: 'nearest' }),
      );
    },
    [next, prev, toggleExpanded, items, pageSize, c, ownList],
  );
  const close = useCallback(() => {
    toggleExpanded(itemId, false);
    // The items table row is the focus target (r18); the sweep list still has an inner head button.
    requestAnimationFrame(() => {
      const item = document.querySelector<HTMLElement>(`#${CSS.escape(`item-${itemId}`)}`);
      const target = item?.querySelector<HTMLElement>('[data-part="item-head"]') ?? item;
      // Scroll only as far as it takes to show the row (a plain focus() centres it and moves the page).
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
    });
  }, [itemId, toggleExpanded]);

  // the item's shared parts (input, expected, metadata) come from the first run in display order: the baseline's row
  const first = inDisplayOrder(resolved, order).find(({ item: r }) => r.row)?.item.row ?? null;
  const loaded = resolved.every((r) => !r.row || r.loaded);
  const failed = useMemo(
    () =>
      model.runs.filter((run) => {
        const row = run.byItem.get(itemId);
        return row && store.stateOf(run.base, row.item_id)?.status === 'error';
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model.runs, itemId, resolved],
  );
  const failedRow = failed[0]?.byItem.get(itemId);
  const failedState = failedRow ? store.stateOf(failed[0]!.base, failedRow.item_id) : undefined;
  const failedCause = failedState?.status === 'error' ? failedState.error : undefined;
  const pending = useDelayedPending(!loaded);
  // the runs in display order (lib/order: the baseline first); `i` stays the model index (letter, colour, identity)
  const cols: Col[] = inDisplayOrder(resolved, order).flatMap(({ item: r, index: i }) =>
    r.row ? [{ i, run: model.runs[i]!, row: r.row, state: pillState(model.runs[i]!, r.row, ctx).state }] : [],
  );
  const baseIdx = baseline.runIdxs[0] ?? 0;
  const baseCol = cols.find((x) => x.i === baseIdx) ?? null;

  const rawInput = first?.input_full ?? first?.input ?? first?.input_preview;
  const rawExpected = first?.expected_full ?? first?.expected;
  const hasExpected = !!bodyText(rawExpected);
  const md = (first?.item_metadata ?? {}) as Record<string, unknown>;
  const metadata = Object.fromEntries(
    Object.entries(md).filter(
      ([k, v]) => !HIDDEN_METADATA_KEYS.has(k) && !ui.hiddenFields.has(k) && v != null && v !== '',
    ),
  );

  // ---- the outputs in view (many runs), and which of them differ from the baseline's
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const inView = cols.filter((col) => !hidden.has(col.i));
  // the outputs in bands: one per side of a cohort compare, else one per run of several passes (none: one band)
  const bands = outputBands(cols, cohorts, (col) => runShortName(col.run));
  const showBand = (band: Band<Col>, on: boolean) =>
    setHidden((now) => {
      const next = new Set(now);
      for (const col of band.cols) {
        if (on) next.delete(col.i);
        else next.add(col.i);
      }
      return next;
    });
  const differing = useMemo(
    () =>
      visibleWhenOnlyDiffering(
        cols.map((col) => col.row),
        Math.max(
          0,
          cols.findIndex((col) => col.i === baseIdx),
        ),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolved, baseIdx, order],
  );

  // ---- what the outputs are read against: Expected, or the output of the baseline run
  const [marks, setMarks] = useDiffMarks();
  const [pick, setPick] = useState<Against | null>(null);
  const canBaseline = cols.length > 1 && !!baseCol;
  const against: Against =
    pick === 'baseline' && canBaseline ? 'baseline' : hasExpected ? 'expected' : 'baseline';
  const baseOutput = baseCol ? outputOf(baseCol.row) : undefined;
  const otherFor = (col: Col): unknown =>
    !marks
      ? undefined
      : against === 'expected'
        ? hasExpected
          ? rawExpected
          : undefined
        : col.i === baseIdx
          ? undefined
          : baseOutput;

  const number = model.itemIds.indexOf(itemId) + 1;
  const peek = (target: FilteredItem | undefined): PanePeek | undefined => {
    if (!target) return undefined;
    const row = target.rows.find((r) => r);
    return {
      number: model.itemIds.indexOf(target.itemId) + 1,
      prompt: promptLine(row?.input_full ?? row?.input ?? row?.input_preview),
    };
  };
  // every query value is kept (repeated `runs=` / `thr=` too): the same rule as the run page's item link
  const link = itemLink(location.pathname, itemId, null, window.location.origin, location.search);
  const wide = cols.length + (hasExpected ? 1 : 0);
  const side = layout === 'side' && hasExpected;
  const expected = hasExpected ? (
    <TextPart
      title="Expected"
      tone="gold"
      part="expected"
      value={rawExpected}
      copyLabel="Copy expected output"
      cap={side ? 'output' : 'expected'}
      stretch={side}
    />
  ) : null;

  const output = (col: Col) => (
    <RunOutput
      key={col.run.ref}
      col={col}
      against={otherFor(col)}
      isBase={col.i === baseIdx && cols.length > 1}
    />
  );

  return (
    <PaneShell
      design="compare-page"
      itemId={itemId}
      label={`Item #${number}`}
      storageKey={`qym:item-pane:compare-page:${Math.min(cols.length, 4)}`}
      // many runs: the tables need the width more than the list does
      defaultWidth={cols.length > MAX_COLUMNS ? 1600 : wide >= 4 ? 1480 : wide === 3 ? 1240 : 1040}
      minWidth={560}
      navSelector="[data-compare-sticky]"
      textMode={ui.textMode}
      ident={
        <>
          <span className={p.num}>#{number}</span>
          <span className={p.itemId} title="Item id">
            {first?.item_id ?? itemId}
          </span>
          {ident}
        </>
      }
      actions={<LinkAct text={link} />}
      title={promptLine(rawInput) || undefined}
      at={at}
      total={items.length}
      prev={peek(prev)}
      next={peek(next)}
      onStep={step}
      onClose={close}
    >
      {failed.length ? (
        // a failed load is never an empty state (§3 "Failed requests"): the platform error state with its Retry
        <ErrorState
          compact
          error={failedCause}
          title={`Couldn’t load this item for ${failed.map((r) => r.label).join(', ')}`}
          onRetry={() => failed.forEach((r) => void store.retry(r.base, r.byItem.get(itemId)!.item_id))}
        />
      ) : !loaded ? (
        pending ? (
          <PaneSkeleton
            blocks={['input', 'expected', 'outputs', 'metrics']}
            metricRows={model.metrics.length}
            outputs={resolved.filter((r) => r.row).length}
            pairClassName={s.outs}
          />
        ) : null
      ) : (
        <>
          <TextPart
            title="Input"
            tone="info"
            part="input"
            value={rawInput}
            copyLabel="Copy input"
            cap="input"
          />
          {/* Expected beside the outputs at first, or on a row of its own: the reader's choice, as on the run page */}
          {side ? null : expected}
          <OutputRow
            collapsible
            title={side ? 'Expected and output' : 'Output'}
            count={inView.length}
            // one output in view: the title takes its result; several, or Expected in the row, have no single one
            tone={!side && inView.length === 1 ? colTone(inView[0]!) : undefined}
            lead={side ? expected : undefined}
            layoutSwitch={hasExpected}
            gridClassName={s.runCols}
            controls={
              cols.length > 3 || bands || hasExpected || canBaseline ? (
                <>
                  {cols.length > 3 || bands ? (
                    // many runs: pick the outputs to read
                    // each output is on or off and the reader sees them all: the platform's on/off chips (cv5 H4),
                    // without the check box, as the passes of the run page
                    <div className={s.runPick}>
                      {bands ? (
                        // owner, 2 Dec: one press shows or hides a whole side (or run), its chips beside it
                        <div className={s.bandPicks} role="group" aria-label="Outputs in view">
                          {bands.map((band) => {
                            const on = band.cols.filter((col) => !hidden.has(col.i)).length;
                            const others = inView.length - on;
                            return (
                              <div key={band.key} className={s.bandPick} data-part="output-group-pick">
                                <GroupChip
                                  name={`${bandLabel(band)}, all ${band.kind === 'side' ? 'outputs' : 'passes'}`}
                                  label={<BandName band={band} />}
                                  state={on === band.cols.length ? 'all' : on ? 'some' : 'none'}
                                  locked={others === 0}
                                  onChange={(show) => showBand(band, show)}
                                />
                                <RunChips
                                  label={`Outputs of ${bandLabel(band)}`}
                                  cols={band.cols}
                                  hidden={hidden}
                                  // the last output in view stays on
                                  min={others === 0 ? 1 : 0}
                                  onChange={(off) =>
                                    setHidden((now) => {
                                      const next = new Set(
                                        [...now].filter((n) => !band.cols.some((x) => x.i === n)),
                                      );
                                      for (const n of off) next.add(n);
                                      return next;
                                    })
                                  }
                                />
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <RunChips
                          label="Outputs in view"
                          cols={cols}
                          hidden={hidden}
                          min={1}
                          onChange={(off) => setHidden(new Set(off))}
                        />
                      )}
                      <Button size="sm" variant="neutral" onPress={() => setHidden(new Set())}>
                        All
                      </Button>
                      <Button
                        size="sm"
                        variant="neutral"
                        onPress={() =>
                          setHidden(new Set(cols.filter((_, n) => !differing[n]).map((col) => col.i)))
                        }
                      >
                        Only the ones that differ from the baseline
                      </Button>
                    </div>
                  ) : null}
                  {hasExpected || canBaseline ? (
                    <div className={s.marksPick}>
                      <span className={s.outsLabel} aria-hidden="true">
                        Mark the differences from
                      </span>
                      <SegmentedControl<Against | 'off'>
                        label="Mark the differences from"
                        value={!marks ? 'off' : against}
                        onChange={(v) => {
                          setMarks(v !== 'off');
                          if (v !== 'off') setPick(v);
                        }}
                        options={[
                          ...(hasExpected ? [{ value: 'expected' as const, label: 'Expected' }] : []),
                          ...(canBaseline ? [{ value: 'baseline' as const, label: 'Baseline' }] : []),
                          { value: 'off' as const, label: 'Off' },
                        ]}
                      />
                    </div>
                  ) : null}
                </>
              ) : undefined
            }
            groups={
              bands
                ? bands.flatMap((band) => {
                    const shown = band.cols.filter((col) => !hidden.has(col.i));
                    return shown.length
                      ? [
                          {
                            key: band.key,
                            label: bandLabel(band),
                            head: (
                              <>
                                <BandName band={band} />
                                <span className={s.bandCount}>
                                  {shown.length} of {band.cols.length} in view
                                </span>
                              </>
                            ),
                            outputs: shown.map(output),
                          },
                        ]
                      : [];
                  })
                : undefined
            }
          >
            {bands ? null : inView.map(output)}
          </OutputRow>
          <Metrics key={itemId} cols={cols} baseIdx={baseIdx} />
          <Execution cols={cols} baseIdx={baseIdx} />
          {/* r18 note 9: the run page's Metadata section, the same component (first layer only, nested rows closed) */}
          <MetadataSection metadata={metadata} />
          {/* r18: the run page's Root cause section: closed at first, the count of issues after its title */}
          <PaneSection
            title="Root cause"
            part="root-cause"
            collapsible
            defaultOpen={false}
            description={issueSummary(cols)}
          >
            <div className={s.causes}>
              {cols.map((col) => (
                <div key={col.run.ref} className={s.cause}>
                  <Issues run={col.run} row={col.row} head={<RunName col={col} />} />
                </div>
              ))}
            </div>
          </PaneSection>
        </>
      )}
    </PaneShell>
  );
}

/** The pane of the item opened last on the compare page; nothing when no item is open. */
export function ComparePaneHost({ pageSize }: { pageSize: number }) {
  const ui = useItemsUi();
  const { items } = useCompare();
  const open = [...ui.expanded].pop();
  const at = open ? items.findIndex((i) => i.itemId === open) : -1;
  if (at < 0) return null;
  return <ComparePane item={items[at]!} at={at} pageSize={pageSize} />;
}

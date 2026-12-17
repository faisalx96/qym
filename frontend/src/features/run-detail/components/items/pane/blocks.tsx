/** The parts of an item pane: the titled block, Input / Expected / the Output row, a named section, item metadata, execution facts, the passes in view. */
import { Children, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Button,
  Eyebrow,
  Icon,
  InlineNotice,
  SegmentedControl,
  StatStrip,
  StateTag,
  Subsection,
  TextBlock,
  ToggleChips,
} from '@/ui';
import { keepInPlace } from '@/lib/keepInPlace';
import type { Row } from '../../../types';
import { verdictTone } from '../../../lib/verdictMark';
import { ItemAnalysis } from '../../investigation/Investigate';
import { useInvestigation } from '../../investigation/useInvestigation';
import { MetricAnalysisCards } from '../../analysis/MetricAnalysisCards';
import { withFactIcons } from '../../traces/factIcons';
import { Act, CopyAct } from './actions';
import {
  OPEN_PASSES,
  analysisWarnings,
  bodyText,
  latencyLabel,
  passReplacedBy,
  passesOffered,
  pickPass,
  restrictedReason,
  type Fact,
  type ItemData,
  type ItemPass,
} from './model';
import { usePartOpen, useTextsLayout, type TextsLayout } from './prefs';
import { perRowFor, splitRows, useInlineSize } from './outputLayout';
import { ScrollLock } from './ScrollLock';
import {
  DiffToggle,
  FieldsOrJson,
  FoldActs,
  JsonToggle,
  PaneFold,
  Value,
  isStructuredValue,
  useValueFold,
} from './values';
import s from './pane.module.css';

/** Expected is gold: green belongs to an output that passed. */
export type BlockTone = 'info' | 'success' | 'danger' | 'gold' | 'neutral';

/** The arrow of a part that opens and closes; it leads the title (a button never ends with an arrow). */
function Arrow({ open }: { open: boolean }) {
  return (
    <span className={s.arrow} aria-hidden="true">
      <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
    </span>
  );
}

/**
 * How high a text body grows before it scrolls, by part (`CAPS`): a share of the viewport, so a
 * tall screen shows more, with a floor for a short one. Input is read once (25vh), Expected is the reference (30vh),
 * an Output is what the reader came for (45vh). On a laptop screen the whole box of an output, its scrollbar and its
 * bottom edge stay on the screen under the head of the pane, so the reader sees that it scrolls.
 */
export type CapKind = 'input' | 'expected' | 'output';

const CAPS: Record<CapKind, string> = {
  input: 'max(160px, 25vh)',
  expected: 'max(160px, 30vh)',
  output: 'max(240px, 45vh)',
};

/**
 * The body of a text block: as tall as its value up to the cap of its part, then it scrolls inside the block (the
 * platform scrollbar; the keyboard too: the scrolling body takes the focus and is a named region). No button lifts the
 * cap (feedback round 2: "instead of show full height i prefer scrollable containers"). A value never stretches its
 * neighbour.
 *
 * `stretch` (Expected beside the outputs): the body fills the height of its column, which the outputs set, and scrolls
 * inside it; it asks for its own height up to the cap, no more, so a long Expected never makes the outputs taller and a
 * short set of outputs still shows Expected up to its cap (owner, 2 Dec: "never have empty").
 */
function CappedBody({
  label,
  kind,
  stretch,
  children,
}: {
  label: string;
  kind: CapKind;
  stretch?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [natural, setNatural] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const inner = innerRef.current;
    const update = () => {
      setOver(el.scrollHeight > el.clientHeight + 1);
      if (inner) {
        const pad = parseFloat(getComputedStyle(el).paddingBlockEnd) || 0;
        const h = inner.offsetHeight;
        setNatural(h > 0 ? Math.ceil(h + pad) : null);
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from((inner ?? el).children)) ro.observe(child);
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [children, stretch]);
  return (
    // a scrolling region takes the focus, so the keyboard can scroll it (WCAG 2.1.1)
    <div
      ref={ref}
      className={s.blockBody}
      data-cap={kind}
      data-stretch={stretch ? '' : undefined}
      style={
        stretch
          ? { minBlockSize: natural === null ? CAPS[kind] : `min(${CAPS[kind]}, ${natural}px)` }
          : { maxBlockSize: CAPS[kind] }
      }
      data-scrolls={over ? '' : undefined}
      role={over ? 'region' : undefined}
      aria-label={over ? `${label}, scrolls` : undefined}
      tabIndex={over ? 0 : undefined}
    >
      {/* the block scrolls: a long text shows in full inside it, with no "Show more" of its own */}
      <PaneFold.Provider value={false}>
        {stretch ? (
          <div ref={innerRef} className={s.stretchInner}>
            {children}
          </div>
        ) : (
          children
        )}
      </PaneFold.Provider>
    </div>
  );
}

/** One titled part of the pane: an inset fill, the meaning of the part on a 3px start rail. */
export function Block({
  title,
  tone = 'neutral',
  after,
  actions,
  label,
  fill,
  part,
  busy,
  collapsible,
  defaultOpen = true,
  cap,
  stretch,
  children,
}: {
  /** The name of the part. Text, or (the output of one run among several) the run it belongs to. */
  title: ReactNode;
  tone?: BlockTone;
  /** Right after the title: the pass and its result, a short fact. */
  after?: ReactNode;
  actions?: ReactNode;
  label?: string;
  /** The block takes the free height of its row (two blocks side by side end on one line). */
  fill?: boolean;
  part?: string;
  /** The loading frame: the block is there, its value is not yet. */
  busy?: boolean;
  /** The title opens and closes the block; the choice is kept for the session, for every item (by `part`). */
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** The body grows up to the cap of its part, then scrolls (a text that can be very long: Input, Expected, Output). */
  cap?: CapKind;
  /** With `cap`: the block fills the height of its column and its body scrolls in it (Expected beside the outputs). */
  stretch?: boolean;
  children: ReactNode;
}) {
  const bodyId = useId();
  const [stored, setOpen] = usePartOpen(part ?? 'block', defaultOpen);
  const open = !collapsible || stored;
  const name = label ?? (typeof title === 'string' ? title : 'Block');
  const heading = typeof title === 'string' ? <Eyebrow className={s.eyebrow}>{title}</Eyebrow> : title;
  return (
    <section
      className={s.block}
      data-tone={tone}
      data-fill={fill || stretch ? '' : undefined}
      data-part={part}
      data-closed={open ? undefined : ''}
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}
      aria-busy={busy || undefined}
    >
      <header className={s.blockHead}>
        {/* a fixed UI label is the platform Eyebrow; a name (the run of an output) is shown as written */}
        <h4 className={s.blockTitle}>
          {collapsible ? (
            <button
              type="button"
              className={s.partToggle}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={(e) => keepInPlace(e.currentTarget, () => setOpen(!open))}
            >
              <Arrow open={open} />
              {heading}
            </button>
          ) : (
            heading
          )}
        </h4>
        {after ? <span className={s.blockAfter}>{after}</span> : null}
        {actions && open ? <span className={s.blockActions}>{actions}</span> : null}
      </header>
      <div id={bodyId} className={s.blockFrame} hidden={!open}>
        {!open ? null : cap ? (
          <CappedBody label={name} kind={cap} stretch={stretch}>
            {children}
          </CappedBody>
        ) : (
          <div className={s.blockBody}>{children}</div>
        )}
      </div>
    </section>
  );
}

/**
 * A named part of the pane under the texts (Metrics, Execution, Metadata, Root cause): the page's own subsection head
 * (the accent bar and the title), then the content. A collapsible section has its title as the button that opens it.
 */
export function PaneSection({
  title,
  description,
  aside,
  part,
  collapsible,
  defaultOpen = true,
  children,
}: {
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
  part?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const bodyId = useId();
  const [stored, setOpen] = usePartOpen(part ?? title, defaultOpen);
  const open = !collapsible || stored;
  return (
    <div className={s.section} data-part={part} data-closed={open ? undefined : ''}>
      <Subsection
        size="compact"
        title={
          collapsible ? (
            <button
              type="button"
              className={s.partToggle}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={(e) => keepInPlace(e.currentTarget, () => setOpen(!open))}
            >
              <Arrow open={open} />
              {title}
            </button>
          ) : (
            title
          )
        }
        description={description}
        aside={open ? aside : undefined}
      >
        <div id={bodyId} hidden={!open} className={s.sectionBody}>
          {open ? children : null}
        </div>
      </Subsection>
    </div>
  );
}

/* ---------- Input, Expected, Output ---------- */

export function InputBlock({ item }: { item: ItemData }) {
  const [raw, setRaw] = useState(false);
  const fold = useValueFold(item.rawInput);
  return (
    <Block
      title="Input"
      tone="info"
      part="input"
      collapsible
      cap="input"
      actions={
        <>
          <FoldActs fold={fold} raw={raw} />
          {isStructuredValue(item.rawInput) ? <JsonToggle raw={raw} onChange={setRaw} /> : null}
          <CopyAct text={bodyText(item.rawInput)} label="Copy input" />
        </>
      }
    >
      <Value value={item.rawInput} label="Input" raw={raw} fold={fold} />
    </Block>
  );
}

/** The output of a pass, or undefined when the pass gave none (the Expected block then shows no difference marks). */
function outputOf(row: Row, pass: ItemPass): unknown {
  if (pass.taskError || row.output_received === false) return undefined;
  return pass.scoped.output_full ?? pass.scoped.output ?? undefined;
}

/**
 * The switch of the texts layout: Expected beside the output (the default), or each on a row of its own. One choice
 * for every item pane (the run page and the compare page); it lasts. This icon form stands in the head of Expected
 * where the outputs have no row head of their own (a single-pass item of the run page); a row of outputs has the
 * named switch in its head (`LayoutSwitch`).
 */
export function LayoutAct() {
  const [layout, setLayout] = useTextsLayout();
  const side = layout === 'side';
  return (
    <Act
      label={side ? 'Stack Expected and Output' : 'Show Expected beside Output'}
      icon={side ? 'rows' : 'split'}
      onPress={() => setLayout(side ? 'stacked' : 'side')}
    />
  );
}

/**
 * The named switch of the texts layout, at the end of the Output row head, before the scroll lock (owner, 2 Dec: the
 * controls of the row stand together). The same lasting choice as `LayoutAct`.
 */
export function LayoutSwitch() {
  const [layout, setLayout] = useTextsLayout();
  return (
    <span className={s.layoutPick} data-part="texts-layout">
      <span className={s.pickLabel} aria-hidden="true">
        Expected
      </span>
      <SegmentedControl<TextsLayout>
        label="Expected layout"
        value={layout}
        onChange={setLayout}
        options={[
          { value: 'side', label: 'Side by side', title: 'Expected beside the outputs' },
          { value: 'stacked', label: 'Stacked', title: 'Expected on a row of its own, over the outputs' },
        ]}
      />
    </span>
  );
}

export function ExpectedBlock({
  row,
  item,
  pass,
  fill,
  against,
  beside,
  layoutAct,
}: {
  row: Row;
  item: ItemData;
  /** The pass whose output Expected is read against: the words of Expected that its output does not have are marked. */
  pass: ItemPass;
  fill?: boolean;
  /** Several outputs are in view: name the one the marks are read against. */
  against?: boolean;
  /** Expected stands beside the output: it grows as high as an output does, so the two columns end on one line. */
  beside?: boolean;
  /** The layout switch stands in this head (no Output row head holds it). */
  layoutAct?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const fold = useValueFold(item.rawExpected);
  if (!item.hasExpected) return null;
  return (
    <Block
      title="Expected"
      tone="gold"
      part="expected"
      fill={fill}
      collapsible
      cap={beside ? 'output' : 'expected'}
      // beside the outputs of a multi-pass item: one column the full height of the outputs, no hole under it
      stretch={beside && item.multi}
      after={against ? <span className={s.blockNote}>Marks against pass {pass.pass}</span> : undefined}
      actions={
        <>
          {layoutAct ? <LayoutAct /> : null}
          <FoldActs fold={fold} raw={raw} />
          {isStructuredValue(item.rawExpected) ? <JsonToggle raw={raw} onChange={setRaw} /> : null}
          <CopyAct text={bodyText(item.rawExpected)} label="Copy expected output" />
        </>
      }
    >
      <Value
        value={item.rawExpected}
        label="Expected output"
        other={outputOf(row, pass)}
        side="before"
        raw={raw}
        fold={fold}
      />
    </Block>
  );
}

/**
 * The output of a pass. On its own (a single-pass item) it is titled "Output" like Input and Expected. In the Output
 * row of a multi-pass item the row says "Output" once, so the block is headed by its pass: "Pass N", the verdict, the
 * latency, then its actions (feedback round 2: the repeated "Output" gave the head controls no room).
 */
/** The tone of the output of one pass: its result (no result: neutral, its label then reads bright). */
export function outputTone(pass: ItemPass): BlockTone {
  if (pass.kind === 'fail' || pass.kind === 'error') return 'danger';
  return pass.kind === 'pass' ? 'success' : 'neutral';
}

export function OutputBlock({
  row,
  item,
  pass,
  onTrace,
  fill,
}: {
  row: Row;
  item: ItemData;
  pass: ItemPass;
  /** Open the trace of this pass (a multi-pass item: each output in view has its own). */
  onTrace?: () => void;
  fill?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const sc = pass.scoped;
  const value = outputOf(row, pass);
  const fold = useValueFold(value);
  const errorText = String(sc.error || sc.__execution_error || 'The task failed');
  const retries = Number(sc.retry_count ?? 0);
  const multi = item.multi;
  return (
    <Block
      title={multi ? <span className={s.passName}>Pass {pass.pass}</span> : 'Output'}
      tone={outputTone(pass)}
      part="output"
      fill={fill}
      // in the Output row the row opens and closes; a block of its own does it from its title
      collapsible={!multi}
      cap="output"
      label={multi ? `Output of pass ${pass.pass}` : 'Output'}
      after={
        multi ? (
          // the head of a column: its result and its time after the pass
          <>
            <StateTag tone={verdictTone(pass.kind)}>{pass.label}</StateTag>
            {sc.latency_ms != null ? <span className={s.metaNum}>{latencyLabel(sc.latency_ms)}</span> : null}
          </>
        ) : undefined
      }
      actions={
        <>
          {item.hasExpected && value !== undefined ? <DiffToggle /> : null}
          {row.output_received === false || pass.taskError ? null : <FoldActs fold={fold} raw={raw} />}
          {value !== undefined && isStructuredValue(value) ? (
            <JsonToggle raw={raw} onChange={setRaw} />
          ) : null}
          {onTrace ? (
            <Act
              label={`Open the trace of pass ${pass.pass}`}
              icon="trace"
              isDisabled={!sc.trace_id}
              disabledReason="No trace was recorded for this pass"
              onPress={onTrace}
            />
          ) : null}
          <CopyAct
            text={pass.taskError ? errorText : bodyText(value)}
            label={multi ? `Copy the output of pass ${pass.pass}` : 'Copy output'}
          />
        </>
      }
    >
      {row.output_received === false ? (
        <p className={s.note}>Output not received: the outcome of this item never reached the platform</p>
      ) : pass.taskError ? (
        <div className={s.taskError} role="note">
          <p className={s.taskErrorLead}>
            <Icon name="warning" size={12} />
            The task failed before it gave an output
            {retries > 0 ? ` (${retries} ${retries === 1 ? 'retry' : 'retries'})` : ''}
          </p>
          <TextBlock text={errorText} code dir="ltr" className={s.errorText} />
        </div>
      ) : (
        <Value
          value={value}
          label="Output"
          other={item.hasExpected ? item.rawExpected : undefined}
          side="after"
          raw={raw}
          fold={fold}
        />
      )}
    </Block>
  );
}

/** One band of the Output section: the outputs of one side of a cohort compare, or the passes of one run. */
export interface OutputGroup {
  key: string;
  /** The head of the band: which side or run its outputs belong to, and how many of them are in view. */
  head: ReactNode;
  /** The name of the band for a screen reader ("Side A: seed-json-a"). */
  label: string;
  /** The outputs of the band in view, each with its own key. */
  outputs: ReactNode[];
}

/**
 * The Output section (feedback round 2; owner, 2 Dec: "why outout section does not have the same visual look as input
 * and expected?"): one block of the Input / Expected family (the inset fill, the 3px start rail, the same head and
 * chevron) whose head says "Output" once and holds the controls of the section, and whose body holds the outputs in
 * view as tiles one step lighter. Shared by the run page's passes, the compare page's runs and the Sweep.
 *
 * The outputs fill the body with no empty slot ("should dynamically fill spaces, and never have empty like this!"):
 * each band (`groups`: a side of a cohort compare, or a run of several passes; else one band of all the outputs) is cut
 * into balanced rows (7 at 6 a row is 4 + 3) and each row shares the full width among its own columns. How many fit in
 * a row comes from the measured width. With the texts side by side, Expected (`lead`) is one column at the start that
 * runs the full height of the bands.
 */
export function OutputRow({
  title = 'Output',
  tone,
  collapsible,
  controls,
  count,
  lead,
  layoutSwitch,
  gridClassName,
  groups,
  children,
}: {
  title?: string;
  /** The tone of the section: the result of the one output in view. Several in view have no single tone. */
  tone?: BlockTone;
  /** The title opens and closes the section; kept for the session with the Output block of a single-pass item. */
  collapsible?: boolean;
  /** The section's own controls: a line of their own under the title. */
  controls?: ReactNode;
  /** The outputs in view. */
  count: number;
  /** The block before the outputs: Expected, when the texts are side by side. */
  lead?: ReactNode;
  /** The item has an Expected value: the head holds the switch of the texts layout. */
  layoutSwitch?: boolean;
  /** A class of the host on the body (the compare pane's own head rules for its run columns). */
  gridClassName?: string;
  /** The outputs in labelled bands, one per side or run. Without it, `children` are the outputs of one band. */
  groups?: OutputGroup[];
  children?: ReactNode;
}) {
  const headId = useId();
  const bodyId = useId();
  const [stored, setOpen] = usePartOpen('output', true);
  const open = !collapsible || stored;
  const gridRef = useRef<HTMLDivElement>(null);
  const width = useInlineSize(gridRef);
  const heading = <Eyebrow className={s.eyebrow}>{title}</Eyebrow>;
  const bands: Array<Omit<OutputGroup, 'head' | 'label'> & Partial<OutputGroup>> = groups?.length
    ? groups
    : [{ key: 'all', outputs: Children.toArray(children) }];
  // the columns a line of the body holds; Expected beside the outputs takes one of them
  const columns = perRowFor(width);
  const asideLead = !!lead && columns >= 2;
  const perRow = asideLead ? columns - 1 : columns;
  const rowsOf = bands.map((band) => splitRows(band.outputs, perRow));
  const widest = Math.max(1, ...rowsOf.flatMap((rows) => rows.map((r) => r.length)));
  return (
    <section
      className={s.outRow}
      data-part="output-row"
      data-tone={tone}
      data-closed={open ? undefined : ''}
      aria-labelledby={headId}
    >
      <header className={s.outRowHead}>
        <h4 id={headId} className={s.blockTitle}>
          {collapsible ? (
            <button
              type="button"
              className={s.partToggle}
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={(e) => keepInPlace(e.currentTarget, () => setOpen(!open))}
            >
              <Arrow open={open} />
              {heading}
            </button>
          ) : (
            heading
          )}
        </h4>
        {open ? (
          <span className={s.outRowEnd}>
            {layoutSwitch ? <LayoutSwitch /> : null}
            <ScrollLock group={gridRef} outputs={count} />
          </span>
        ) : null}
        {controls && open ? <div className={s.outRowControls}>{controls}</div> : null}
      </header>
      <div id={bodyId} className={s.outFrame} hidden={!open}>
        <div
          ref={gridRef}
          className={[s.outBody, gridClassName].filter(Boolean).join(' ')}
          data-count={count}
          data-lead={lead ? (asideLead ? 'aside' : 'above') : undefined}
          style={asideLead ? { gridTemplateColumns: `minmax(0, 1fr) minmax(0, ${widest}fr)` } : undefined}
        >
          {open ? (
            <>
              {lead ? <div className={s.outLead}>{lead}</div> : null}
              <div className={s.outBands}>
                {bands.map((band, b) => {
                  const lines = rowsOf[b]!.map((row, r) => (
                    <div
                      key={r}
                      className={s.outLine}
                      data-part="output-line"
                      data-columns={row.length}
                      style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}
                    >
                      {row}
                    </div>
                  ));
                  return band.head ? (
                    <div
                      key={band.key}
                      className={s.outBand}
                      role="group"
                      aria-label={band.label}
                      data-part="output-group"
                      data-group={band.key}
                    >
                      <div className={s.outBandHead}>{band.head}</div>
                      {lines}
                    </div>
                  ) : (
                    <div key={band.key} className={s.outBand}>
                      {lines}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/**
 * Expected and the output of the item, under Input. Side by side at first (Expected at the start, one column per
 * output; a column that no longer fits goes to the next line); the switch in the head of Expected puts each on a row
 * of its own. A multi-pass item has the Output row: its head picks the passes in view (at most three), and each pass
 * in view is a column. Expected marks the words that the first output in view does not have, and says which pass
 * that is.
 */
export function ItemTexts({
  row,
  item,
  open,
  order,
  onPick,
  onTrace,
}: {
  row: Row;
  item: ItemData;
  /** The passes in view, in pass order (one for a single-pass item). */
  open: number[];
  /** The same passes in the order they were picked. */
  order?: number[];
  onPick?: (passes: number[]) => void;
  onTrace?: (pass: number) => void;
}) {
  const passes = open.map((n) => item.passes.find((p) => p.pass === n)).filter((p): p is ItemPass => !!p);
  if (!passes.length) passes.push(item.passes[0]!);
  const [layout] = useTextsLayout();
  const side = layout === 'side' && item.hasExpected;
  const expected = item.hasExpected ? (
    <ExpectedBlock
      row={row}
      item={item}
      pass={passes[0]!}
      against={item.multi && passes.length > 1}
      beside={side}
      layoutAct={!item.multi}
    />
  ) : null;
  if (!item.multi) {
    const output = <OutputBlock row={row} item={item} pass={passes[0]!} />;
    return side ? (
      <div className={s.pair} data-part="texts-pair">
        {expected}
        {output}
      </div>
    ) : (
      <>
        {expected}
        {output}
      </>
    );
  }
  return (
    <>
      {side ? null : expected}
      <OutputRow
        collapsible
        title={side ? 'Expected and output' : 'Output'}
        // Expected has no result: with it in the row the title has no single tone
        tone={!side && passes.length === 1 ? outputTone(passes[0]!) : undefined}
        count={passes.length}
        lead={side ? expected : undefined}
        layoutSwitch={item.hasExpected}
        controls={
          onPick ? <PassToggles item={item} open={open} order={order ?? open} onChange={onPick} /> : undefined
        }
      >
        {passes.map((p) => (
          <OutputBlock
            key={p.pass}
            row={row}
            item={item}
            pass={p}
            fill
            onTrace={onTrace ? () => onTrace(p.pass) : undefined}
          />
        ))}
      </OutputRow>
    </>
  );
}

/* ---------- item metadata and execution facts ---------- */

/** The item's own metadata, in the fields recipe of a JSON value. Closed at first: it is read less than the rest. */
export function MetadataBlock({ item }: { item: ItemData }) {
  return <MetadataSection metadata={item.metadata} />;
}

/**
 * The Metadata section of an item pane, on the run page and on the compare page (r18: one component, one look). The
 * fields show the first layer only, each nested value a closed row (`FieldList`), or the JSON, by the Fields | JSON
 * switch.
 */
export function MetadataSection({ metadata }: { metadata: Record<string, unknown> }) {
  const count = Object.keys(metadata).length;
  if (!count) return null;
  return (
    <PaneSection
      title="Metadata"
      part="metadata"
      collapsible
      defaultOpen={false}
      description={count === 1 ? '1 field' : `${count} fields`}
    >
      <div className={s.block} data-tone="neutral">
        <div className={s.blockBody} data-top="">
          <FieldsOrJson data={metadata} label="Item metadata" />
        </div>
      </div>
    </PaneSection>
  );
}

/**
 * The execution facts of one row (or of one run, on the compare page) as tiles: the platform's stat strip with the
 * trace view's glyphs (as the trace drawer). `subs` puts a line under a value by fact key (the compare page: the change
 * against the baseline).
 */
export function FactStrip({
  facts,
  label,
  subs,
}: {
  facts: Fact[];
  label: string;
  subs?: Partial<Record<string, ReactNode>>;
}) {
  return (
    <div className={s.stats}>
      <StatStrip
        variant="compact"
        aria-label={label}
        items={withFactIcons(
          facts.map((f) => ({
            key: f.key,
            label: f.label,
            value: f.value,
            sub: subs?.[f.key] ?? undefined,
            tone: f.bad ? ('danger' as const) : undefined,
          })),
        )}
      />
    </div>
  );
}

/** Latency, tokens, cost and calls: the platform's stat strip with the trace view's glyphs (as the trace drawer). */
export function ExecutionBlock({ item }: { item: ItemData }) {
  if (!item.facts.length) return null;
  return (
    <PaneSection title="Execution" part="execution" collapsible>
      <FactStrip facts={item.facts} label="Execution" />
    </PaneSection>
  );
}

/* ---------- passes ---------- */

/** The verdict of a pass as a glyph, named for a screen reader (a pass has no colour of its own). */
export function PassGlyph({ pass }: { pass: ItemPass }) {
  return (
    <span className={s.passGlyph} data-kind={pass.kind} role="img" aria-label={pass.label}>
      <Icon name={pass.kind === 'pass' ? 'check' : 'close'} size={12} />
    </span>
  );
}

/** The tone of a pass chip: the Pass green, the Fail red (a task error too); none for a pass with no verdict yet. */
function passTone(p: ItemPass): 'success' | 'danger' | undefined {
  if (p.kind === 'pass') return 'success';
  return p.kind === 'fail' || p.kind === 'error' ? 'danger' : undefined;
}

/**
 * The passes in view of a multi-pass item, in the head of the Output row: one toggle chip per pass (its verdict glyph
 * in the label, no check box, no edge: an on chip takes the soft wash and the text colour of its verdict, green for a
 * passed pass and red for a failed one), at least one and at most three on. A fourth
 * pick replaces the pass picked earliest, and the chip's hint names it before the press. With more than three passes,
 * a muted hint says the rule and one shortcut puts the passes that did not pass in view (the first three of them).
 * Only the finished passes have a chip (`passesOffered`): a pass with no result yet has nothing to show in a column.
 */
export function PassToggles({
  item,
  open,
  order,
  onChange,
}: {
  item: ItemData;
  /** The passes in view, in pass order. */
  open: number[];
  /** The same passes in the order they were picked (the oldest first). */
  order: number[];
  /** The next passes in view, in pick order. */
  onChange: (passes: number[]) => void;
}) {
  if (!item.multi) return null;
  const offered = passesOffered(item.passes);
  const many = offered.length > OPEN_PASSES;
  const bad = offered.filter((p) => p.kind !== 'pass').map((p) => p.pass);
  const badView = bad.slice(0, OPEN_PASSES);
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  return (
    <>
      <ToggleChips
        aria-label="Passes in view"
        size="sm"
        variant="plain"
        min={1}
        value={open.map(String)}
        onChange={(next) => {
          const on = next.map(Number);
          const added = on.find((n) => !open.includes(n));
          const removed = open.find((n) => !on.includes(n));
          if (added !== undefined) onChange(pickPass(order, added, true));
          else if (removed !== undefined) onChange(pickPass(order, removed, false));
        }}
        options={offered.map((p) => {
          const out = passReplacedBy(order, p.pass);
          return {
            value: String(p.pass),
            label: (
              <span className={s.passOpt}>
                Pass {p.pass}
                <PassGlyph pass={p} />
              </span>
            ),
            title: out !== undefined ? `Show pass ${p.pass} in place of pass ${out}` : undefined,
            // round 3: an on chip takes the colour of its verdict (the Pass green, the Fail red), no edge
            tone: passTone(p),
          };
        })}
      />
      {many ? <span className={s.passHint}>Up to {OPEN_PASSES} at a time</span> : null}
      {many && bad.length && bad.length < offered.length ? (
        <span className={s.passShortcuts}>
          <Button
            size="sm"
            variant="neutral"
            isDisabled={same(open, badView)}
            onPress={() => onChange(badView)}
          >
            {bad.length > OPEN_PASSES ? `First ${OPEN_PASSES} not passed` : 'Not passed only'}
          </Button>
        </span>
      ) : null}
    </>
  );
}

/**
 * The old one-pass switch, kept for hosts that show one pass at a time; the item pane shows `PassToggles`.
 * @deprecated
 */
export function PassSwitch({
  item,
  focus,
  onFocus,
}: {
  item: ItemData;
  focus: number;
  onFocus: (pass: number) => void;
}) {
  if (!item.multi) return null;
  return (
    <SegmentedControl
      label="Pass in view"
      value={String(focus)}
      onChange={(v) => onFocus(Number(v))}
      options={item.passes.map((p) => ({
        value: String(p.pass),
        title: `Pass ${p.pass}: ${p.label}`,
        label: (
          <span className={s.passOpt}>
            Pass {p.pass}
            <PassGlyph pass={p} />
          </span>
        ),
      }))}
    />
  );
}

/* ---------- root cause ---------- */

/**
 * The root causes of the item, under the same head as Metrics and Execution (the pane's section: the accent bar, the
 * title that opens it, the count of issues after it). Closed at first. A multi-pass item reviews its causes per pass:
 * one review for each pass in view, side by side, each saved to its own pass (no links away to the pass views).
 */
function rootCauseFrame({
  title,
  summary,
  children,
}: {
  title: string;
  summary?: string;
  children: ReactNode;
}) {
  return (
    <PaneSection title={title} description={summary} part="root-cause" collapsible defaultOpen={false}>
      <div className={s.rootCauseBody}>{children}</div>
    </PaneSection>
  );
}

export function RootCause({ row, item, open }: { row: Row; item?: ItemData; open?: number[] }) {
  const warnings = analysisWarnings(row);
  const analysis = useInvestigation(row.item_id);
  if (
    item &&
    analysis.enabled &&
    (!item.model.viewPass || analysis.state?.failed[analysis.target]?.includes(item.model.viewPass))
  ) {
    const count = analysis.state?.failed[analysis.target]?.length || 0;
    return (
      <div className={s.rootCause} id="item-root-causes" tabIndex={-1}>
        <PaneSection
          title="Root causes"
          part="root-cause"
          description={
            item.multi
              ? count + ' of ' + item.passes.length + ' passes failed · ' + analysis.target
              : analysis.target
          }
        >
          {warnings.length > 0 && <InlineNotice tone="warning">{warnings.join('; ')}</InlineNotice>}
          <ItemAnalysis analysis={analysis} row={row} item={item} open={open} />
        </PaneSection>
      </div>
    );
  }
  const passes =
    item?.multi && open?.length
      ? open.map((n) => item.passes.find((p) => p.pass === n)).filter((p): p is ItemPass => !!p)
      : null;
  return (
    <div className={s.rootCause}>
      {warnings.length ? (
        // what the analysis could not do for this item: one notice line (§3.7 "Inline notice")
        <InlineNotice
          tone="warning"
          lead={/taxonom/i.test(warnings.join('; ')) ? 'No taxonomy.' : 'Analysis warning.'}
          data-testid="analysis-warning"
        >
          {warnings.join('; ')}
        </InlineNotice>
      ) : null}
      {passes ? (
        <div className={s.passCols} data-part="root-cause-passes">
          {passes.map((p) => (
            <div key={p.pass} className={s.passCol}>
              <MetricAnalysisCards row={p.scoped} pass={p.pass} frame={rootCauseFrame} />
            </div>
          ))}
        </div>
      ) : (
        <MetricAnalysisCards row={row} frame={rootCauseFrame} />
      )}
    </div>
  );
}

/** The texts of the item are hidden from this reader: the neutral lock notice, in place of a silent empty block. */
export function RestrictedNote({ item }: { item: ItemData }) {
  if (!item.restricted) return null;
  return (
    <InlineNotice tone="neutral" icon="lock" data-testid="run-item-redacted">
      {restrictedReason(item.run.items_restricted_reason)}
    </InlineNotice>
  );
}

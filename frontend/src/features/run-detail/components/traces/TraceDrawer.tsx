/**
 * Trace drawer: virtualized span tree with waterfall, retries merged, keyboard model, detail tabs (brief 04 J6, §3k).
 * One component for the run page and the compare page: the page gives the run. The drawer follows the item pane:
 * icon actions with a tooltip, the Drawer's own close, the facts in the platform's stat strip.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useItemTraceQuery } from '@/api/runs';
import {
  Bone,
  Chip,
  Drawer,
  ErrorState,
  FoldButton,
  Icon,
  SearchField,
  SegmentedControl,
  SkeletonFrame,
  SplitPane,
  StatStrip,
  StateTag,
  Tag,
  Text,
  type StatStripItem,
} from '@/ui';
import { useMediaQuery } from '@/features/shell/hooks';
import { useRunPage } from '../../RunContext';
import {
  aggregateStats,
  computeBounds,
  failingSpan,
  flattenTree,
  formatCost,
  formatDuration,
  normalizeTrace,
  searchVisible,
  spanKind,
  spanModel,
  spanTokens,
  statusClass,
  type SpanNode,
  type SpanTree,
  type TraceBounds,
} from '../../lib/traceTree';
import { singleKeyShortcutsEnabled } from '@/features/runs-list/useRunsKeyboard';
import { CopyAct } from '../items/pane/actions';
import { ResizeHandle, WidthAct, clampWidth, useStoredWidth } from '../items/pane/resize';
import { KIND_FILL, KIND_ICON, KIND_LABEL, KIND_TONE } from './spanKinds';
import { withFactIcons } from './factIcons';
import { SpanDetail } from './SpanDetail';
import styles from './TraceDrawer.module.css';

// One span-tree row (virtualised, so a fixed number). It is not a table density: the --row-* tokens grew to
// 36/44/56 for the tables (17 Nov R1), while the tree keeps its 32px rows.
const ROW = 32;
interface TraceSummaryLite {
  span_count?: number;
  duration_ms?: number | null;
  error_count?: number;
}
const EXPAND_ALL_LIMIT = 400;
/** The drawer's default width (px; it never passes 97% of the window) and the narrowest a reader can make it. */
const DRAWER_WIDTH = 1320;
const DRAWER_MIN = 720;
/** A drawer wider than its default gives the extra width to the details: the tree stays at most this wide. */
const TREE_MAX = 720;

function useWindowWidth(): number {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? DRAWER_WIDTH : window.innerWidth));
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

interface VisibleRow {
  node: SpanNode;
  hasChildren: boolean;
  open: boolean;
}

function visibleRows(tree: SpanTree, expanded: Set<string>, matches: Set<string> | null): VisibleRow[] {
  const out: VisibleRow[] = [];
  const walk = (node: SpanNode) => {
    if (matches && !matches.has(node.span_id)) return;
    const kids = node._children;
    const hasChildren = kids.length > 0;
    const open = hasChildren && (matches ? true : expanded.has(node.span_id));
    out.push({ node, hasChildren, open });
    if (open) kids.forEach(walk);
  };
  tree.roots.forEach(walk);
  return out;
}

function initialExpanded(tree: SpanTree): Set<string> {
  const nodes = flattenTree(tree.roots);
  if (nodes.length <= EXPAND_ALL_LIMIT)
    return new Set(nodes.filter((n) => n._children.length).map((n) => n.span_id));
  return new Set(nodes.filter((n) => n._children.length && n._depth < 2).map((n) => n.span_id));
}

/** The span depths of the loading tree: a root, its calls and their children, as a first screen of a trace reads. */
const SKELETON_DEPTHS = [0, 1, 2, 2, 1, 2, 3, 3, 2, 1, 2, 1];

/**
 * The trace before it arrives, in the loaded layout: the summary strip, then the span tree (search, indented rows with
 * their duration and bar) beside the detail pane. Built from the loaded classes, so nothing moves when the spans come.
 */
function TraceSkeleton({ narrow }: { narrow: boolean }) {
  const bone = <Bone w="5ch" />;
  return (
    <SkeletonFrame label="Loading trace" className={styles.skeleton}>
      <div className={styles.stats}>
        <StatStrip
          variant="compact"
          aria-label="Trace summary"
          items={withFactIcons([
            { key: 'spans', label: 'Spans', value: bone },
            { key: 'duration', label: 'Duration', value: bone },
          ])}
        />
      </div>
      <div className={styles.split} data-narrow={narrow || undefined}>
        <section className={styles.treePane} style={narrow ? undefined : { flex: '0 0 45%' }}>
          <div className={styles.treeTools}>
            <Bone control w="100%" />
          </div>
          <div className={styles.tree}>
            {SKELETON_DEPTHS.map((depth, i) => (
              <div key={i} className={styles.row} style={{ height: ROW }}>
                <span
                  className={styles.rowMain}
                  style={{ paddingInlineStart: `calc(${depth} * var(--space-md))` }}
                >
                  <span className={styles.toggle} />
                  <Bone block w={20} h={20} />
                  <Bone w={`${[16, 12, 20, 14][i % 4]}ch`} />
                </span>
                <span className={styles.dur}>
                  <Bone w="4ch" />
                </span>
                <span className={styles.bar} />
              </div>
            ))}
          </div>
        </section>
        {narrow ? null : (
          <section className={styles.detailPane}>
            <Text variant="sm" tone="muted">
              <Bone w="18ch" />
            </Text>
          </section>
        )}
      </div>
    </SkeletonFrame>
  );
}

function Row({
  row,
  bounds,
  selected,
  onSelect,
  onToggle,
}: {
  row: VisibleRow;
  bounds: TraceBounds;
  selected: boolean;
  onSelect: () => void;
  onToggle: () => void;
}) {
  const { node } = row;
  const kind = spanKind(node);
  const err = statusClass(node.status) === 'error';
  const start =
    node.start_time_ns == null || bounds.start == null
      ? 0
      : ((Number(node.start_time_ns) - bounds.start) / bounds.total) * 100;
  const width =
    node.duration_ms == null ? 0.5 : Math.max(0.5, ((node.duration_ms * 1e6) / bounds.total) * 100);
  const tokens = spanTokens(node);
  const model = spanModel(node);
  return (
    <div
      role="treeitem"
      id={`span-${node.span_id}`}
      aria-selected={selected}
      aria-level={node._depth + 1}
      aria-expanded={row.hasChildren ? row.open : undefined}
      tabIndex={-1}
      className={styles.row}
      data-selected={selected || undefined}
      data-error={err || undefined}
      data-failed={node._failed || undefined}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <span
        className={styles.rowMain}
        style={{ paddingInlineStart: `calc(${node._depth} * var(--space-md))` }}
      >
        {row.hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            className={styles.toggle}
            aria-label={row.open ? `Collapse ${node.name}` : `Expand ${node.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          >
            <Icon name={row.open ? 'chevron-down' : 'chevron-right'} size={12} />
          </button>
        ) : (
          <span className={styles.toggle} aria-hidden="true" />
        )}
        <span
          className={styles.glyph}
          style={{ ['--tone' as string]: KIND_TONE[kind] }}
          title={KIND_LABEL[kind]}
          data-kind={kind}
          aria-hidden="true"
        >
          <Icon name={KIND_ICON[kind]} size={12} />
        </span>
        <span className={styles.name} title={node.name}>
          {node.name}
        </span>
        {node._try ? (
          <Tag kind="count">try {node._try}</Tag>
        ) : node._attemptNumber && node._failed ? (
          <Tag kind="count">try {node._attemptNumber}</Tag>
        ) : null}
        {model ? <span className={styles.sub}>{model}</span> : null}
        {tokens ? <span className={styles.sub}>{tokens.toLocaleString('en-US')} tokens</span> : null}
        {err ? <StateTag tone="danger">Error</StateTag> : null}
      </span>
      <span className={styles.dur}>{formatDuration(node.duration_ms)}</span>
      <span className={styles.bar} aria-hidden="true">
        <span
          className={styles.barFill}
          style={{
            insetInlineStart: `${Math.min(100, start)}%`,
            width: `${Math.min(100 - Math.min(100, start), width)}%`,
            background: err ? 'var(--error-fill)' : KIND_FILL[kind],
          }}
        />
      </span>
    </div>
  );
}

/** Attempts are numbered per pass, so a repeat run's item has several "attempt 1": the pass keeps them apart. */
function attemptId(a: { attempt_number: number; pass_number?: number | null }): string {
  return `${a.pass_number ?? 0}:${a.attempt_number}`;
}

function attemptLabel(
  a: { attempt_number: number; pass_number?: number | null },
  all: { pass_number?: number | null }[],
): string {
  const multiPass = new Set(all.map((x) => x.pass_number ?? 0)).size > 1;
  return multiPass
    ? `Pass ${a.pass_number ?? '–'} · attempt ${a.attempt_number}`
    : `Attempt ${a.attempt_number}`;
}

export interface TraceViewProps {
  /** The run (base id) whose item trace is read. */
  runId: string;
  itemId: string;
  pass: number | null;
  /** A repeat run's sample count: the drawer shows one pass at a time, with a chip per pass (C009). 0 otherwise. */
  passCount?: number;
  onPass?: (pass: number) => void;
  onClose: () => void;
}

/** The trace drawer of the run page: the run is the page's own. */
export function TraceDrawer(props: Omit<TraceViewProps, 'runId'>) {
  const { runId } = useRunPage();
  return <TraceView runId={runId} {...props} />;
}

/** The trace drawer of any page (the compare page opens it for the run of a column). */
export function TraceView({ runId, itemId, pass, passCount = 0, onPass, onClose }: TraceViewProps) {
  const query = useItemTraceQuery(runId, itemId, pass);
  const norm = useMemo(() => (query.data ? normalizeTrace(query.data) : null), [query.data]);
  const [attempt, setAttempt] = useState<'combined' | string>('combined');
  const [search, setSearch] = useState('');
  const [expandedBy, setExpandedBy] = useState<Record<string, Set<string>>>({});
  const [selectedBy, setSelectedBy] = useState<Record<string, string>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const narrow = useMediaQuery('(max-width: 899px)');
  const [pane, setPane] = useState<'tree' | 'detail'>('tree');
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  const active = useMemo(() => {
    if (!norm) return null;
    if (attempt === 'combined' && norm.combined)
      return {
        key: 'combined',
        tree: norm.combined as SpanTree,
        bounds: norm.combined.bounds,
        summary: norm.combined.summary as TraceSummaryLite,
      };
    const a = attempt !== 'combined' ? norm.attempts.find((x) => attemptId(x) === attempt) : null;
    const pick = a ?? norm.lastAttempt;
    return {
      key: `a${attemptId(pick)}`,
      tree: pick.tree,
      bounds: computeBounds(pick.summary, pick.spans),
      summary: (pick.summary ?? {}) as TraceSummaryLite,
    };
  }, [norm, attempt]);

  const key = active?.key ?? '';
  const expanded = useMemo(
    () => (active ? (expandedBy[key] ?? initialExpanded(active.tree)) : new Set<string>()),
    [active, expandedBy, key],
  );
  const matches = useMemo(() => (active ? searchVisible(active.tree, search) : null), [active, search]);
  const rows = useMemo(
    () => (active ? visibleRows(active.tree, expanded, matches) : []),
    [active, expanded, matches],
  );
  const defaultSelected = useMemo(() => {
    if (!active) return null;
    const failing = failingSpan(active.tree);
    return failing?.span_id ?? active.tree.roots[0]?.span_id ?? null;
  }, [active]);
  const selectedId = selectedBy[key] ?? defaultSelected;
  const selectedNode = selectedId && active ? (active.tree.byId.get(selectedId) ?? null) : null;
  const selectedIndex = rows.findIndex((r) => r.node.span_id === selectedId);

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller,
    estimateSize: () => ROW,
    overscan: 10,
    getItemKey: (i) => rows[i]?.node.span_id ?? i,
  });

  const select = (id: string) => setSelectedBy((s) => ({ ...s, [key]: id }));
  // a tool call (or the call of a tool, the step of an error) opens its span: the tree opens the way to it, selects
  // it and scrolls it into view; the focus goes to the name of the span in the details
  const detailRef = useRef<HTMLElement>(null);
  const reveal = useRef<string | null>(null);
  const openSpan = (id: string) => {
    if (!active) return;
    const next = new Set(expanded);
    let at = active.tree.byId.get(id);
    while (at) {
      const parentId = at._groupParent?.span_id ?? at.parent_span_id;
      at = parentId ? active.tree.byId.get(parentId) : undefined;
      if (at) next.add(at.span_id);
    }
    setExpandedBy((s) => ({ ...s, [key]: next }));
    if (search) setSearch('');
    select(id);
    if (narrow) setPane('detail');
    reveal.current = id;
  };
  useEffect(() => {
    const id = reveal.current;
    if (!id) return;
    reveal.current = null;
    const i = rows.findIndex((r) => r.node.span_id === id);
    if (i >= 0) virtualizer.scrollToIndex(i, { align: 'auto' });
    detailRef.current?.querySelector<HTMLElement>('h3')?.focus();
  });
  const pickRow = (id: string) => {
    select(id);
    if (narrow) setPane('detail');
  };
  const setOpen = (id: string, on: boolean) =>
    setExpandedBy((s) => {
      const next = new Set(expanded);
      if (on) next.add(id);
      else next.delete(id);
      return { ...s, [key]: next };
    });
  const move = (delta: number) => {
    const target =
      rows[Math.max(0, Math.min(rows.length - 1, (selectedIndex < 0 ? 0 : selectedIndex) + delta))];
    if (!target) return;
    select(target.node.span_id);
    virtualizer.scrollToIndex(rows.indexOf(target), { align: 'auto' });
  };
  const onTreeKey = (e: React.KeyboardEvent) => {
    const current = rows[selectedIndex];
    if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter' || e.key === 'ArrowRight') {
      if (current?.hasChildren) {
        e.preventDefault();
        if (!current.open) setOpen(current.node.span_id, true);
        else if (e.key === 'ArrowRight') move(1);
      }
    } else if (e.key === 'ArrowLeft') {
      if (current?.open) {
        e.preventDefault();
        setOpen(current.node.span_id, false);
      } else if (current?.node.parent_span_id) {
        const parent = rows.find(
          (r) => r.node.span_id === (current.node._groupParent?.span_id ?? current.node.parent_span_id),
        );
        if (parent) {
          e.preventDefault();
          select(parent.node.span_id);
          virtualizer.scrollToIndex(rows.indexOf(parent), { align: 'auto' });
        }
      }
    } else if (e.key === '/') {
      e.preventDefault();
      searchRef.current?.focus();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!singleKeyShortcutsEnabled()) return; // WCAG 2.1.4 opt-out (Runs list > Shortcuts)
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const stats = active ? aggregateStats(active.tree.nodes) : null;
  const errors = active?.summary.error_count ?? 0;
  const retries = norm ? norm.attempts.length - 1 : 0;
  const orphans = query.data?.summary?.has_orphans ? (query.data.summary.orphan_count ?? 0) : 0;
  const cost = stats ? formatCost(stats.totalCost) : null;
  // the facts of the trace in view, as the Execution section of the item pane
  const facts: StatStripItem[] =
    norm && active
      ? [
          {
            key: 'spans',
            label: 'Spans',
            value: (active.summary.span_count ?? active.tree.nodes.length).toLocaleString('en-US'),
          },
          { key: 'duration', label: 'Duration', value: formatDuration(active.summary.duration_ms) },
          ...(stats?.totalTokens
            ? [{ key: 'tokens', label: 'Tokens', value: stats.totalTokens.toLocaleString('en-US') }]
            : []),
          ...(cost ? [{ key: 'cost', label: 'Cost', value: cost }] : []),
          ...(retries > 0
            ? [
                { key: 'attempts', label: 'Attempts', value: String(norm.attempts.length) },
                { key: 'retries', label: 'Retries', value: String(retries) },
              ]
            : []),
          ...(errors
            ? [{ key: 'errors', label: 'Errors', value: String(errors), tone: 'danger' as const }]
            : []),
          ...(query.data?.summary?.has_orphans
            ? [
                {
                  key: 'orphans',
                  label: 'Orphan spans',
                  value: orphans ? String(orphans) : 'Yes',
                  tone: 'warning' as const,
                },
              ]
            : []),
        ]
      : [];
  // ---- width, as the item pane: the head button takes the full window width and gives it back; the start edge
  // takes drag, arrow keys (16px), Home / End and a double click (the default). The reader's width is kept.
  const windowWidth = useWindowWidth();
  const [storedWidth, setStoredWidth] = useStoredWidth('qym:trace-drawer-width');
  const defaultWidth = Math.min(DRAWER_WIDTH, windowWidth * 0.97);
  const minWidth = Math.min(DRAWER_MIN, defaultWidth);
  const maxWidth = windowWidth;
  const drawerWidth = narrow ? windowWidth : clampWidth(storedWidth ?? defaultWidth, minWidth, maxWidth);
  const full = drawerWidth >= maxWidth - 8;
  const setDrawerWidth = (n: number | null, persist: boolean) =>
    setStoredWidth(n === null ? null : clampWidth(n, minWidth, maxWidth), persist);

  const treeEl = active ? (
    <section className={styles.treePane} aria-label="Spans">
      <div className={styles.treeTools}>
        <SearchField
          ref={searchRef}
          className={styles.search}
          label="Search spans"
          placeholder="Search spans"
          hint="/"
          width="100%"
          value={search}
          onChange={setSearch}
          inputProps={{
            onKeyDown: (e) => {
              if (e.key === 'Escape' && search) {
                e.stopPropagation();
                setSearch('');
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                scroller?.focus();
              }
            },
          }}
        />
        <FoldButton
          action="open"
          onPress={() =>
            setExpandedBy((s) => ({
              ...s,
              [key]: new Set(
                flattenTree(active.tree.roots)
                  .filter((n) => n._children.length)
                  .map((n) => n.span_id),
              ),
            }))
          }
        />
        <FoldButton action="close" onPress={() => setExpandedBy((s) => ({ ...s, [key]: new Set() }))} />
      </div>
      <div
        ref={setScroller}
        className={styles.tree}
        role="tree"
        aria-label="Span tree"
        tabIndex={0}
        aria-activedescendant={selectedId ? `span-${selectedId}` : undefined}
        onKeyDown={onTreeKey}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((v) => {
            const row = rows[v.index]!;
            return (
              <div
                key={v.key}
                className={styles.vrow}
                style={{ height: ROW, transform: `translateY(${v.start}px)` }}
              >
                <Row
                  row={row}
                  bounds={active.bounds}
                  selected={row.node.span_id === selectedId}
                  onSelect={() => pickRow(row.node.span_id)}
                  onToggle={() => setOpen(row.node.span_id, !row.open)}
                />
              </div>
            );
          })}
        </div>
        {rows.length === 0 ? (
          <Text variant="sm" tone="muted">
            No spans match.
          </Text>
        ) : null}
      </div>
    </section>
  ) : null;
  const detailEl = (
    <section ref={detailRef} className={styles.detailPane} aria-label="Span details">
      {selectedNode ? (
        <SpanDetail
          key={selectedNode.span_id}
          node={selectedNode}
          nodes={active?.tree.nodes}
          onOpenSpan={openSpan}
        />
      ) : (
        <Text variant="sm" tone="muted">
          Select a span.
        </Text>
      )}
    </section>
  );

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      title="Trace"
      subtitle={
        <span className={styles.mono}>
          {`${runId} · ${itemId}`}
          {norm?.item.trace_id ? ` · trace ${norm.item.trace_id}` : ''}
        </span>
      }
      scrim="heavy"
      width={drawerWidth}
      edge={
        narrow ? null : (
          <ResizeHandle
            label="Resize the trace drawer"
            width={drawerWidth}
            min={minWidth}
            max={maxWidth}
            onWidth={setDrawerWidth}
            onReset={() => setDrawerWidth(null, true)}
          />
        )
      }
      actions={
        <>
          {norm?.item.trace_id ? <CopyAct text={norm.item.trace_id} label="Copy trace id" /> : null}
          {narrow ? null : (
            <WidthAct
              full={full}
              narrowLabel="Give the page its room back"
              onPress={() => setDrawerWidth(full ? null : maxWidth, true)}
            />
          )}
        </>
      }
    >
      <div className={styles.body} data-testid="trace-drawer">
        {query.isPending ? <TraceSkeleton narrow={narrow} /> : null}
        {query.isError ? (
          <ErrorState
            error={query.error}
            title="Couldn’t load the trace"
            notFoundMessage="No trace was recorded for this item."
            onRetry={() => void query.refetch()}
          />
        ) : null}
        {norm && active ? (
          <>
            {passCount > 1 ? (
              <div className={styles.attempts} role="group" aria-label="Passes" data-testid="trace-passes">
                {Array.from({ length: passCount }, (_, i) => i + 1).map((p) => (
                  <Chip key={p} isSelected={pass === p} onChange={() => pass !== p && onPass?.(p)}>
                    Pass {p}
                  </Chip>
                ))}
              </div>
            ) : null}
            {norm.attempts.length > 1 ? (
              <div className={styles.attempts} role="group" aria-label="Attempts">
                <Chip isSelected={attempt === 'combined'} onChange={() => setAttempt('combined')}>
                  {passCount > 1 ? 'Retries combined' : 'All attempts'}
                </Chip>
                {norm.attempts.map((a) => (
                  <Chip
                    key={attemptId(a)}
                    isSelected={attempt === attemptId(a)}
                    onChange={() => setAttempt(attemptId(a))}
                  >
                    {attemptLabel(a, norm.attempts)}
                    {['failed', 'error', 'timeout'].includes(String(a.status).toLowerCase())
                      ? ' · failed'
                      : ''}
                  </Chip>
                ))}
              </div>
            ) : null}
            <div className={styles.stats}>
              <StatStrip variant="compact" aria-label="Trace summary" items={withFactIcons(facts)} />
            </div>
            {active.tree.nodes.length === 0 ? (
              <p className={styles.empty} role="status" data-testid="trace-empty">
                Spans were not captured for this item. The run recorded a trace id, but no spans reached the
                platform.
              </p>
            ) : (
              <>
                {narrow ? (
                  <SegmentedControl<'tree' | 'detail'>
                    label="Trace view"
                    value={pane}
                    onChange={setPane}
                    options={[
                      { value: 'tree', label: 'Tree' },
                      { value: 'detail', label: 'Detail' },
                    ]}
                  />
                ) : null}
                <div className={styles.split} data-narrow={narrow || undefined}>
                  {narrow ? (
                    pane === 'tree' ? (
                      treeEl
                    ) : (
                      detailEl
                    )
                  ) : (
                    <SplitPane
                      label="Resize span tree and details"
                      storageKey="qym:trace-split"
                      defaultPct={45}
                      minPx={280}
                      maxStartPx={drawerWidth > defaultWidth + 8 ? TREE_MAX : undefined}
                      start={treeEl}
                      end={detailEl}
                    />
                  )}
                </div>
              </>
            )}
          </>
        ) : null}
      </div>
    </Drawer>
  );
}

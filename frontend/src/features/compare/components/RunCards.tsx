/**
 * Run cards (round 8, legacy parity): one box per run: identity, health, configuration. Round 18: the cards share the
 * row by count (at most four to a row, even rows); the run's one mark is the letter tile of its RunTag, the card has
 * no colour edge. A lone card (the passes of one repeat run) takes the width it has (round 7) and names the passes
 * the page compares; the baseline is one of those passes, so the run card carries no Baseline flag.
 *
 * r23 NAV (owner: "this still looks awkward", one narrow card of five): the card is the run page in small. The counts
 * are the run page's Overview counts (StatStrip compact-header, the list / check / close tiles, Errors red only above
 * zero); the facts are the run hero's Fact cells with the hero's tags, links and formatters (TaskTag,
 * DatasetVersionTag, ModelTag, UserName, formatIsoDateTime, formatDurationMs). The head is the RunTag on the left and
 * one end group on the right: status, the quiet ⋯ menu (RunCardActions) and the remove X. The cards of a row share
 * their row heights (subgrid), so the counts and the facts start level on every card.
 */
import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  Icon,
  IconButton,
  isBareRunId,
  ModelTag,
  Popover,
  RunStatusBadge,
  StatStrip,
  Tag,
  TaskTag,
  Text,
  UserName,
} from '@/ui';
import { useModelIndex } from '@/api/dashboard';
import type { RunPayload } from '@/features/run-detail/types';
import { DatasetCountTag, DatasetVersionTag } from '@/features/run-detail/components/DatasetChip';
import { Fact } from '@/features/run-detail/components/RunHero';
import { metricGridLayout, metricGridStyles } from '@/features/run-detail/lib/metricGrid';
import heroStyles from '@/features/run-detail/components/RunHero.module.css';
import {
  datasetsTitle,
  formatDurationMs,
  formatIsoDateTime,
  runEntityLinks,
} from '@/features/run-detail/lib/heroModel';
import { modelSeriesOf } from '@/features/runs-list/model';
import { useCompare } from '../CompareContext';
import { columnRunHref, runShortName } from '../lib/labels';
import { displayBases, inDisplayOrder } from '../lib/order';
import { MIN_COMPARE_RUNS } from '../lib/refs';
import { runDatasetCount } from '../lib/datasetSets';
import { differingContext, runCounts } from '../lib/runInfo';
import { RunCardActions } from './RunCardActions';
import { RunTag, useRunMark } from './RunTag';
import styles from './RunCards.module.css';
import linkStyles from './RunLink.module.css';

/** The card whose remove button takes the focus after a removal; kept in sessionStorage because the body remounts while the new set loads. */
const FOCUS_NEXT = 'compareFocusNext';
/** The most run cards on one row. */
const MAX_PER_ROW = 4;

function takeFocusNext(base: string): boolean {
  try {
    if (sessionStorage.getItem(FOCUS_NEXT) !== base) return false;
    sessionStorage.removeItem(FOCUS_NEXT);
    return true;
  } catch {
    return false;
  }
}

/** A link around a fact value when the page knows where it goes (the run hero's MetaLink, as in CompareHero). */
function MetaLink({ to, title, children }: { to: string | null; title?: string; children: ReactNode }) {
  return to ? (
    <Link className={heroStyles.metaLink} to={to} title={title} data-link="block">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

/**
 * Round 18 (owner note 1): the cards share the row by count, at most four to a row, and the rows are as even as they
 * can be (5 = 3 + 2, 6 = 3 + 3, 7 = 4 + 3), as the run page's Overview cards (RD12). A lone card spans the row.
 */
export function cardColumns(count: number): number {
  const rows = Math.max(1, Math.ceil(count / MAX_PER_ROW));
  return Math.max(1, Math.ceil(count / rows));
}

/**
 * r23 NAV (owner: "should dynamically fill spaces, and never have empty like this!"): every row of cards is filled edge
 * to edge, as the run page's Overview metric cards (RD12, metricGrid.ts). For each most-per-row step of the
 * stylesheet (4, 3, 2, 1) the cards split into the fewest, most even rows (5 = 3 + 2, 7 = 4 + 3, 5 at two = 2 + 2 + 1)
 * and a row's cards share its width: `grid` gives the tracks per step, `items[i]` the card's span per step, and
 * `alone[i]` the steps at which the card has a row to itself (it then takes the lone card's own rows).
 */
export function runGridLayout(count: number) {
  const { grid, items } = metricGridStyles(count, MAX_PER_ROW);
  const { tracks, spans } = metricGridLayout(count, MAX_PER_ROW);
  const alone = spans.map(
    (s) => s.flatMap((span, c) => (span === tracks[c] ? [String(c + 1)] : [])).join(' ') || undefined,
  );
  return { grid, items, alone };
}

export function RunCards() {
  const { model, c, baseline, cohorts, order } = useCompare();
  const payloads = new Map((c.data?.runs ?? []).map((p) => [p.run.file_path || p.run.run_id, p]));
  const cards = displayBases(model, order)
    .map((base) => {
      const idx = model.runs.findIndex((r) => r.base === base);
      const payload = payloads.get(base);
      const run = model.runs[idx];
      return payload && run
        ? { base, idx, payload, name: runShortName({ label: run.label, run: run.run }), title: run.title }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const live = cards.filter((x) =>
    ['RUNNING', 'PENDING', 'STOPPING'].includes(String(x.payload.run.status).toUpperCase()),
  ).length;
  const removable = !cohorts && model.bases.length > MIN_COMPARE_RUNS;
  // C215: every column is a pass of one repeat run
  const passMode = model.runs.some((r) => r.run.pass_only);
  const single = cards.length === 1;
  const cols = cardColumns(cards.length);
  const layout = runGridLayout(cards.length);
  // After a removal the focus moves to the next card's remove button (C-run-6); the body remounts while the
  // new set loads, so the button takes the focus when it registers.
  const remove = (base: string, at: number) => {
    const next = cards[at + 1] ?? cards[at - 1];
    try {
      if (next) sessionStorage.setItem(FOCUS_NEXT, next.base);
      else sessionStorage.removeItem(FOCUS_NEXT);
    } catch {
      /* storage blocked: focus stays where the browser puts it */
    }
    c.removeRun(base);
  };
  return (
    <div className={styles.wrap} data-testid="run-details">
      {live ? (
        <Text variant="sm" tone="muted">
          {single ? 'This run is' : `${live} run${live === 1 ? ' is' : 's are'}`} still in progress; its
          numbers are partial.
        </Text>
      ) : null}
      <ul
        className={styles.cards}
        aria-label="Runs in this comparison"
        data-part="run-grid"
        data-single={single || undefined}
        data-cols={cols}
        style={layout.grid}
      >
        {cards.map((card, at) => (
          <RunCard
            key={card.base}
            {...card}
            isBase={!passMode && !model.unpaired && baseline.base === card.base}
            passes={
              passMode
                ? inDisplayOrder(model.runs, order).flatMap(({ item: r, index: i }) =>
                    r.base === card.base
                      ? [
                          {
                            index: i,
                            name: runShortName(r),
                            title: r.title,
                            pass: r.pass,
                            isBase:
                              !model.unpaired && baseline.runIdxs.length === 1 && baseline.runIdxs[0] === i,
                          },
                        ]
                      : [],
                  )
                : null
            }
            single={single}
            gridStyle={layout.items[at]}
            alone={layout.alone[at]}
            removable={removable}
            onRemove={() => remove(card.base, at)}
            registerRemove={(el) => {
              if (el && takeFocusNext(card.base)) {
                el.focus({ preventScroll: true });
              }
            }}
          />
        ))}
      </ul>
    </div>
  );
}

type CardData = {
  base: string;
  idx: number;
  payload: RunPayload;
  name: string;
  title: string;
};

function RunCard({
  base,
  idx,
  payload,
  name,
  title,
  isBase,
  passes,
  single,
  gridStyle,
  alone,
  removable,
  onRemove,
  registerRemove,
}: CardData & {
  isBase: boolean;
  /** Pass mode: the compared passes of this run (letter, 'Pass N', the baseline flag); null for a run column. */
  passes: Array<{ index: number; name: string; title: string; isBase: boolean; pass: number | null }> | null;
  single: boolean;
  /** The card's span per most-per-row step (runGridLayout). */
  gridStyle?: CSSProperties;
  /** The steps (most per row, "1 2") at which the card has a row to itself. */
  alone?: string;
  removable: boolean;
  onRemove: () => void;
  registerRemove: (el: HTMLButtonElement | null) => void;
}) {
  const runMark = useRunMark(idx);
  // In pass mode the letters and colours belong to the passes: the run card is neutral and links to no column.
  const mark = passes ? {} : runMark;
  const run = payload.run;
  const counts = runCounts(payload);
  const status = String(run.status).toUpperCase();
  const datasets = runDatasetCount(run);
  // The run hero's facts (RunHero band 2): the same Fact cells, tags, links and formatters.
  const links = runEntityLinks(run, run.project?.slug ?? undefined);
  // round 25: the run name opens the run page (a pass name opens it on that pass)
  const href = columnRunHref(base, run.project?.slug) ?? undefined;
  const modelIndex = useModelIndex(run.project?.slug);
  const modelName = run.model_name ?? (run.config?.model as string | undefined) ?? '';
  const reasoning = !!run.trace_stats?.has_reasoning;
  const owner = run.owner?.display_name || run.owner?.email || run.owner?.id || '';
  const started = formatIsoDateTime(run.started_at ?? run.created_at);
  // The run page's Overview counts (ReportSections): list / check / close tiles; Errors is red only above zero.
  const strip = counts.executions
    ? [
        {
          key: 'executions',
          label: 'Executions',
          value: counts.executions.total,
          icon: <Icon name="list" size={12} />,
        },
        {
          key: 'succeeded',
          // r26 (S1): one word for the finished items on both pages
          label: 'Completed',
          value: counts.executions.succeeded,
          icon: <Icon name="check" size={12} />,
          tone: 'success' as const,
        },
        {
          key: 'errors',
          label: 'Errors',
          value: counts.executions.errors,
          icon: <Icon name="close" size={12} />,
          tone: counts.executions.errors > 0 ? ('danger' as const) : undefined,
        },
      ]
    : [
        { key: 'items', label: 'Items', value: counts.items, icon: <Icon name="list" size={12} /> },
        {
          key: 'completed',
          label: 'Completed',
          value: counts.completed,
          icon: <Icon name="check" size={12} />,
          tone: 'success' as const,
        },
        {
          key: 'errors',
          label: 'Errors',
          value: counts.errors,
          icon: <Icon name="close" size={12} />,
          tone: counts.errors > 0 ? ('danger' as const) : undefined,
        },
      ];
  return (
    <li
      className={styles.item}
      data-testid="run-card"
      data-part="run-card"
      data-run={base}
      data-status={status}
      data-baseline={isBase || undefined}
      data-alone={alone}
      style={gridStyle}
      {...mark}
    >
      <article className={styles.card} data-single={single || undefined}>
        <header className={styles.head}>
          <div className={styles.top}>
            {passes ? (
              <span
                className={styles.name}
                data-part="run-name"
                data-id={isBareRunId(name) || undefined}
                title={title}
              >
                {href ? (
                  <Link to={href} className={linkStyles.entityLink} data-part="run-link" data-link="name">
                    {name}
                  </Link>
                ) : (
                  name
                )}
              </span>
            ) : (
              <RunTag index={idx} name={name} title={title} baseline={isBase} href={href} bare />
            )}
            {/* status, the run's menu and the remove X: one group at the card's end, the same on every card */}
            <span className={styles.end} data-part="run-card-end">
              <span data-part="run-status">
                <RunStatusBadge status={status} label={status.charAt(0) + status.slice(1).toLowerCase()} />
              </span>
              <span className={styles.menuSlot} data-part="run-actions-slot">
                {isBase ? null : <RunCardActions run={run} name={name} />}
              </span>
              {removable ? (
                <IconButton
                  ref={registerRemove}
                  label={`Remove ${name} from the comparison`}
                  icon="close"
                  tone="reject"
                  className={styles.remove}
                  data-part="run-remove"
                  onPress={onRemove}
                />
              ) : null}
            </span>
          </div>
          {passes ? (
            <div className={styles.compared} data-part="run-compared-passes">
              <span className={styles.comparedLabel}>Compared here</span>
              <ul className={styles.passList} aria-label="Passes compared on this page">
                {passes.map((p) => (
                  <li key={p.index}>
                    <RunTag
                      index={p.index}
                      name={p.name}
                      title={p.title}
                      baseline={p.isBase}
                      href={columnRunHref(base, run.project?.slug, p.pass) ?? undefined}
                      compact
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </header>
        <div className={styles.counts}>
          <div data-part="run-stat-strip">
            <StatStrip variant="compact-header" aria-label="Run counts" items={strip} />
          </div>
          {counts.executions ? (
            <p className={styles.passes} data-part="run-passes">
              {counts.items} items × {counts.executions.passes} passes{passes ? ' (whole run)' : ''}
            </p>
          ) : null}
        </div>
        <div className={styles.factsBox}>
          <dl className={styles.facts} aria-label="Run facts" data-part="run-meta">
            <Fact label="Task">
              {run.task_name ? (
                <MetaLink to={links.task} title={`Runs of task ${run.task_name}`}>
                  <TaskTag name={run.task_name} />
                </MetaLink>
              ) : (
                '—'
              )}
            </Fact>
            {datasets > 1 ? (
              <Fact label="Datasets">
                <DatasetCountTag count={datasets} title={datasetsTitle(run.datasets ?? [])} />
              </Fact>
            ) : (
              <Fact label="Dataset">
                {run.dataset_name ? (
                  <MetaLink to={links.dataset} title={links.datasetTitle}>
                    <DatasetVersionTag
                      name={run.dataset_name}
                      version={run.dataset_version}
                      status={run.dataset_version_status}
                      aliases={run.dataset_aliases}
                    />
                  </MetaLink>
                ) : (
                  '—'
                )}
              </Fact>
            )}
            <Fact label="Model">
              {modelName ? (
                <MetaLink to={links.model} title={`Runs of model ${modelName}`}>
                  <ModelTag
                    name={modelName}
                    title={modelName}
                    series={modelSeriesOf(modelIndex, modelName, reasoning)}
                    reasoning={reasoning}
                  />
                </MetaLink>
              ) : (
                '—'
              )}
            </Fact>
            <Fact label="Owner" title={owner || undefined}>
              {owner ? (
                <MetaLink to={links.owner} title={`Runs owned by ${owner}`}>
                  <UserName id={run.owner?.id} name={run.owner?.display_name} email={run.owner?.email} />
                </MetaLink>
              ) : (
                '—'
              )}
            </Fact>
            <Fact label="Started">{started || '—'}</Fact>
            <Fact label="Runtime">
              <span className={heroStyles.mono}>{formatDurationMs(run.duration_ms)}</span>
            </Fact>
          </dl>
        </div>
      </article>
    </li>
  );
}

/** "What differs between the runs": the settings (git, config, versioning, datasets) that are not the same on every run. In the Runs head, so the cards keep their height. */
export function RunsDiff() {
  const { model, c, order } = useCompare();
  const payloads = new Map((c.data?.runs ?? []).map((p) => [p.run.file_path || p.run.run_id, p]));
  const cards = displayBases(model, order)
    .map((base) => {
      const idx = model.runs.findIndex((r) => r.base === base);
      const payload = payloads.get(base);
      const run = model.runs[idx];
      return payload && run
        ? { base, idx, payload, name: runShortName({ label: run.label, run: run.run }), title: run.title }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const diff = differingContext(cards.map((x) => x.payload.run));
  if (!diff.length) return null;
  return (
    <Popover
      label="What differs between the runs"
      placement="bottom end"
      trigger={
        <Button size="sm" variant="neutral" data-part="runs-diff-btn">
          What differs between the runs{' '}
          <Tag kind="count">
            {diff.length} setting{diff.length === 1 ? '' : 's'}
          </Tag>
        </Button>
      }
    >
      <div className={styles.diff}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Setting</th>
              {cards.map(({ base, idx, name, title }) => (
                <th scope="col" key={base}>
                  <RunTag index={idx} name={name} title={title} compact />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {diff.map((d) => (
              <tr key={`${d.group}:${d.key}`}>
                <th scope="row">
                  <span className={styles.group}>{d.group}</span> {d.key}
                </th>
                {d.values.map((v, i) => (
                  <td key={i}>{v || '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Popover>
  );
}

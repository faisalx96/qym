/**
 * Run hero (round 3 P6): three compact bands, everything about what was run visible without a click. Band 1: identity
 * (name, passes, status) and actions. Band 2: seven labelled facts. Band 3: versioning, config and metadata as chips,
 * clamped to two lines (three on a phone) with "+ N more". Nothing hides behind a chevron. Round 10: the first qym's
 * gradient top line and wash instead of a status rail; the status sits beside the name; the facts share one height.
 */
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Button,
  Card,
  Collapse,
  CopyButton,
  Icon,
  InlineNotice,
  isBareRunId,
  JsonPreview,
  KeyValueGrid,
  KeyValueTag,
  ModelTag,
  MoreTag,
  RunStatusBadge,
  Tag,
  TaskTag,
  UserName,
} from '@/ui';
import { formatAgo } from '@/lib/dates';
import { readJson, writeJson } from '@/lib/storage';
import type { LiveRunState } from '../hooks/useLiveRun';
import { useTicker } from '../hooks/useLiveRun';
import {
  formatDurationMs,
  formatIsoDateTime,
  heroTiming,
  datasetsTitle,
  headerChips,
  ingestWarning,
  isLiveStatus,
  isUnionRun,
  runEntityLinks,
  runNotice,
} from '../lib/heroModel';
import { runErrorTally } from '../lib/overviewModel';
import type { RunModel } from '../lib/runModel';
import { holdView } from '../lib/viewAnchor';
import { DatasetChip, DatasetCountTag, DatasetVersionTag, datasetChipStyles } from './DatasetChip';
import type { PassSummary, Run } from '../types';
import { RunPager } from './RunPager';
import { ChipBandSkeleton, readRunShape } from './StageSkeletons';
import { RejectNote, ReviewLog, RunHeaderActions } from './RunActions';
import { useRunPage } from '../RunContext';
import { useModelIndex } from '@/api/dashboard';
import { useOptionalProject } from '@/features/shell/ProjectContext';
import { modelSeriesOf } from '@/features/runs-list/model';
import styles from './RunHero.module.css';

export interface RunHeroProps {
  run: Run;
  model: RunModel;
  live: LiveRunState;
  passSummary: PassSummary | null;
  slug: string;
  listParam: string | null;
  /** Path of this run without the query, for the "all passes" link. */
  basePath: string;
}

/** One labelled fact of band 2 (also the compare hero's facts, round 19). Nothing when the value is empty. */
export function Fact({
  label,
  children,
  title,
}: {
  label: string;
  children: React.ReactNode;
  title?: string;
}) {
  if (children == null || children === '') return null;
  return (
    <div className={styles.fact}>
      <dt className={styles.factLabel}>{label}</dt>
      <dd className={styles.factValue} title={title}>
        {children}
      </dd>
    </div>
  );
}

function MetaLink({ to, title, children }: { to: string | null; title?: string; children: React.ReactNode }) {
  return to ? (
    <Link className={styles.metaLink} to={to} title={title} data-link="block">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

export function LiveIndicator({ live, run }: { live: LiveRunState; run: Run }) {
  const now = useTicker(live.live);
  if (!live.live || !isLiveStatus(run.status)) return null;
  return (
    <span className={styles.live} data-testid="live-indicator">
      Live · updated {live.updatedAt ? formatAgo(live.updatedAt, now) : 'just now'}
    </span>
  );
}

const MORE_KEY = 'qym:run-hero-more';

/** Band 3: the chip groups, clamped to two lines (three on compact), with an exact "+ N more". */
function ContextBand({
  groups,
  slug,
  runId,
  stopReason,
  provisional,
}: {
  groups: ReturnType<typeof headerChips>;
  slug: string;
  runId: string;
  stopReason: string;
  /** The header is the runs-list row (no config or metadata chips yet): hold the room the full chip band will take. */
  provisional?: boolean;
}) {
  const [open, setOpen] = useState(() => readJson<boolean>(MORE_KEY, false));
  const [hidden, setHidden] = useState(0);
  const flow = useRef<HTMLDivElement>(null);
  const total = groups.reduce((n, g) => n + g.chips.length, 0);
  useLayoutEffect(() => {
    const el = flow.current;
    if (!el) return undefined;
    const measure = () => {
      if (open) {
        setHidden(0);
        return;
      }
      const limit = el.clientHeight;
      const top = el.getBoundingClientRect().top;
      const chips = Array.from(el.querySelectorAll<HTMLElement>('[data-chip]'));
      let n = 0;
      chips.forEach((c) => {
        if (c.getBoundingClientRect().bottom - top > limit + 1) n++;
      });
      setHidden((prev) => (prev === n ? prev : n));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, groups]);
  // the grid or the chips above the button change height: the button stays under the pointer
  const toggle = () =>
    holdView(() =>
      setOpen((v) => {
        writeJson(MORE_KEY, !v);
        return !v;
      }),
    );
  const showButton = open || hidden > 0;
  return (
    <div
      className={styles.context}
      role="group"
      aria-label={
        groups.some((g) => g.label === 'Datasets')
          ? 'Datasets, versioning, config and metadata'
          : 'Versioning, config and metadata'
      }
      data-testid="hero-context"
    >
      <div className={styles.contextRow}>
        {open ? (
          <div className={styles.groupGrid} data-testid="hero-grid">
            {groups.map((g) => (
              <Fragment key={g.label}>
                <span className={styles.groupLabel}>{g.label}</span>
                <KeyValueGrid
                  dense
                  columns={4}
                  aria-label={g.label}
                  items={g.chips.map((c) => ({
                    key: c.key,
                    label: c.label,
                    value: c.dataset ? (
                      <DatasetChip entry={c.dataset} slug={slug} />
                    ) : c.raw !== undefined ? (
                      <JsonPreview value={c.raw} title={c.key} compact>
                        {c.text}
                      </JsonPreview>
                    ) : (
                      c.text
                    ),
                    mono: true,
                    tone: 'meta',
                  }))}
                />
              </Fragment>
            ))}
          </div>
        ) : (
          <div
            ref={flow}
            id="run-hero-chips"
            className={styles.flow}
            data-total={total}
            data-provisional={provisional ? '' : undefined}
          >
            {groups.map((g) => (
              <div key={g.label} role="list" aria-label={g.label} className={styles.group}>
                {g.chips.map((c, i) => {
                  const chip = (
                    <span role="listitem" data-chip="" className={styles.chipItem}>
                      {c.dataset ? (
                        <DatasetChip entry={c.dataset} slug={slug} />
                      ) : (
                        <KeyValueTag label={c.label} text={c.text} title={c.title}>
                          {c.raw !== undefined ? (
                            // An object or array value opens its JSON in a dialog, clamped or not (QA 2026-10-21).
                            <JsonPreview value={c.raw} title={c.key} compact>
                              {c.text}
                            </JsonPreview>
                          ) : undefined}
                        </KeyValueTag>
                      )}
                    </span>
                  );
                  return i === 0 ? (
                    <span key={c.key} className={styles.lead}>
                      <span className={styles.groupLabel} aria-hidden="true">
                        {g.label}
                      </span>
                      {chip}
                    </span>
                  ) : (
                    <span key={c.key} className={styles.chipWrap}>
                      {chip}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        )}
        {showButton ? (
          open ? (
            <Button
              variant="neutral"
              size="sm"
              className={styles.moreBtn}
              aria-expanded
              aria-controls="run-hero-more"
              onPress={toggle}
              iconEnd={<Icon name="chevron-up" size={12} />}
            >
              Show less
            </Button>
          ) : (
            <MoreTag
              count={hidden}
              chevron
              aria-expanded={false}
              aria-controls="run-hero-more"
              onPress={toggle}
            />
          )
        ) : null}
      </div>
      <Collapse open={open} id="run-hero-more">
        <dl className={styles.moreFacts}>
          <Fact label="Run ID">
            <span className={styles.mono}>{runId}</span>
          </Fact>
          <Fact label="Stop reason">{stopReason}</Fact>
        </dl>
      </Collapse>
    </div>
  );
}

export function RunHero({ run, model, live, passSummary, slug, listParam, basePath }: RunHeroProps) {
  const location = useLocation();
  const snapshot = !!useOptionalProject()?.snapshot;
  const samples = model.samples;
  const viewPass = model.viewPass;
  const pass = viewPass ? passSummary : null;
  const liveNow = live.live && isLiveStatus(run.status);
  const stopping = !pass && (live.stopRequested || !!run.stop_requested) && liveNow;
  const scopedStatus = pass?.status ?? run.status ?? 'unknown';
  const statusText = stopping ? 'STOPPING…' : String(scopedStatus).toUpperCase();
  // a stop request on a live run is still working: STOPPING (info + orbit), not the STOPPED pause figure
  const statusKey = stopping ? 'STOPPING' : String(scopedStatus).toUpperCase();
  const now = useTicker(liveNow);
  const timing = heroTiming(
    { ...run, status: liveNow ? 'RUNNING' : run.status },
    pass,
    now + live.serverOffsetMs,
  );
  const runtimeMs = timing.runtimeMs;
  const modelName = run.model_name ?? (run.config?.model as string | undefined) ?? '';
  const links = runEntityLinks(run, slug);
  const warning = ingestWarning(run);
  // memo: the band measures its chips in a layout effect keyed on the groups; a new array per render forced a layout
  const groups = useMemo(() => headerChips(run), [run]);
  const runningPass =
    !viewPass && samples > 1 && liveNow
      ? ` • pass ${Math.min((run.last_completed_pass ?? 0) + 1, samples)}/${samples}`
      : '';
  const ownerLabel = run.owner?.display_name || run.owner?.email || run.owner?.id || '';
  // C051: the model's colour is its slot in the project's model index, as on the runs list and charts.
  const modelIndex = useModelIndex(run.project?.slug);
  const reasoning = !!(pass ? pass.trace_stats : run.trace_stats)?.has_reasoning;
  const projectName = run.project?.name ?? '';
  const { reviewEventCount, summaryPending, rowsPending, payload } = useRunPage();
  // RF2 (C097): why a failed or stopped run ended, how many items had a task error, how much of the dataset it covers
  const errors = useMemo(
    () => (rowsPending || viewPass ? null : runErrorTally(model.rows, model.isRepeat, model.samples)),
    [rowsPending, viewPass, model.rows, model.isRepeat, model.samples],
  );
  const notice = viewPass
    ? null
    : runNotice(run, {
        received: payload.snapshot.rows_total ?? (rowsPending ? null : model.rows.length),
        errors,
      });
  // the summary says whether the run has review events; until it answers, ask only once it is known
  const reviewsKnown = reviewEventCount !== undefined ? reviewEventCount !== 0 : !summaryPending;

  return (
    <Card as="section" aria-label="Run summary" className={styles.hero} data-testid="run-hero">
      <div className={styles.heroBody}>
        <div className={styles.top}>
          <div className={styles.headline}>
            <h1
              className={styles.name}
              data-id={isBareRunId(run.run_name || run.run_id, run.run_id) ? '' : undefined}
              title={run.run_name || run.run_id}
            >
              {run.run_name || run.run_id}
            </h1>
            {viewPass ? (
              <Link
                className={styles.passPill}
                to={basePath}
                title={`Viewing pass ${viewPass} of ${samples}. Return to all passes.`}
                aria-label={`Pass ${viewPass} of ${samples}. Show all passes`}
              >
                Pass {viewPass}/{samples}
                <Icon name="close" size={12} />
              </Link>
            ) : samples === 1 && model.isRepeat ? (
              <Link
                className={styles.passPill}
                to={`${basePath}?pass=1`}
                title="View the remaining pass and its reviews"
              >
                Pass 1
              </Link>
            ) : samples > 1 ? (
              <Tag kind="count" title={`${samples} passes per item`}>
                ×{samples}
              </Tag>
            ) : null}
            <CopyButton text={run.run_id} label="Copy run id" />
            <span
              className={styles.status}
              title={!viewPass && run.status_reason_label ? run.status_reason_label : undefined}
            >
              <RunStatusBadge status={statusKey} label={statusText + runningPass} />
            </span>
            {viewPass ? null : <ReviewLog runId={run.run_id} enabled={reviewsKnown} />}
          </div>
          <div className={styles.right}>
            <LiveIndicator live={live} run={run} />
            {liveNow && runtimeMs != null ? (
              <span className={styles.live} data-testid="hero-runtime-live">
                Runtime <span className={styles.mono}>{formatDurationMs(runtimeMs)}</span>
              </span>
            ) : null}
            {/* An exported file (C173) has no server: no actions and no other runs to page to */}
            {snapshot ? null : (
              <>
                <RunHeaderActions run={run} slug={slug} />
                <RunPager runId={run.run_id} slug={slug} listParam={listParam} />
              </>
            )}
          </div>
        </div>
        {viewPass ? null : <RejectNote runId={run.run_id} status={run.status} enabled={reviewsKnown} />}
        {notice ? (
          <InlineNotice tone={notice.tone} lead={notice.lead} data-testid="hero-stop-reason">
            {notice.text}
            {notice.errorsLink ? (
              <>
                {' '}
                <Link to={{ search: location.search, hash: '#errors' }} data-testid="hero-see-errors">
                  See Errors
                </Link>
              </>
            ) : null}
          </InlineNotice>
        ) : null}

        {warning ? (
          <div className={styles.banner} role="status" data-testid="ingest-warning">
            <Icon name="warning" size={16} />
            <div>
              <div className={styles.bannerTitle}>Incomplete data</div>
              {warning.missing > 0 ? (
                <p className={styles.bannerBody}>
                  The evaluation reported <b>{warning.expected}</b> items, but only <b>{warning.received}</b>{' '}
                  reached the platform (<b>{warning.missing}</b> missing). The rows and metrics below cover
                  the received items only — check the eval client’s upload warnings for the rest.
                </p>
              ) : null}
              {warning.rejectedCount > 0 ? (
                <div className={styles.bannerBody} data-ingest-rejected={warning.rejectedCount}>
                  The platform rejected <b>{warning.rejectedCount}</b>{' '}
                  {warning.rejectedCount === 1 ? 'event' : 'events'} from this run, so the data{' '}
                  {warning.rejectedCount === 1 ? 'it' : 'they'} carried is missing below
                  {warning.rejected.length ? ':' : '.'}
                  {warning.rejected.length ? (
                    <ul className={styles.rejected}>
                      {warning.rejected.map((r, i) => (
                        <li key={i}>
                          <span className={styles.mono}>{r.type ?? 'event'}</span>
                          {r.item_id ? (
                            <>
                              {' '}
                              for item <span className={styles.mono}>{r.item_id}</span>
                            </>
                          ) : r.sequence != null ? (
                            <> #{r.sequence}</>
                          ) : null}
                          : {r.error ?? 'rejected'}
                        </li>
                      ))}
                      {warning.moreCount > 0 ? <li>and {warning.moreCount} more</li> : null}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {run.items_restricted && run.items_restricted_reason === 'dataset_access' ? (
          <InlineNotice
            tone="warning"
            icon="lock"
            lead="Restricted dataset."
            data-testid="restricted-dataset-banner"
          >
            This run was evaluated on a dataset you don’t have access to. Scores and latencies are shown, but
            item inputs, expected outputs, outputs, traces, and analysis are hidden.
          </InlineNotice>
        ) : run.items_restricted ? (
          <InlineNotice tone="warning" icon="info" lead="Private test set." data-testid="private-test-set">
            This run was evaluated on a private test set. Scores and latencies are shown, but item inputs,
            expected outputs, outputs, traces, and analysis are visible to admins only.
          </InlineNotice>
        ) : null}

        <dl className={styles.facts} aria-label="Run facts" data-testid="run-hero-strip">
          <Fact label="Task">
            <MetaLink to={links.task} title={`Runs of task ${run.task_name}`}>
              <TaskTag name={run.task_name} />
            </MetaLink>
          </Fact>
          {isUnionRun(run) ? (
            <Fact label="Datasets">
              {/* A router link, not a bare "#hash" anchor: the document's base would send the hash to the app root. */}
              <Link
                className={datasetChipStyles.countLink}
                to={{ search: location.search, hash: '#run-section-datasets' }}
                data-link="block"
                data-testid="hero-datasets-fact"
              >
                <DatasetCountTag count={run.dataset_count ?? 0} title={datasetsTitle(run.datasets ?? [])} />
              </Link>
            </Fact>
          ) : (
            <Fact label="Dataset">
              <MetaLink to={links.dataset} title={links.datasetTitle}>
                <DatasetVersionTag
                  name={run.dataset_name}
                  version={run.dataset_version}
                  status={run.dataset_version_status}
                  aliases={run.dataset_aliases}
                />
              </MetaLink>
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
            ) : null}
          </Fact>
          <Fact label="Owner" title={ownerLabel}>
            <MetaLink to={links.owner} title={`Runs owned by ${ownerLabel}`}>
              <UserName id={run.owner?.id} name={run.owner?.display_name} email={run.owner?.email} />
            </MetaLink>
          </Fact>
          <Fact label="Project" title={projectName}>
            <MetaLink to={links.project} title={`Runs in ${projectName}`}>
              {projectName}
            </MetaLink>
          </Fact>
          <Fact label="Started">{formatIsoDateTime(timing.startedAt)}</Fact>
          <Fact label="Runtime">
            <span data-testid="hero-runtime" className={styles.mono}>
              {runtimeMs != null ? formatDurationMs(runtimeMs) : '—'}
            </span>
          </Fact>
        </dl>
        {groups.length ? (
          <ContextBand
            groups={groups}
            slug={slug}
            runId={run.run_id}
            stopReason={viewPass ? '' : (run.status_reason_label ?? '')}
            provisional={run.provisional === true}
          />
        ) : run.provisional && readRunShape(run.project?.slug ?? slug).chips ? (
          // the runs-list row has no config or metadata: hold the band the project's runs show until the run answers
          <ChipBandSkeleton />
        ) : null}
      </div>
    </Card>
  );
}

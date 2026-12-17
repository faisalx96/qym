import { useState, type ReactNode } from 'react';
import { platformUrl } from '@/lib/runtime';
import { useSearchParamsState } from '@/lib/url-state';
import { AnalysisSpark } from '@/features/runs-list/AnalyzeAction';
import {
  Button,
  DataTable,
  Dialog,
  Disclosure,
  InlineNotice,
  LinkButton,
  NumberField,
  Select,
  SegmentedControl,
  StatusMark,
  Tag,
  Textarea,
} from '@/ui';
import { useRunPage } from '../../RunContext';
import type { Row } from '../../types';
import type { ItemData } from '../items/pane/model';
import { MetricAnalysisCards } from '../analysis/MetricAnalysisCards';
import {
  active,
  url,
  useAnalysisFeed,
  useCommitted,
  useInvestigation,
  useRefreshAnalysis,
  type Analysis,
  type Case,
  type Job,
  type Event,
} from './useInvestigation';
import s from './Investigate.module.css';

function Report({ job }: { job: Job }) {
  return job.status === 'Ready' ? (
    <LinkButton size="sm" variant="neutral" download href={platformUrl(url + '/' + job.id + '/report.xlsx')}>
      Download Excel
    </LinkButton>
  ) : null;
}
function Log({ events }: { events: Event[] }) {
  return events.length ? (
    <Disclosure title="Activity log" summary={events.length + ' events'}>
      <ol className={s.log}>
        {events.map((e, n) => (
          <li key={n}>
            <span className={s.time}>{e.elapsed}s</span>
            <div>
              <strong>{e.event.replace('qym_', '')}</strong>
              {e.args && <pre>{e.args}</pre>}
              {e.text && <pre>{e.text}</pre>}
            </div>
          </li>
        ))}
      </ol>
    </Disclosure>
  ) : null;
}
function Evidence({ entry, job }: { entry: Case; job: Job }) {
  const traces = Object.values(entry.traces ?? {}).filter((v) => typeof v === 'number' && v > 0).length;
  const probes = entry.probes ?? [];
  const count = [
    traces + ' traces',
    probes.length ? probes.length + (probes.length === 1 ? ' tool result' : ' tool results') : '',
    job.progress.seconds ? job.progress.seconds + 's' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Disclosure title="Evidence" summary={count}>
      <div className={s.stack}>
        {entry.result?.issues.map((issue, k) => (
          <div className={s.facts} key={k}>
            <strong>{issue.summary}</strong>
            <p>
              {issue.where} · {issue.why}
            </p>
            <p dir="auto">{issue.findings}</p>
            <p dir="auto">{issue.reasoning}</p>
            {issue.evidence?.length ? (
              <span className={s.muted}>Sources {issue.evidence.join(', ')}</span>
            ) : null}
          </div>
        ))}
        {probes.map((p) =>
          'tool' in p ? (
            <div className={s.facts} key={p.evidence_id}>
              <strong>
                {p.evidence_id} · {p.tool}
              </strong>
              <pre>{JSON.stringify(p.result, null, 2)}</pre>
            </div>
          ) : (
            <div className={s.facts} key={p.evidence_id}>
              <strong>{p.evidence_id} · Database check</strong>
              <pre>{p.sql}</pre>
              <div className={s.scroll}>
                <DataTable<{ cells: unknown[]; index: number }>
                  aria-label={p.evidence_id + ' result'}
                  density="compact"
                  rowKey={(row) => row.index}
                  rows={p.rows.map((cells, index) => ({ cells, index }))}
                  columns={p.columns.map((name, n) => ({
                    id: String(n),
                    header: name,
                    cell: (row: { cells: unknown[]; index: number }) => String(row.cells[n] ?? '—'),
                  }))}
                />
              </div>
            </div>
          ),
        )}
        {entry.decision && (
          <div className={s.facts}>
            <strong>Independent review</strong>
            <p dir="auto">{entry.decision.reason}</p>
          </div>
        )}
        <span className={s.muted}>
          {[
            job.progress.model,
            job.progress.reviewer_model && job.progress.reviewer_model !== job.progress.model
              ? 'Reviewed by ' + job.progress.reviewer_model
              : '',
            job.progress.profile,
            job.progress.sources,
            job.params.focus,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {entry.brief ? (
          <Disclosure title="Case brief">
            <pre>{entry.brief}</pre>
          </Disclosure>
        ) : null}
        <Log events={[...entry.events, ...(job.progress.review ?? [])]} />
      </div>
    </Disclosure>
  );
}

function Progress({ analysis: a, entry }: { analysis: Analysis; entry?: Case }) {
  const job = a.job;
  if (a.error || job?.progress.error)
    return <InlineNotice tone="danger">{a.error || job?.progress.error}</InlineNotice>;
  if (!job) return null;
  const entries = Object.values(job.progress.items);
  const done = entries.filter((e) => ['Validated', 'Reviewed'].includes(e.status)).length;
  const stage = job.position
    ? 'Queue position ' + job.position
    : job.status === 'Reviewing'
      ? 'Checking findings against the evidence'
      : entry?.status === 'Collecting evidence'
        ? 'Collecting traces'
        : entry?.status === 'Reworking'
          ? 'Rechecking the proposed cause'
          : entry?.events.at(-1)?.event === 'qym_probe'
            ? 'Checking query results'
            : entry
              ? 'Comparing failed passes with the traces'
              : done + ' of ' + entries.length + ' items analyzed';
  if (active(job))
    return (
      <div className={s.line} role="status">
        <StatusMark shape="orbit" tone="info" label={stage} />
        {!job.scope && entry ? (
          <span>Part of a run analysis</span>
        ) : (
          <Button size="sm" variant="text" loading={a.busy} onPress={() => void a.launch(true)}>
            Cancel analysis
          </Button>
        )}
      </div>
    );
  if (job.status === 'Cancelled')
    return (
      <span role="status" className={s.muted}>
        Analysis cancelled
      </span>
    );
  return null;
}

function Metric({ analysis: a }: { analysis: Analysis }) {
  return (a.state?.metrics.length ?? 0) > 1 ? (
    <Select
      label="Metric"
      width={172}
      value={a.target}
      items={(a.state?.metrics ?? []).map((m) => ({ key: m, label: m }))}
      onChange={(v) => a.setMetric(String(v))}
    />
  ) : null;
}
function Start({ analysis: a, batch = false }: { analysis: Analysis; batch?: boolean }) {
  return (
    <Button
      variant="meta"
      size="sm"
      icon={<AnalysisSpark filled={false} />}
      loading={a.busy}
      onPress={() => void a.launch()}
    >
      {batch ? 'Analyze failures' : a.job?.status === 'Ready' ? 'Analyze again' : 'Analyze item'}
    </Button>
  );
}
function Focus({ analysis: a }: { analysis: Analysis }) {
  return (
    <Textarea
      rows={1}
      label="Question for the analyst"
      value={a.focus}
      maxLength={600}
      onChange={a.setFocus}
      placeholder="Optional. What should the analysis check?"
    />
  );
}
const STATUS = { reviewed: 'Reviewed', committed: 'Not reviewed', superseded: 'Superseded' } as const;
/** What the investigator recorded with the commit results tool, with its review status. */
function CommittedResults({ itemId, job }: { itemId: string; job?: Job | null }) {
  const { runId } = useRunPage();
  const rows = useCommitted(runId, itemId, (job?.id ?? '') + (job?.status ?? '')).data ?? [];
  return rows.length ? (
    <Disclosure
      title="Committed results"
      summary={rows.length + (rows.length === 1 ? ' record' : ' records')}
    >
      <div className={s.stack}>
        {rows.map((r) => (
          <div className={s.facts} key={r.id}>
            <div className={s.line}>
              <Tag tone={r.status === 'reviewed' ? 'success' : undefined}>{STATUS[r.status]}</Tag>
              <strong>
                {r.category} · {r.subcategory}
              </strong>
            </div>
            <p dir="auto">{r.summary}</p>
            <span className={s.muted}>
              {(r.passes.length === 1 ? 'Pass ' : 'Passes ') + r.passes.join(', ')}
              {r.evidence.length ? ' · Sources ' + r.evidence.join(', ') : ''}
            </span>
          </div>
        ))}
      </div>
    </Disclosure>
  ) : null;
}
/** Managers and admins run a finished analysis again, with instructions for the investigator. */
function Rerun({ analysis: a }: { analysis: Analysis }) {
  const [open, setOpen] = useState(false);
  const job = a.job;
  if (!a.state?.manage || !job || active(job)) return null;
  const failed = !job.scope && job.progress.failed ? job.progress.failed : 0;
  return (
    <div className={s.stack}>
      {open && (
        <Textarea
          rows={2}
          label="Instructions for the investigator"
          value={a.instructions}
          maxLength={2000}
          onChange={a.setInstructions}
          placeholder="Optional. What should this run do differently?"
        />
      )}
      <div className={s.line}>
        <Button
          variant="text"
          size="sm"
          onPress={() => {
            if (open) a.setInstructions('');
            setOpen(!open);
          }}
        >
          {open ? 'Cancel' : failed ? 'Run failed items again' : 'Run again with instructions'}
        </Button>
        {open && (
          <Button variant="neutral" size="sm" loading={a.busy} onPress={() => void a.rerun()}>
            {failed ? 'Run ' + failed + (failed === 1 ? ' failed item' : ' failed items') : 'Run again'}
          </Button>
        )}
      </div>
    </div>
  );
}
function Outcome({ entry }: { entry: Case }) {
  const kept = entry.protected ?? [],
    missing = entry.unresolved ?? [];
  return (
    <>
      {entry.status === 'Failed' && (
        <InlineNotice tone="danger" lead="Analysis failed.">
          {entry.error}
        </InlineNotice>
      )}
      {kept.length > 0 && (
        <span className={s.muted}>
          Left existing records unchanged on {kept.length === 1 ? 'pass' : 'passes'} {kept.join(', ')}.
        </span>
      )}
      {missing.length > 0 && (
        <InlineNotice tone="warning">
          Insufficient evidence for {missing.length === 1 ? 'pass' : 'passes'} {missing.join(', ')}. No issue
          added for those passes.
        </InlineNotice>
      )}
    </>
  );
}

/** The existing editable issue card is the canonical presentation for each pass. */
export function ItemAnalysis({
  analysis: a,
  row,
  item,
  open,
}: {
  analysis: Analysis;
  row: Row;
  item: ItemData;
  open?: number[];
}) {
  const [picked, pick] = useState(0);
  const [focus, showFocus] = useState(false);
  const job = a.job;
  const entry = job?.params.metric === a.target ? job.progress.items[row.item_id] : undefined;
  const failed = a.state?.failed[a.target] ?? [];
  const current = failed.includes(picked) ? picked : (open?.find((n) => failed.includes(n)) ?? failed[0]);
  const pass = item.multi ? item.passes.find((p) => p.pass === current) : undefined;
  const running = active(job);
  const complete = job?.status === 'Ready' && entry;
  return (
    <div className={s.stack}>
      <div className={s.between}>
        <div className={s.line}>
          {!running && <Metric analysis={a} />}
          {item.multi && (
            <>
              <span className={s.muted}>Failed passes</span>
              <div className={s.scroll}>
                <SegmentedControl
                  label="Review failed pass"
                  value={String(current)}
                  onChange={(v) => pick(Number(v))}
                  options={failed.map((n) => ({
                    value: String(n),
                    label: String(n),
                    title: 'Review pass ' + n,
                  }))}
                />
              </div>
            </>
          )}
        </div>
        {!running && (
          <div className={s.line}>
            <Button
              variant="text"
              size="sm"
              onPress={() => {
                if (focus) a.setFocus('');
                showFocus(!focus);
              }}
            >
              {focus ? 'Close question' : 'Add a question'}
            </Button>
            <Start analysis={a} />
          </div>
        )}
      </div>
      {focus && !running && <Focus analysis={a} />}
      <Progress analysis={a} entry={entry} />
      {complete && <Outcome entry={entry} />}
      <Rerun analysis={a} />
      <div className={s.editor}>
        <MetricAnalysisCards
          row={pass?.scoped ?? row}
          pass={pass?.pass}
          frame={({ children }) => <>{children}</>}
        />
      </div>
      {entry && job && (entry.result || entry.events.length > 0) && (
        <div className={s.evidence}>
          <Evidence entry={entry} job={job} />
          <Report job={job} />
        </div>
      )}
      <CommittedResults itemId={row.item_id} job={job} />
    </div>
  );
}

function Batch({ close, metric }: { close: () => void; metric: string }) {
  const a = useInvestigation('', metric);
  const { state, job } = a;
  const running = active(job);
  const entries = Object.entries(job?.progress.items ?? {});
  const saved = entries.filter(([, c]) => c.saved?.length).length;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
      size="data"
      title="Root cause analysis"
      description="Analyze every matching item in this run. Verified findings go to the existing issue review queue. Existing issues stay unchanged."
      footer={
        <div className={s.between}>
          <div>{job && <Report job={job} />}</div>
          <div className={s.line}>
            <Button variant="neutral" onPress={close}>
              {running ? 'Continue in background' : 'Close'}
            </Button>
            {!running && a.enabled && <Start analysis={a} batch />}
          </div>
        </div>
      }
    >
      <div className={s.stack}>
        {a.loading ? (
          <StatusMark shape="orbit" tone="info" label="Loading metrics" />
        ) : !a.enabled ? (
          <InlineNotice tone="warning">
            Set a pass threshold and direction for a metric before analyzing failures.
          </InlineNotice>
        ) : (
          !running &&
          state && (
            <>
              <div className={s.line}>
                {state.metrics.length === 1 ? (
                  <span>
                    Metric <strong>{a.target}</strong>
                  </span>
                ) : (
                  <Metric analysis={a} />
                )}
                {state.samples > 1 && (
                  <NumberField
                    label="Minimum failed passes"
                    width={165}
                    minValue={1}
                    maxValue={state.samples}
                    steppers
                    value={a.min}
                    onChange={a.setMinimum}
                  />
                )}
                {state.parallel > 1 && (
                  <NumberField
                    label="Parallel workers"
                    width={138}
                    minValue={1}
                    maxValue={state.parallel}
                    steppers
                    value={a.workers}
                    onChange={a.setParallel}
                  />
                )}
              </div>
              <Focus analysis={a} />
            </>
          )
        )}
        <Progress analysis={a} />
        <Rerun analysis={a} />
        {job && entries.length > 0 && (
          <div className={s.results}>
            <div className={s.between}>
              <strong>
                {job.params.metric} · {entries.length} {entries.length === 1 ? 'item' : 'items'}
              </strong>
              <span className={s.muted}>
                {job.status === 'Ready'
                  ? saved +
                    (saved === 1 ? ' item updated' : ' items updated') +
                    (job.progress.failed ? ' · ' + job.progress.failed + ' failed' : '')
                  : job.status}
              </span>
            </div>
            {entries.map(([id, entry]) => (
              <Disclosure
                key={id}
                title={id}
                summary={
                  entry.saved?.length
                    ? entry.saved.length +
                      (entry.saved.length === 1 ? ' pass in review' : ' passes in review')
                    : entry.unresolved?.length
                      ? 'Needs evidence'
                      : entry.protected?.length
                        ? 'Existing issues kept'
                        : entry.status
                }
              >
                <div className={s.stack}>
                  <Outcome entry={entry} />
                  {entry.result?.issues.map((i, n) => (
                    <div key={n} className={s.facts}>
                      <strong>{i.summary}</strong>
                      <p>{i.why}</p>
                    </div>
                  ))}
                  {entry.brief && <Evidence entry={entry} job={job} />}
                </div>
              </Disclosure>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function AnalysisAction({ fallback, metric }: { fallback: ReactNode; metric?: string }) {
  const { runId, readOnly } = useRunPage();
  const feed = useAnalysisFeed(runId, !readOnly);
  const { replaceUrlQuery } = useSearchParamsState();
  if (!feed.data?.enabled) return <>{fallback}</>;
  return (
    <Button
      size="sm"
      variant="meta"
      icon={<AnalysisSpark filled={false} />}
      onPress={() => replaceUrlQuery({ rca: metric || 'all' })}
    >
      Analyze failures
    </Button>
  );
}

export function RunAnalysis() {
  const enabled = useRefreshAnalysis();
  const { params, replaceUrlQuery } = useSearchParamsState();
  const metric = params.get('rca');
  return enabled && metric ? <Batch metric={metric} close={() => replaceUrlQuery({ rca: null })} /> : null;
}

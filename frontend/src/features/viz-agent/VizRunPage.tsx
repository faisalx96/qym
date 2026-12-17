import { useParams } from 'react-router-dom';
import { useVizQuestions, useVizRun, vizExportUrl, vizRunActive } from '@/api/vizAgent';
import { projectPath, vizAgentPath } from '@/app/routes';
import { useDocumentTitle, fullWidth, useProjectContext } from '@/features/shell';
import { useCrumbLabel } from '@/lib/crumb-label';
import { formatElapsed, formatTableDate, toDate } from '@/lib/dates';
import { Icon, InlineNotice, LinkButton, PageHeader, StatStrip, TextLink, UserName } from '@/ui';
import { LoadError } from './components/LoadError';
import { QuestionResults } from './components/QuestionResults';
import { DatasetTag, RunProgress, RunState } from './components/RunProgress';
import { ToolTag } from './components/shared';
import { useVizFilters } from './filters';
import { times, versionLabel } from './results';
import type { RunDetail } from './types';
import { VizRouteSkeleton, VizRowsSkeleton } from './VizSkeleton';
import s from './viz.module.css';

function RunFacts({ run }: { run: RunDetail }) {
  const { slug } = useProjectContext();
  const active = vizRunActive(run.status);
  const noCharts = !active && !run.tools.length;
  const start = toDate(run.started_at);
  const end = toDate(run.finished_at);
  const duration = start && end ? formatElapsed((end.getTime() - start.getTime()) / 1000) : null;
  return (
    <div className={s.facts}>
      <StatStrip
        pairs
        variant="compact"
        aria-label="Run details"
        items={[
          {
            label: 'Environment',
            value: (
              <span className={s.words} dir="auto">
                {run.environment.name}
              </span>
            ),
          },
          {
            label: 'Questions',
            value: (
              <span className={s.row}>
                {run.questions_total} <DatasetTag dataset={run.dataset} />
              </span>
            ),
          },
          {
            label: 'Charts found',
            value: (
              <span className={s.row}>
                {run.tools.length ? (
                  run.tools.map((tool, i) => (
                    <ToolTag
                      key={tool.key}
                      tool={tool}
                      series={run.tools.length > 1 ? (i ? 2 : 1) : undefined}
                    />
                  ))
                ) : (
                  <span className={s.words}>{active ? 'None yet' : 'None'}</span>
                )}
              </span>
            ),
          },
          {
            label: 'Asked',
            value: <span className={s.words}>{run.asks === 1 ? 'Once' : times(run.asks)}</span>,
            sub: run.steady
              .filter((count) => count.total)
              .map((count) => (
                <span className={s.steady} key={count.tool}>
                  {run.tools.length > 1 &&
                    `${run.tools.find((t) => t.key === count.tool)?.name ?? count.tool} · `}
                  Same type for {count.same} of {count.total}
                </span>
              )),
          },
        ]}
      />
      <StatStrip
        pairs
        variant="compact"
        aria-label="Run settings"
        items={[
          {
            label: 'Judge model',
            value: run.judge.model || (
              <span className={s.words}>
                {!run.judge.enabled ? 'No judge' : noCharts ? 'Not used' : 'Not reported'}
              </span>
            ),
            sub: run.judge.enabled
              ? `The judge reads each chart ${times(run.judge.readings)}`
              : 'Code checks only',
          },
          {
            label: 'Started by',
            value: run.requested_by ? (
              <UserName id={run.requested_by.id} name={run.requested_by.name} wrap />
            ) : (
              'Unknown'
            ),
            sub: formatTableDate(run.started_at ?? run.requested_at),
          },
          {
            label: 'Duration',
            value: <span className={s.words}>{duration ?? (active ? 'In progress' : 'Not recorded')}</span>,
          },
          {
            label: 'Settings version',
            value: (
              <TextLink
                to={`${vizAgentPath(slug, 'settings')}?version=${run.settings_version}&run=${run.number}`}
                arrow={false}
              >
                v{run.settings_version}
              </TextLink>
            ),
          },
        ]}
      />
    </div>
  );
}

export function VizRunPage() {
  const { slug } = useProjectContext();
  const { runId = '' } = useParams();
  const { filters } = useVizFilters();
  const detail = useVizRun(slug, runId);
  const run = detail.data;
  const active = !!run && vizRunActive(run.status);
  const questions = useVizQuestions(slug, runId, filters, active);
  const title = run ? `Run ${run.number}` : 'Run';
  useDocumentTitle(`${title} · Viz agent`);
  useCrumbLabel(title);
  if (detail.isPending) return <VizRouteSkeleton />;
  if (!run) return <LoadError query={detail} />;
  const other = run.compare_with;
  const tool = run.tools.at(-1);
  const args = new URLSearchParams();
  if (other) {
    args.set('a', `${other.run_id}:${other.a}`);
    args.set('b', `${run.id}:${other.b}`);
  } else if (tool) args.set('b', `${run.id}:${tool.key}`);
  const newer = run.dataset.newer;
  const reviewed = run.people.reviewed;
  return (
    <div className={`${fullWidth} ${s.page}`}>
      <PageHeader
        title={title}
        meta={[
          ...(!active ? [<RunState status={run.status} />] : []),
          ...(run.name && run.name !== title ? [<bdi>{run.name}</bdi>] : []),
          `${reviewed} of ${run.questions_total} reviewed by people`,
          `${run.people.agree} agree with the ${run.judge.enabled ? 'judge' : 'result'}`,
        ]}
        actions={
          <>
            {!active && tool && (
              <LinkButton
                to={`${vizAgentPath(slug, 'compare')}?${args}`}
                icon={<Icon name="split" size={12} />}
              >
                {other ? `Compare with run ${other.number}` : 'Compare runs'}
              </LinkButton>
            )}
            <LinkButton
              variant="accent"
              href={vizExportUrl(slug, run.id)}
              download
              icon={<Icon name="download" size={12} />}
            >
              Export CSV
            </LinkButton>
            <LinkButton to={vizAgentPath(slug)} icon={<Icon name="chevron-left" size={12} />}>
              All runs
            </LinkButton>
          </>
        }
      />
      <div className={s.stack}>
        <LoadError query={detail} />
        {active && <RunProgress key={run.id} run={run} />}
        {run.status === 'failed' && (
          <InlineNotice tone="danger" lead="The run failed.">
            {run.error || run.status_reason?.replaceAll('_', ' ') || 'The worker did not give a reason.'}
          </InlineNotice>
        )}
        {run.status === 'stopped' && (
          <InlineNotice tone="warning">The run stopped. Results that arrived are still here.</InlineNotice>
        )}
        <RunFacts run={run} />
        {newer && (
          <InlineNotice tone="info">
            {run.dataset.name} {versionLabel(newer.version)} is newer. This run used{' '}
            {versionLabel(run.dataset.version)}.{' '}
            <TextLink to={projectPath(slug, 'datasets')}>See datasets</TextLink>
          </InlineNotice>
        )}
        <LoadError query={questions} />
        {questions.isPending ? (
          <VizRowsSkeleton />
        ) : (
          questions.data && (
            <QuestionResults
              data={questions.data}
              busy={questions.isPlaceholderData}
              runId={runId}
              judged={run.judge.enabled}
              active={active}
            />
          )
        )}
      </div>
    </div>
  );
}

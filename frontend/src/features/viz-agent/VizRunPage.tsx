import { useParams } from 'react-router-dom';
import { useVizQuestions, useVizRun, vizExportUrl, vizReportUrl, vizRunActive } from '@/api/vizAgent';
import { projectPath, vizAgentPath } from '@/app/routes';
import { Name, Person } from '@/features/performance/components/shared/Name';
import { useDocumentTitle, fullWidth, useProjectContext } from '@/features/shell';
import { useCrumbLabel } from '@/lib/crumb-label';
import { formatElapsed, formatTableDate, toDate } from '@/lib/dates';
import { DatasetTag, Icon, InlineNotice, LinkButton, PageHeader, StatStrip, TextLink } from '@/ui';
import { LoadError } from './components/LoadError';
import { QuestionResults } from './components/QuestionResults';
import { RunProgress, RunState } from './components/RunProgress';
import { ToolTag } from './components/shared';
import { useVizFilters } from './filters';
import { chartThemeLabel, times, versionLabel } from './results';
import type { RunDetail } from './types';
import { VizRouteSkeleton, VizRowsSkeleton } from './VizSkeleton';
import s from './viz.module.css';

function RunFacts({ run }: { run: RunDetail }) {
  const { slug } = useProjectContext();
  const active = vizRunActive(run.status);
  const noCharts = !active && !run.tools.length;
  const versions = new Set(
    run.drawn_with?.map(({ renderer, theme }) => `chart code ${renderer} · theme ${theme}`),
  );
  const start = toDate(run.started_at);
  const end = toDate(run.finished_at);
  const duration = start && end ? formatElapsed((end.getTime() - start.getTime()) / 1000) : null;
  return (
    <StatStrip
      pairs
      stacked
      variant="compact-header"
      aria-label="Run details"
      items={[
        {
          label: 'Environment',
          value: <Name text={run.environment.name} />,
        },
        {
          label: 'Questions',
          value: (
            <span className={s.words}>
              {run.questions_total}, asked {times(run.asks)}
            </span>
          ),
          sub: <DatasetTag name={run.dataset.name} version={run.dataset.version} truncate />,
        },
        {
          label: 'Charts found',
          value: (
            <span className={s.tools}>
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
        {
          label: 'Chart colours',
          value: <span className={s.words}>{chartThemeLabel[run.chart_theme ?? 'account']}</span>,
          sub: versions.size ? `Drawn with: ${[...versions].join(' / ')}` : undefined,
        },
        {
          label: 'Judge model',
          value: run.judge.model ? (
            <Name text={run.judge.model} />
          ) : (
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
          value: run.requested_by ? <Person {...run.requested_by} /> : '—',
          sub: (
            <>
              {formatTableDate(run.started_at ?? run.requested_at)}
              <span className={s.steady}>Duration {duration ?? (active ? 'in progress' : '—')}</span>
            </>
          ),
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
        wrap
        title={title}
        meta={[
          ...(!active ? [<RunState status={run.status} />] : []),
          ...(run.name && run.name !== title ? [<Name text={run.name} />] : []),
          `${reviewed} of ${run.questions_total} reviewed by people`,
          `${run.people.agree} agree with the ${run.judge.enabled ? 'judge' : 'result'}`,
        ].map((item, index) => (
          <span key={index} className={s.runMetaItem}>
            {item}
          </span>
        ))}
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
            <LinkButton
              variant="accent"
              href={vizReportUrl(slug, run.id)}
              download
              icon={<Icon name="download" size={12} />}
              isDisabled={active}
              disabledReason="Available when the run ends"
            >
              Download report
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
        {!active &&
          run.progress?.warnings.map((warning, i) => (
            <InlineNotice key={i} tone="warning">
              {warning}
            </InlineNotice>
          ))}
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
            <Name text={run.dataset.name} /> {versionLabel(newer.version)} is newer. This run used{' '}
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

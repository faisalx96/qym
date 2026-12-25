import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useVizHome, useVizRuns, vizRunActive, type VizRunsPage } from '@/api/vizAgent';
import { projectPath, vizAgentPath, vizRunPath } from '@/app/routes';
import { Name, Person } from '@/features/performance/components/shared/Name';
import { fullWidth, useDocumentTitle, useProjectContext } from '@/features/shell';
import { formatTableDate } from '@/lib/dates';
import { useSearchParamsState } from '@/lib/url-state';
import {
  Checkbox,
  DatasetTag,
  DataTable,
  EmptyState,
  Icon,
  LinkButton,
  PageHeader,
  SectionHeader,
  Select,
  Tag,
  TextLink,
  type Column,
} from '@/ui';
import { useRunColumns } from './components/columns';
import { LoadError } from './components/LoadError';
import { ResultBar } from './components/ResultsSummary';
import { ProgressBar, RunProgress, RunState } from './components/RunProgress';
import { ToolTag, WorkerStrip } from './components/shared';
import { pageSize } from './filters';
import { questions, resultCounts, times } from './results';
import type { RunSummary } from './types';
import { VizRouteSkeleton, VizRowsSkeleton } from './VizSkeleton';
import s from './viz.module.css';

function RunResultCell({ run }: { run: RunSummary }) {
  const active = vizRunActive(run.status);
  const counts = run.result ? resultCounts(run.result) : [];
  return (
    <div className={s.resultCell}>
      {active && <ProgressBar run={run} />}
      {run.status !== 'finished' && <RunState status={run.status} />}
      {run.status === 'failed' && <div>{run.error || run.status_reason?.replaceAll('_', ' ')}</div>}
      {active ? (
        <div>
          {run.progress.charts_total
            ? `${run.progress.charts_done} of ${run.progress.charts_total} charts done`
            : `${run.progress.questions_done} of ${run.questions_total} questions done`}
        </div>
      ) : counts.length ? (
        <>
          <ResultBar counts={counts} />
          <div className={s.counts}>
            {counts.map(({ label, key, count }) => (
              <span key={key}>
                {label} <strong>{count}</strong>
              </span>
            ))}
          </div>
        </>
      ) : (
        'No results'
      )}
    </div>
  );
}

function Started({ run }: { run: RunSummary }) {
  return (
    <div className={s.cell}>
      <div>{formatTableDate(run.started_at ?? run.requested_at)}</div>
      {run.requested_by ? <Person {...run.requested_by} /> : '—'}
    </div>
  );
}

function Charts({ run }: { run: RunSummary }) {
  return (
    <div className={s.cell}>
      {run.tools.length
        ? run.tools.map((tool, i) => (
            <div key={tool.key}>
              <ToolTag tool={tool} series={run.tools.length > 1 ? (i ? 2 : 1) : undefined} />
            </div>
          ))
        : vizRunActive(run.status)
          ? 'None yet'
          : 'None'}
    </div>
  );
}

function RunList({ data, page }: { data: VizRunsPage; page: number }) {
  const { slug } = useProjectContext();
  const { get, replaceUrlQuery } = useSearchParamsState();
  const [selected, setSelected] = useState<RunSummary[]>([]);
  const layout = useRunColumns();
  const environment = get('environment');
  const [before, after] = selected;
  const compare = new URLSearchParams();
  if (before && after) {
    compare.set('a', `${before.id}:${before.tools.at(-1)!.key}`);
    compare.set('b', `${after.id}:${after.tools.at(-1)!.key}`);
  }
  const columns: Column<RunSummary>[] = [
    {
      id: 'select',
      ...layout.select,
      hideLabel: true,
      grow: false,
      cell: (run, { card }) => {
        if (!run.tools.length || vizRunActive(run.status)) return null;
        const picked = selected.some((r) => r.id === run.id);
        return (
          <Checkbox
            aria-label={`Compare run ${run.number}`}
            isSelected={picked}
            isDisabled={!picked && selected.length === 2}
            onChange={(checked) =>
              setSelected((items) =>
                checked
                  ? [...items, run].sort((a, b) => a.number - b.number)
                  : items.filter((item) => item.id !== run.id),
              )
            }
          >
            {card && 'Compare'}
          </Checkbox>
        );
      },
    },
    {
      id: 'run',
      ...layout.run,
      cell: (run) => (
        <div className={s.cell}>
          <Link data-link="name" className={s.name} to={vizRunPath(slug, run.id)}>
            Run {run.number}
          </Link>
          {run.name && run.name !== `Run ${run.number}` && (
            <div>
              <Name text={run.name} />
            </div>
          )}
          {!layout.environment && (
            <div>
              <Name text={run.environment.name} />
            </div>
          )}
          {!layout.started && <Started run={run} />}
        </div>
      ),
    },
  ];
  if (layout.started)
    columns.push({
      id: 'started',
      ...layout.started,
      cell: (run) => <Started run={run} />,
    });
  if (layout.environment)
    columns.push({
      id: 'environment',
      ...layout.environment,
      cell: (run) => <Name text={run.environment.name} />,
    });
  columns.push({
    id: 'questions',
    ...layout.questions,
    cell: (run) => (
      <div className={s.cell}>
        <DatasetTag name={run.dataset.name} version={run.dataset.version} truncate />
        <div>
          {questions(run.questions_total)}, asked {times(run.asks)}
        </div>
        {!layout.charts && <Charts run={run} />}
      </div>
    ),
  });
  if (layout.charts)
    columns.push({
      id: 'charts',
      ...layout.charts,
      cell: (run) => <Charts run={run} />,
    });
  columns.push({
    id: 'result',
    ...layout.result,
    cell: (run) => <RunResultCell run={run} />,
  });
  if (layout.judge)
    columns.push({
      id: 'judge',
      ...layout.judge,
      cell: (run) => (
        <div className={s.cell}>
          <Judge run={run} />
        </div>
      ),
    });
  if (layout.people)
    columns.push({
      id: 'people',
      ...layout.people,
      cell: (run) => (
        <div className={s.cell}>
          {run.people.reviewed ? (
            <>
              {run.people.agree} of {run.people.reviewed} agree<div>{run.people.reviewed} reviewed</div>
            </>
          ) : (
            'Not reviewed'
          )}
        </div>
      ),
    });
  return (
    <section className={s.section}>
      <SectionHeader
        title="Runs"
        count={<Tag kind="count">{data.total}</Tag>}
        wrap
        description="Newest first. Select two runs to compare them."
      />
      <DataTable
        aria-label="Runs"
        rows={data.items}
        rowKey={(r) => r.id}
        rowHref={(r) => vizRunPath(slug, r.id)}
        columns={columns.map((col) => ({ ...col, resizable: false }))}
        responsive="cards"
        verticalAlign="first-line-center"
        fit="declared"
        densityLocked
        columnMenu={false}
        empty={<EmptyState compact title={environment ? 'No runs in this environment' : 'No runs yet'} />}
      >
        <DataTable.Toolbar
          columnsMenu={false}
          filters={
            <>
              <Select
                label="Environment"
                hideLabel
                width="min(100%, 184px)"
                renderItem={(item) => <Name text={item.label} />}
                renderValue={(item) => <Name text={item.label} />}
                value={environment || ''}
                items={[
                  { key: '', label: 'All environments' },
                  ...data.environments.map((name) => ({ key: name, label: name })),
                ]}
                onChange={(key) => replaceUrlQuery({ environment: String(key ?? ''), page: null })}
              />
              <LinkButton
                to={`${vizAgentPath(slug, 'compare')}?${compare}`}
                icon={<Icon name="split" size={12} />}
                isDisabled={!after}
                disabledReason="Select two runs first."
              >
                Compare ({selected.length} of 2)
              </LinkButton>
            </>
          }
        />
        <DataTable.Footer
          pagination={{
            total: data.total,
            page,
            pageSize,
            noun: 'runs',
            onPageChange: (next) => replaceUrlQuery({ page: next }),
          }}
        />
      </DataTable>
    </section>
  );
}

function Judge({ run }: { run: RunSummary }) {
  return run.judge.enabled ? (
    <div>
      {run.judge.model && (
        <strong>
          <Name text={run.judge.model} />
        </strong>
      )}
      <div>
        {run.judge.readings} {run.judge.readings === 1 ? 'reading' : 'readings'} per chart
      </div>
    </div>
  ) : (
    <>No judge</>
  );
}

export function VizAgentHomePage() {
  const { slug, readOnly } = useProjectContext();
  useDocumentTitle('Viz agent');
  const { get } = useSearchParamsState();
  const page = Math.max(1, Math.floor(Number(get('page')) || 1));
  const home = useVizHome(slug);
  const runs = useVizRuns(
    slug,
    { page, page_size: pageSize, environment: get('environment') },
    !!home.data?.active,
  );
  if (home.isPending) return <VizRouteSkeleton />;
  const data = home.data;
  return (
    <div className={`${fullWidth} ${s.page}`}>
      <PageHeader
        wrap
        title="Viz agent"
        description="Each run checks the charts drawn for your questions. A judge can also read the pictures."
        actions={
          data?.can.start &&
          !readOnly && (
            <LinkButton
              to={vizAgentPath(slug, 'new')}
              variant="primary"
              icon={<Icon name="plus" size={12} />}
              isDisabled={!!data.active || data.worker.state !== 'connected'}
              disabledReason={
                data.worker.state !== 'connected'
                  ? 'Connect the worker before starting a run.'
                  : 'Wait for the active run to finish.'
              }
            >
              New run
            </LinkButton>
          )
        }
      />
      <div className={s.stack}>
        <LoadError query={home} />
        {data && (
          <>
            <WorkerStrip
              worker={data.worker}
              links={
                <>
                  <TextLink to={projectPath(slug, 'datasets')}>Datasets</TextLink>
                  <TextLink to={vizAgentPath(slug, 'environments')}>Environments</TextLink>
                  <TextLink to={vizAgentPath(slug, 'settings')}>Settings</TextLink>
                </>
              }
            />
            {data.active && <RunProgress key={data.active.id} run={data.active} home />}
            <LoadError query={runs} />
          </>
        )}
        {data &&
          (runs.isPending ? <VizRowsSkeleton home /> : runs.data && <RunList data={runs.data} page={page} />)}
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useVizHome, useVizRuns, vizRunActive, type VizRunsPage } from '@/api/vizAgent';
import { projectPath, vizAgentPath, vizRunPath } from '@/app/routes';
import { fullWidth, useDocumentTitle, useMediaQuery, useProjectContext } from '@/features/shell';
import { formatTableDate } from '@/lib/dates';
import { useSearchParamsState } from '@/lib/url-state';
import {
  Checkbox,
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
import { LoadError } from './components/LoadError';
import { ResultBar } from './components/ResultsSummary';
import { DatasetTag, ProgressBar, RunProgress, RunState } from './components/RunProgress';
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
    <div className={s.cell}>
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
          {counts.map(({ label, key, count }, i) => (
            <span key={key}>
              {i ? ' · ' : ''}
              {label} <strong>{count}</strong>
            </span>
          ))}
        </>
      ) : (
        'No results'
      )}
    </div>
  );
}

function RunList({ data, page }: { data: VizRunsPage; page: number }) {
  const { slug } = useProjectContext();
  const { get, replaceUrlQuery } = useSearchParamsState();
  const [selected, setSelected] = useState<RunSummary[]>([]);
  const narrow = useMediaQuery('(min-width: 640px) and (max-width: 1199px)');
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
      header: 'Compare',
      priority: 1,
      width: 44,
      hideLabel: true,
      grow: false,
      cell: (run) => {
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
          />
        );
      },
    },
    {
      id: 'run',
      header: 'Run',
      priority: 1,
      cardTitle: true,
      width: narrow ? 96 : 132,
      cell: (run) => (
        <div className={s.cell}>
          <Link data-link="name" className={s.name} to={vizRunPath(slug, run.id)}>
            Run {run.number}
          </Link>
          {run.name && run.name !== `Run ${run.number}` && <div dir="auto">{run.name}</div>}
          {narrow && (
            <div>
              {formatTableDate(run.started_at ?? run.requested_at)}
              <div dir="auto">{run.requested_by?.name}</div>
            </div>
          )}
        </div>
      ),
    },
  ];
  if (!narrow)
    columns.push({
      id: 'started',
      header: 'Started',
      priority: 2,
      width: 78,
      cell: (run) => (
        <div className={s.cell}>
          {formatTableDate(run.started_at ?? run.requested_at)}
          <div dir="auto">{run.requested_by?.name}</div>
        </div>
      ),
    });
  columns.push(
    {
      id: 'environment',
      header: 'Environment',
      priority: 2,
      width: 100,
      cell: (run) => (
        <div className={s.cell} dir="auto">
          {run.environment.name}
        </div>
      ),
    },
    {
      id: 'questions',
      header: 'Questions',
      priority: 2,
      width: 94,
      cell: (run) => (
        <div className={s.cell}>
          <DatasetTag dataset={run.dataset} />
          <div>
            {questions(run.questions_total)}, asked {times(run.asks)}
          </div>
        </div>
      ),
    },
    {
      id: 'charts',
      header: 'Charts',
      priority: 2,
      width: 96,
      cell: (run) => (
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
          {narrow && <Judge run={run} />}
        </div>
      ),
    },
    { id: 'result', header: 'Result', priority: 2, width: 100, cell: (run) => <RunResultCell run={run} /> },
  );
  if (!narrow)
    columns.push({
      id: 'judge',
      header: 'Judge',
      priority: 2,
      width: 108,
      cell: (run) => (
        <div className={s.cell}>
          <Judge run={run} />
        </div>
      ),
    });
  columns.push({
    id: 'people',
    header: 'People',
    priority: 2,
    width: 76,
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
                wrapValue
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
          layout="spread"
          pagination={{
            total: data.total,
            page,
            pageSize,
            noun: 'runs',
            onPageChange: (next) => replaceUrlQuery({ page: next }),
          }}
          trailing="Newest first"
        />
      </DataTable>
    </section>
  );
}

function Judge({ run }: { run: RunSummary }) {
  return run.judge.enabled ? (
    <div>
      {run.judge.model && <strong>{run.judge.model}</strong>}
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
        title="Viz agent"
        meta={['Each run checks the charts drawn for your questions. A judge can also read the pictures.']}
        actions={
          <>
            <LinkButton to={vizAgentPath(slug, 'compare')} icon={<Icon name="split" size={12} />}>
              Compare runs
            </LinkButton>
            {data?.can.start && !readOnly && (
              <LinkButton
                to={vizAgentPath(slug, 'new')}
                variant="primary"
                icon={<Icon name="plus" size={12} />}
                isDisabled={!!data.active}
                disabledReason="Wait for the active run to finish."
              >
                New run
              </LinkButton>
            )}
          </>
        }
      />
      <div className={s.stack}>
        <LoadError query={home} />
        {data && (
          <>
            <div className={s.worker}>
              <WorkerStrip worker={data.worker} />
              <div className={s.row}>
                <TextLink to={projectPath(slug, 'datasets')}>Datasets</TextLink>
                <TextLink to={vizAgentPath(slug, 'environments')}>Environments</TextLink>
                <TextLink to={vizAgentPath(slug, 'settings')}>Settings</TextLink>
              </div>
            </div>
            {data.active && <RunProgress key={data.active.id} run={data.active} home />}
            <LoadError query={runs} />
          </>
        )}
      </div>
      {data && (runs.isPending ? <VizRowsSkeleton /> : runs.data && <RunList data={runs.data} page={page} />)}
    </div>
  );
}

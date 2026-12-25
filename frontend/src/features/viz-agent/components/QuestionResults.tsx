import { Link } from 'react-router-dom';
import { vizAgentPath, vizRunPath } from '@/app/routes';
import { useProjectContext } from '@/features/shell/ProjectContext';
import {
  Button,
  Chip,
  DataTable,
  EmptyState,
  SearchField,
  SectionHeader,
  Select,
  StateTag as Tag,
  Tag as CountTag,
  type Column,
} from '@/ui';
import { pageSize, useVizFilters } from '../filters';
import { chartHref, resultCounts, toolName, verdictLabel, verdictTone } from '../results';
import type {
  ComparePage,
  CompareRow,
  QuestionPage,
  QuestionRow,
  Result,
  RunResult,
  Side,
  ToolRef,
} from '../types';
import { AnswerLinks } from './AnswerLinks';
import { ResultsSummary } from './ResultsSummary';
import { useQuestionColumns } from './columns';
import { Score, StateTag } from './shared';
import s from '../viz.module.css';

export function ResultTag({
  result,
  tools,
  compare,
}: {
  result: Result;
  tools: ToolRef[];
  compare: boolean;
}) {
  return result.kind === 'single' ? (
    <StateTag state={result.state} />
  ) : (
    <Tag tone={verdictTone[result.verdict]}>{verdictLabel(result.verdict, tools, compare)}</Tag>
  );
}

export function Change({ value }: { value: number | null }) {
  if (value == null) return <>Not compared</>;
  if (value === 0) return <>No change</>;
  return (
    <span className={s.delta} data-tone={value > 0 ? 'success' : 'danger'}>
      {value > 0 ? '+' : ''}
      {value}
    </span>
  );
}

function SideCell({ side }: { side?: Side }) {
  if (side?.state === 'not_judged' && !side.types.length)
    return (
      <div className={s.cell}>
        <StateTag state={side.state} />
      </div>
    );
  if (!side || !side.asks) return <span className={s.cell}>No result yet</span>;
  return (
    <div className={s.cell}>
      <Score score={side.score} />
      <span className={s.chartType}>
        {side.types
          .map((type) => (side.asks > 1 ? `${type.label} ${type.count} of ${side.asks}` : type.label))
          .join(', ')}
      </span>
      {(side.steady === 'changed' || side.steady === 'different') && (
        <span className={s.muted}>Not steady</span>
      )}
    </div>
  );
}

type Row = QuestionRow | CompareRow;
type Props = {
  data: QuestionPage | ComparePage;
  runId?: string;
  judged: boolean;
  busy: boolean;
  active?: boolean;
};

export function QuestionResults({ data, runId, judged, busy, active }: Props) {
  const { slug } = useProjectContext();
  const { params, filters, filter, filtered, clear, replaceUrlQuery } = useVizFilters();
  const compare = 'in_both' in data;
  const totalAll = compare ? data.in_both : data.total_all;
  const result: RunResult | null = compare
    ? { kind: 'pair', a: data.a.tool, b: data.b.tool, counts: data.counts, total: data.total }
    : data.result;
  const tools = result?.kind === 'pair' ? [result.a, result.b] : result ? [result.tool] : [];
  const layout = useQuestionColumns(compare, tools.length < 2);
  const base = runId ? vizRunPath(slug, runId) : vizAgentPath(slug, 'compare');
  const href = (row: Row) =>
    `${base}/questions/${encodeURIComponent(row.key)}${params.size ? '?' + params : ''}`;
  const columns: Column<Row>[] = [
    {
      id: 'question',
      ...layout.question,
      cell: (row) => (
        <div className={s.cell}>
          <Link to={href(row)} dir="auto" title={row.question} className={s.question} data-link="name">
            {row.question}
          </Link>
          {'data_changed' in row && row.data_changed && <Tag tone="warning">Data changed</Tag>}
        </div>
      ),
    },
  ];
  tools.forEach((tool, index) => {
    const label = compare ? (index ? 'After' : 'Before') : tools.length === 1 ? 'Chart' : toolName(tool);
    columns.push({
      id: `side-${index}`,
      header: <span className={s.columnName}>{label}</span>,
      label: label.length > 12 ? `Chart ${index + 1}` : label,
      ...layout.side,
      cell: (row) => <SideCell side={'sides' in row ? row.sides[index] : index ? row.b : row.a} />,
    });
  });
  if (layout.change)
    columns.push({
      id: 'change',
      ...layout.change,
      cell: (row) => (
        <div className={s.cell}>
          <Change value={row.result.kind === 'pair' ? row.result.difference : null} />
        </div>
      ),
    });
  columns.push({
    id: 'result',
    ...layout.result,
    cell: (row) => (
      <div className={s.cell}>
        <ResultTag result={row.result} compare={compare} tools={tools} />
      </div>
    ),
  });
  if (layout.reason)
    columns.push({
      id: 'reason',
      header: active ? 'Reason' : judged ? 'Judge says' : 'Checks say',
      ...layout.reason,
      cell: (row) => (
        <div className={s.cell}>
          <span className={s.reason} dir="auto">
            {row.result.reason}
          </span>
        </div>
      ),
    });
  if (layout.people)
    columns.push({
      id: 'people',
      ...layout.people,
      cell: (row) => {
        if (!('people' in row)) return null;
        const { mine, agree, disagree } = row.people;
        return (
          <div className={s.cell}>
            {mine != null ? (
              <Tag tone={mine ? 'success' : 'danger'}>{mine ? 'Agree' : 'Disagree'}</Tag>
            ) : agree + disagree ? (
              `${agree} of ${agree + disagree} agree`
            ) : (
              'Not reviewed'
            )}
          </div>
        );
      },
    });
  if (
    layout.links &&
    !compare &&
    data.items.some((row) => chartHref(row.chat_url) || chartHref(row.trace_url))
  )
    columns.push({
      id: 'links',
      ...layout.links,
      cell: (row) => ('sides' in row ? <AnswerLinks links={row} compact /> : null),
    });
  const shownFault = data.faults.find((f) => f.key === filters.fault)?.label;
  const shownResult = result && resultCounts(result, compare).find((r) => r.key === filters.result);
  return (
    <>
      {!!result?.total && <ResultsSummary result={result} compare={compare} faults={data.faults} />}
      <section className={s.section}>
        <SectionHeader
          title="Questions"
          count={<CountTag kind="count">{totalAll}</CountTag>}
          wrap
          description={`${filters.sort ? '' : 'Worst first. '}Open a question to see the charts, marks and checks.`}
        />
        {filtered && (
          <div className={s.row}>
            <span>
              Showing {data.total} of {totalAll}
            </span>
            {filters.type && !data.types.some((type) => type.key === filters.type) && (
              <Chip isSelected onChange={() => filter('type', filters.type!)}>
                Chart type · {filters.type}
              </Chip>
            )}
            {filters.fault && (
              <Chip isSelected onChange={() => filter('fault', filters.fault!)}>
                {shownFault ?? `Fault · ${filters.fault}`}
              </Chip>
            )}
            {filters.result && (
              <Chip isSelected onChange={() => filter('result', filters.result!)}>
                {shownResult?.label ?? filters.result.replaceAll('_', ' ')}
              </Chip>
            )}
            <Button onPress={clear}>Clear filters</Button>
          </div>
        )}
        <DataTable<Row>
          aria-label="Questions"
          rows={data.items}
          rowKey={(r) => r.key}
          rowHref={href}
          columns={columns.map((col) => ({ ...col, resizable: false }))}
          columnMenu={false}
          densityLocked
          refreshing={busy}
          fit="declared"
          verticalAlign="first-line-center"
          responsive="cards"
          empty={
            <EmptyState
              compact
              title={filtered ? 'No questions match' : active ? 'Waiting for the first result' : 'No results'}
              action={filtered ? <Button onPress={clear}>Clear filters</Button> : undefined}
            />
          }
        >
          <DataTable.Toolbar
            columnsMenu={false}
            search={
              <SearchField
                label="Search questions"
                placeholder="Search questions"
                hideLabel
                width="min(100%, var(--search-width))"
                shortcut="/"
                value={filters.q ?? ''}
                onChange={(q) => replaceUrlQuery({ q, page: null })}
              />
            }
            filters={
              !compare ? (
                <Select
                  label="Reviews"
                  hideLabel
                  width={140}
                  value={filters.reviewed || 'all'}
                  items={[
                    { key: 'all', label: 'All questions' },
                    { key: 'yes', label: 'Reviewed' },
                    { key: 'no', label: 'Not reviewed' },
                  ]}
                  onChange={(value) =>
                    replaceUrlQuery({ reviewed: value === 'all' ? null : String(value), page: null })
                  }
                />
              ) : undefined
            }
            rows={
              <div className={s.row}>
                {data.types.length > 0 && <strong>Chart type</strong>}
                {data.types.map((type) => (
                  <Chip
                    key={type.key}
                    count={type.count}
                    isSelected={filters.type === type.key}
                    onChange={() => filter('type', type.key)}
                  >
                    {type.label}
                  </Chip>
                ))}
                {(!!data.not_steady || !!filters.steady) && (
                  <Chip
                    count={data.not_steady}
                    isSelected={filters.steady === 'not'}
                    onChange={() => filter('steady', 'not')}
                  >
                    Not steady
                  </Chip>
                )}
              </div>
            }
          />
          <DataTable.Footer
            pagination={{
              total: data.total,
              page: filters.page ?? 1,
              pageSize,
              noun: 'questions',
              onPageChange: (page) => replaceUrlQuery({ page }),
            }}
          />
        </DataTable>
      </section>
    </>
  );
}

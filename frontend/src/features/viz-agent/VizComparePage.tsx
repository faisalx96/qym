import { Navigate, useLocation } from 'react-router-dom';
import { useVizCompare, useVizCompareOptions } from '@/api/vizAgent';
import { vizAgentPath } from '@/app/routes';
import { Name } from '@/features/performance/components/shared/Name';
import { useDocumentTitle, fullWidth, useProjectContext } from '@/features/shell';
import { Button, EmptyState, Icon, InlineNotice, LinkButton, PageHeader, Select } from '@/ui';
import { LoadError } from './components/LoadError';
import { QuestionResults } from './components/QuestionResults';
import { clearFilters, useVizFilters } from './filters';
import { questions } from './results';
import { VizRouteSkeleton, VizRowsSkeleton } from './VizSkeleton';
import s from './viz.module.css';

export function VizComparePage() {
  const { slug } = useProjectContext();
  const { pathname } = useLocation();
  const { filters, params, replaceUrlQuery } = useVizFilters();
  const a = params.get('a') ?? '';
  const b = params.get('b') ?? '';
  const options = useVizCompareOptions(slug);
  const comparison = useVizCompare(slug, { ...filters, a, b });
  const data = comparison.data;
  useDocumentTitle('Compare runs · Viz agent');
  if (options.isPending) return <VizRouteSkeleton />;
  const choices = options.data ?? [];
  if (!a || !b) {
    // A failed run with partial results can be linked from its page but is absent from options.
    // For two tools in one run, keep the run's order (old before new).
    const pair = choices.length === 2 && choices[0]?.run_id === choices[1]?.run_id;
    const after = b || (!a && pair ? choices[1] : choices.find((o) => o.value !== a))?.value;
    const [runId, tool] = after?.split(':') ?? [];
    const before =
      a ||
      choices.find((o) => o.run_id !== runId && o.tool.key === tool)?.value ||
      choices.find((o) => o.run_id !== runId)?.value ||
      choices.find((o) => o.value !== after)?.value;
    if (before && after) {
      const selected = new URLSearchParams(params);
      selected.set('a', before);
      selected.set('b', after);
      return <Navigate replace to={`${pathname}?${selected}`} />;
    }
  }
  const items = choices.map((o) => ({
    key: o.value,
    label: `Run ${o.number} · ${o.tool.label}`,
    description: `${o.environment} · ${questions(o.questions)}`,
  }));
  for (const side of data ? [data.a, data.b] : []) {
    if (!items.some((o) => o.key === side.value))
      items.push({
        key: side.value,
        label: `Run ${side.run.number} · ${side.tool.label}`,
        description: side.run.environment.name,
      });
  }
  const select = (key: 'a' | 'b', label: string, value: string) => (
    <Select
      label={label}
      value={value || null}
      renderValue={(item) => <Name text={item.label} />}
      items={items}
      onChange={(v) => replaceUrlQuery({ ...clearFilters, [key]: String(v) })}
    />
  );
  return (
    <div className={`${fullWidth} ${s.page}`}>
      <PageHeader
        wrap
        title="Compare runs"
        description="Choose a run and chart tool for each side."
        actions={
          <LinkButton to={vizAgentPath(slug)} icon={<Icon name="chevron-left" size={12} />}>
            All runs
          </LinkButton>
        }
      />
      <div className={s.stack}>
        <LoadError query={options} />
        {options.data && (!a || !b) ? (
          <EmptyState
            title="No pair to compare yet"
            body="Finish two runs or one run with two chart tools."
          />
        ) : (
          <>
            <div className={s.pickers}>
              {select('a', 'Before', a)}
              <Button
                icon={<Icon name="swap" size={12} />}
                onPress={() => replaceUrlQuery({ a: b, b: a, page: null })}
              >
                Swap
              </Button>
              {select('b', 'After', b)}
            </div>
            {a === b ? (
              <InlineNotice tone="info">Choose a different run or tool for one side.</InlineNotice>
            ) : comparison.isPending ? (
              <VizRowsSkeleton compare />
            ) : (
              <>
                <LoadError query={comparison} />
                {data && (
                  <>
                    <InlineNotice tone="info" lead={`${questions(data.in_both)} in both runs.`}>
                      {data.only_a} only before and {data.only_b} only after.
                    </InlineNotice>
                    {data.settings_differ.length > 0 && (
                      <InlineNotice tone="warning" lead="The settings differ.">
                        {data.settings_differ.join(' ')}
                      </InlineNotice>
                    )}
                    {data.in_both === 0 ? (
                      <EmptyState
                        title="No shared questions"
                        body="Choose runs that asked some of the same questions."
                      />
                    ) : (
                      <QuestionResults
                        data={data}
                        busy={comparison.isPlaceholderData}
                        judged={data.a.run.judge.enabled || data.b.run.judge.enabled}
                      />
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

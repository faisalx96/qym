import { AnalysisAction } from '../investigation/Investigate';
/** Root cause categories across items, aggregate and auto-analyze actions (brief 04 §3h); the cards are `RootCauseCards`. */
import { useMemo, useState } from 'react';
import { useAggregateAnalysis } from '@/api/runs';
import { AnalysisSpark } from '@/features/runs-list/AnalyzeAction';
import { Button, LinkButton, Select, useToast } from '@/ui';
import { analyzerHref } from '../../lib/runActions';
import { useRunPage } from '../../RunContext';
import { messageFor } from '../items/ScoreEditor';
import styles from './Panels.module.css';
import { RootCauseCards, rootCausesOf } from './RootCauseCards';

export function RootCauseTab() {
  const { model, api, items, runId, basePath, readOnly, payload } = useRunPage();
  const toast = useToast();
  const [metric, setMetric] = useState<string>('all');
  const aggregate = useAggregateAnalysis(runId);
  const repeatAggregate = model.isRepeat && !model.viewPass;
  const rows = useMemo(() => items.map((i) => i.row), [items]);
  // Rejected issues leave the counts and the filter (C067); each card says how many it left out.
  const causes = useMemo(() => rootCausesOf(rows, metric, repeatAggregate), [rows, metric, repeatAggregate]);
  const status = payload.run.metadata?.analysis_aggregation as
    { status?: string; message?: string } | string | null | undefined;
  const statusText = typeof status === 'string' ? status : (status?.message ?? status?.status ?? '');
  const active = api.view.filters.rootCause ?? [];
  return (
    <div className={styles.stack}>
      <div className={styles.controls}>
        <Select
          label="Metric"
          items={[
            { key: 'all', label: 'All metrics' },
            ...model.metricNames.map((m) => ({ key: m, label: m })),
          ]}
          value={metric}
          onChange={(k) => k !== null && setMetric(String(k))}
          width="16ch"
        />
        {readOnly ? null : (
          <Button
            size="sm"
            variant="neutral"
            loading={aggregate.isPending}
            onPress={() =>
              aggregate.mutate(metric === 'all' ? {} : { metric }, {
                onSuccess: () => toast.show('Aggregation started', { tone: 'success' }),
                onError: (e) => toast.show(messageFor(e), { tone: 'error' }),
              })
            }
          >
            Aggregate results
          </Button>
        )}
        {readOnly ? null : (
          <AnalysisAction
            metric={(metric === 'all' ? api.selectedMetric : metric) || undefined}
            fallback={
              <LinkButton
                size="sm"
                variant="meta"
                to={analyzerHref(basePath, model.viewPass, metric === 'all' ? api.selectedMetric : metric)}
                icon={<AnalysisSpark filled={false} />}
              >
                Auto-Analyze
              </LinkButton>
            }
          />
        )}
      </div>
      {statusText ? <p className={styles.note}>Aggregation: {statusText}</p> : null}
      <RootCauseCards
        causes={causes}
        isActive={(cat) => active.some((a) => a.toLowerCase() === cat.toLowerCase())}
        onToggle={(cat) => {
          const on = active.some((a) => a.toLowerCase() === cat.toLowerCase());
          if (on) api.setFilters({ rootCause: null, rootCauseMetric: 'all' });
          else api.setFilters({ rootCause: [cat], rootCauseMetric: metric });
        }}
      />
    </div>
  );
}

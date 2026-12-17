import { ApiError } from '@/lib/http';
import { Button, Chip, EmptyState, ErrorState, InlineNotice, StaleBanner } from '@/ui';
import { useVizFilters } from '../filters';
import s from '../viz.module.css';

export function LoadError({
  query,
}: {
  query: { error: unknown; refetch: () => unknown; dataUpdatedAt: number };
}) {
  const { error, refetch, dataUpdatedAt } = query;
  const { filtered, clear, filters, filter } = useVizFilters();
  if (!error) return null;
  if (error instanceof ApiError && error.status === 404 && /viz agent is switched off/i.test(error.detail))
    return <EmptyState title="Viz agent is switched off" />;
  if (
    error instanceof ApiError &&
    error.code === 'invalid_filter' &&
    (filters.type || filters.fault || filters.result)
  )
    return (
      <div className={s.row}>
        <InlineNotice tone="warning">
          A filter in this link is unavailable. Select it to remove it.
        </InlineNotice>
        {filters.type && (
          <Chip isSelected onChange={() => filter('type', filters.type!)}>
            Chart type · {filters.type}
          </Chip>
        )}
        {filters.fault && (
          <Chip isSelected onChange={() => filter('fault', filters.fault!)}>
            Fault · {filters.fault}
          </Chip>
        )}
        {filters.result && (
          <Chip isSelected onChange={() => filter('result', filters.result!)}>
            Result · {filters.result.replaceAll('_', ' ')}
          </Chip>
        )}
        <Button onPress={clear}>Clear filters</Button>
      </div>
    );
  if (dataUpdatedAt)
    return <StaleBanner since={new Date(dataUpdatedAt)} filtersApplied onRetry={() => refetch()} />;
  return (
    <ErrorState
      error={error}
      onRetry={() => refetch()}
      action={filtered ? <Button onPress={clear}>Clear filters</Button> : undefined}
    />
  );
}

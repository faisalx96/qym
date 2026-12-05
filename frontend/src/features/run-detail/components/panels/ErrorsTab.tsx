/**
 * Errors grouped by message (brief 04 §3g). The groups and the cards are `ErrorGroups` (r18: one view, shared with the
 * compare page's Error distribution); this tab gathers the errors of the items in view and sets the page's filter.
 */
import { useMemo } from 'react';
import { EmptyState } from '@/ui';
import { collectErrors, slotOfKind, type ErrorBucket } from '../../lib/rowErrors';
import { useRunPage } from '../../RunContext';
import { ErrorGroups, groupErrors } from './ErrorGroups';

export { ErrorCard } from './ErrorGroups';

export function ErrorsTab() {
  const { items, model, api } = useRunPage();
  const repeatAggregate = model.isRepeat && !model.viewPass;
  const groups = useMemo(
    () =>
      groupErrors(
        Array.from(
          collectErrors(
            items.map((i) => i.row),
            repeatAggregate,
          ).values(),
        ),
      ),
    [items, repeatAggregate],
  );
  if (!groups.length) return <EmptyState compact title="No errors in this view" />;
  const active = api.view.filters.errors;
  const toggle = (b: ErrorBucket) => {
    const slot = slotOfKind(b.kind);
    const on = active[slot]?.label === b.label;
    const errors = { ...api.view.filters.errors };
    if (on) delete errors[slot];
    else errors[slot] = { kind: b.kind, label: b.label };
    api.setFilters({ errors });
  };
  return (
    <ErrorGroups
      groups={groups}
      isActive={(b) => active[slotOfKind(b.kind)]?.label === b.label}
      onToggle={toggle}
    />
  );
}

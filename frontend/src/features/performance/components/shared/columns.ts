import { useMediaQuery } from '@/features/shell/hooks';
import type { Column } from '@/ui';

/** Cards need the complete column set. In table mode allow for the expanded sidebar from 1024px. */
export function useTableSize() {
  const small = useMediaQuery('(min-width: 640px) and (max-width: 899px)');
  const medium = useMediaQuery('(min-width: 900px) and (max-width: 1239px)');
  const large = useMediaQuery('(min-width: 1240px) and (max-width: 1439px)');
  return small ? 'small' : medium ? 'medium' : large ? 'large' : 'full';
}

type Size = ReturnType<typeof useTableSize>;

// At 1240px the table has 1006px. By is left out so the result stays on one line; these widths take 976px
// with the 150px floor of the flexible column.
// Chat gives the rest to Questions, mixed history to Target.
const historyWidths: Record<string, number> = {
  number: 42,
  started: 98,
  test: 76,
  target: 118,
  result: 176,
  breaks: 94,
  p95: 60,
  duration: 68,
  run: 56,
  kind: 86,
  status: 150,
  length: 68,
  when: 98,
};

export function runsColumns<T>(columns: Column<T>[], size: Size) {
  if (size === 'full') return columns;
  if (size === 'large')
    return columns
      .filter(({ id }) => !['coverage', 'by'].includes(id))
      .map((column) =>
        column.flex
          ? { ...column, minWidth: 150 }
          : { ...column, width: historyWidths[column.id] ?? column.width },
      );
  return columns.filter(({ id }) => {
    if (['duration', 'by', 'length', 'coverage'].includes(id)) return false;
    if (['safe', 'breaks', 'break', 'dashboards'].includes(id)) return false;
    return size !== 'small' || !['questions', 'kind', 'p95', 'test'].includes(id);
  });
}

export function levelsColumns<T>(columns: Column<T>[], size: Size): Column<T>[] {
  const platform = columns.some((column) => column.id === 'opens');
  const visible = columns.filter(({ id }) => {
    if (size === 'full') return true;
    if (['quality', 'no-data'].includes(id)) return false;
    if (size === 'large') return true;
    if (['simple', 'medium', 'complex'].includes(id) || (platform && id === 'p50')) return false;
    return size !== 'small' || !['p50', 'first-byte', 'per-minute', 'duration', 'filter'].includes(id);
  });
  // A lone p95 doesn't have room for the group title. Keep the unit on the column instead.
  const singleTime = !platform && size === 'small' && !visible.some((column) => column.id === 'p99');
  return visible.map((column) => ({
    ...column,
    ...(singleTime && column.id === 'p95' ? { header: 'p95 (s)', group: undefined } : {}),
    priority: ['level', 'users', 'result'].includes(column.id) ? 1 : 2,
  }));
}

export function targetColumns<T>(columns: Column<T>[], size: Size) {
  return columns.filter(({ id }) => size !== 'small' || !['limits', 'last-run'].includes(id));
}

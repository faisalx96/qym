import type { VizFilters } from '@/api/vizAgent';
import { useSearchParamsState } from '@/lib/url-state';

export const pageSize = 25;
export const clearFilters = {
  type: null,
  steady: null,
  result: null,
  fault: null,
  q: null,
  reviewed: null,
  sort: null,
  page: null,
};

export function useVizFilters() {
  const { params, get, replaceUrlQuery } = useSearchParamsState();
  const page = Number(get('page', '1'));
  const filters: VizFilters = {
    type: get('type'),
    steady: get('steady'),
    result: get('result'),
    fault: get('fault'),
    q: get('q'),
    reviewed: get('reviewed'),
    sort: get('sort'),
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    page_size: pageSize,
  };
  return {
    filters,
    params,
    replaceUrlQuery,
    filter: (key: keyof VizFilters, value: string) =>
      replaceUrlQuery({ [key]: filters[key] === value ? null : value, page: null }),
    filtered: Object.keys(clearFilters).some((key) => key !== 'page' && get(key)),
    clear: () => replaceUrlQuery(clearFilters),
  };
}

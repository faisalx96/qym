/**
 * Metadata filters of the items list (A3-9, A3-10, QA1-19 to QA1-24): `meta=path:value` in the URL, repeated for
 * several values of one path, plus `meta_mode=path:any|all` for a path with two or more values. A dotted path of
 * at most three keys, at most five paths, at most twenty values per path.
 */
import { MAX_META_FILTERS, type MetaFilter, type MetaMode } from './metaFilterParse';

export * from './metaFilterParse';

/**
 * The text of a chip: `domain: finance`, `tags: billing, refund (any)` for several values, and
 * `domain: finance, legal` for several values of a scalar key with `any` (its only meaningful mode). A scalar key
 * with `all` (a hand-written URL; it matches nothing) keeps the suffix so the label says what applies.
 */
export function metaChipLabel(filter: MetaFilter): string {
  if (filter.values.length < 2) return `${filter.path}: ${filter.values[0] ?? ''}`;
  const suffix = filter.scalar && filter.mode === 'any' ? '' : ` (${filter.mode})`;
  return `${filter.path}: ${filter.values.join(', ')}${suffix}`;
}

/** Mark the filters whose key the facets list as scalar-style (not `list` or `mixed`); unknown keys stay unmarked. */
export function markScalarKeys(
  filters: MetaFilter[],
  paths: readonly { path: string; kind?: string }[] | undefined,
): MetaFilter[] {
  if (!paths) return filters;
  const scalar = new Set(paths.filter((p) => p.kind !== 'list' && p.kind !== 'mixed').map((p) => p.path));
  if (!filters.some((f) => scalar.has(f.path))) return filters;
  return filters.map((f) => (scalar.has(f.path) ? { ...f, scalar: true } : f));
}

export function canAddMetaFilter(current: readonly MetaFilter[]): boolean {
  return current.length < MAX_META_FILTERS;
}

/** Add a filter; a second filter on the same path replaces the first (one chip per path). */
export function addMetaFilter(current: readonly MetaFilter[], next: MetaFilter): MetaFilter[] {
  const without = current.filter((f) => f.path !== next.path);
  if (without.length >= MAX_META_FILTERS) return [...current];
  return [...without, next];
}

/** Remove the chip of a path (removing deletes every `meta` and the `meta_mode` of that path). */
export function removeMetaFilter(
  current: readonly MetaFilter[],
  target: Pick<MetaFilter, 'path'>,
): MetaFilter[] {
  return current.filter((f) => f.path !== target.path);
}

/** Values sorted the way the facet list shows them (count descending, then value) so one filter has one URL. */
export function orderByFacet(chosen: readonly string[], facetValues: readonly { value: string }[]): string[] {
  const rank = new Map(facetValues.map((v, i) => [v.value, i]));
  return [...chosen].sort(
    (a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a.localeCompare(b),
  );
}

/** The batch body's `meta`: a scalar for one value, `{values, mode}` for several (QA1-54). */
export function metaFiltersToObject(
  filters: readonly MetaFilter[],
): Record<string, string | { values: string[]; mode: MetaMode }> {
  return Object.fromEntries(
    filters.map((f) => [
      f.path,
      f.values.length < 2 ? (f.values[0] ?? '') : { values: f.values, mode: f.mode },
    ]),
  );
}

/** The `meta` URL parameters for a list of filters: one `path:value` per value. */
export function metaFiltersToParams(filters: readonly MetaFilter[]): string[] {
  return filters.flatMap((f) => f.values.map((v) => `${f.path}:${v}`));
}

/** The `meta_mode` URL parameters: one per path with two or more values. */
export function metaModesToParams(filters: readonly MetaFilter[]): string[] {
  return filters.filter((f) => f.values.length >= 2).map((f) => `${f.path}:${f.mode}`);
}

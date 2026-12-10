/** Reading the items list's `meta` and `meta_mode` URL values (a leaf module the route skeleton shares). */
export const MAX_META_FILTERS = 5;
export const MAX_META_VALUES = 20;
export const MAX_META_LEVELS = 3;
export const META_LIMIT_HINT = 'You can combine up to 5 metadata filters.';

/** `any` = Partial (the item has some of the values), `all` = Full match (it has every one, QD6/E1). */
export type MetaMode = 'any' | 'all';
/** The popover starts on Partial (QD1). */
export const DEFAULT_MODE: MetaMode = 'any';
/** What the API assumes when several values come without a `meta_mode` (QD1). */
export const API_DEFAULT_MODE: MetaMode = 'all';

const KEY_RE = /^[A-Za-z0-9_-]+$/;

export interface MetaFilter {
  path: string;
  /** one or more values, in the order they are written to the URL (facet order) */
  values: string[];
  /** only meaningful with two or more values */
  mode: MetaMode;
  /**
   * set by the items page once the facets say the key holds one value per item (`scalar`, or a payload without
   * `kind`): such a key only combines with `any`, so its label drops the mode suffix. Never written to the URL.
   */
  scalar?: boolean;
}

/** A dotted path of one to three keys made of letters, digits, `_` and `-`. */
export function isValidMetaPath(path: string): boolean {
  const parts = path.split('.');
  return parts.length >= 1 && parts.length <= MAX_META_LEVELS && parts.every((p) => KEY_RE.test(p));
}

/** `domain:finance` to `{path, value}`; splits on the first colon (values may hold colons). */
export function parseMetaPair(raw: string): { path: string; value: string } | null {
  const at = raw.indexOf(':');
  if (at < 0) return null;
  const path = raw.slice(0, at);
  if (!isValidMetaPath(path)) return null;
  return { path, value: raw.slice(at + 1) };
}

/** `tags:any` to its parts, or null when the path or the mode is not valid. */
export function parseMetaModePair(raw: string): { path: string; mode: MetaMode } | null {
  const at = raw.indexOf(':');
  if (at < 0) return null;
  const path = raw.slice(0, at);
  const mode = raw.slice(at + 1);
  if (!isValidMetaPath(path) || (mode !== 'any' && mode !== 'all')) return null;
  return { path, mode };
}

/**
 * The URL's raw `meta` and `meta_mode` values as filters, one per path (values of a path are merged, duplicates and
 * values past twenty dropped), at most five paths. A mode without a `meta` of its path is dropped; a bad or missing
 * mode on a path with several values means `all`, the API default (QA1-22).
 */
export function parseMetaFilters(raws: readonly string[], modes: readonly string[] = []): MetaFilter[] {
  const byPath = new Map<string, string[]>();
  for (const raw of raws) {
    const pair = parseMetaPair(raw);
    if (!pair) continue;
    const values = byPath.get(pair.path) ?? [];
    if (!values.includes(pair.value) && values.length < MAX_META_VALUES) values.push(pair.value);
    byPath.set(pair.path, values);
  }
  const modeByPath = new Map<string, MetaMode>();
  for (const raw of modes) {
    const pair = parseMetaModePair(raw);
    if (pair && byPath.has(pair.path) && !modeByPath.has(pair.path)) modeByPath.set(pair.path, pair.mode);
  }
  return [...byPath.entries()]
    .slice(0, MAX_META_FILTERS)
    .map(([path, values]) => ({ path, values, mode: modeByPath.get(path) ?? API_DEFAULT_MODE }));
}

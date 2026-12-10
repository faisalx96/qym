/** The version a dataset page shows (pure; a leaf module the route skeleton shares). */
import type { DatasetVersion } from '@/api/datasets';

/**
 * `?v=` as alias → as label → production alias → newest published → newest.
 * Versions arrive newest first.
 */
export function resolveActiveVersion(versions: DatasetVersion[], want: string | null): DatasetVersion | null {
  if (!versions.length) return null;
  if (want) {
    const byAlias = versions.find((v) => (v.aliases ?? []).includes(want));
    if (byAlias) return byAlias;
    const byLabel = versions.find((v) => v.version === want);
    if (byLabel) return byLabel;
  }
  const prod = versions.find((v) => (v.aliases ?? []).includes('production'));
  if (prod) return prod;
  const published = versions.find((v) => v.status === 'published');
  return published ?? versions[0] ?? null;
}

export function isProduction(v: DatasetVersion | null | undefined): boolean {
  return Boolean(v && (v.aliases ?? []).includes('production'));
}

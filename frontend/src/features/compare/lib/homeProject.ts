/**
 * Round 19 (app chrome parity): a comparison whose runs all belong to one project opens inside that project, so the
 * top bar reads "<project> › Runs › Compare" and the project sidebar shows, as on the run page.
 */
import { projectPath } from '@/app/routes';

/** The one project every run belongs to, or null when they differ or one has none. */
export function sharedProjectSlug(slugs: Array<string | null | undefined>): string | null {
  if (!slugs.length) return null;
  const first = slugs[0];
  if (!first) return null;
  return slugs.every((s) => s === first) ? first : null;
}

/** Where the comparison should live, or null when it is already there (or has no single project). */
export function homeCompareUrl(
  slugs: Array<string | null | undefined>,
  currentSlug: string | null | undefined,
  search: string,
  hash: string,
): string | null {
  const home = sharedProjectSlug(slugs);
  if (!home || home === currentSlug) return null;
  return `${projectPath(home, 'compare')}${search}${hash}`;
}

import { alignToElement, cancelAlign, focusSectionHeading } from '@/lib/scrollToElement';
import { prefersReducedMotion, sectionScrollTop, smoothScrollTo } from '@/lib/smoothScroll';

/**
 * The compare sections, in page order (round 19: the run page's order, Overview → Latency and traces → Categories →
 * Errors → Root cause → Items, with the compare-only Runs and Per-run averages after the hero).
 */
export type SectionKey =
  'runs' | 'averages' | 'overview' | 'trace' | 'steps' | 'categories' | 'errors' | 'root-cause' | 'items';

export const sectionDomId = (key: SectionKey) => `compare-${key}`;

/**
 * `focus`: a section link was pressed, so keyboard focus moves to the section heading too (C091). `smooth` (a nav
 * click, cv4 Y10 as the run page): an eased travel to the section, then the re-alignment while late sections settle;
 * no motion under prefers-reduced-motion.
 */
export function scrollToSection(key: SectionKey, focus = false, smooth = false): void {
  const el = document.getElementById(sectionDomId(key));
  if (!el) return;
  if (focus) focusSectionHeading(el);
  const scroller = document.getElementById('shell-content');
  cancelAlign();
  if (!smooth || !scroller || prefersReducedMotion()) {
    alignToElement(el);
    return;
  }
  void smoothScrollTo(scroller, () => sectionScrollTop(scroller, el)).then((reached) => {
    if (reached) alignToElement(el);
  });
}

/**
 * The section nav's travel (round 19, the run page's `SectionNavBar`): 'summary' is the top of the page. The promise
 * settles when a smooth travel ends, so the pressed link stays active until then (cv4 C1-1).
 */
export async function goToSection(key: SectionKey | 'summary'): Promise<void> {
  const scroller = document.getElementById('shell-content');
  cancelAlign();
  const glide = !!scroller && !prefersReducedMotion();
  if (key === 'summary') {
    if (glide) await smoothScrollTo(scroller, () => 0);
    else scroller?.scrollTo({ top: 0 });
    return;
  }
  const el = document.getElementById(sectionDomId(key));
  if (!el) return;
  focusSectionHeading(el);
  if (glide && !(await smoothScrollTo(scroller, () => sectionScrollTop(scroller, el)))) return;
  alignToElement(el);
}

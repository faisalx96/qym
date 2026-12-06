import { alignToElement, cancelAlign, focusSectionHeading } from '@/lib/scrollToElement';
import { prefersReducedMotion, sectionScrollTop, smoothScrollTo } from '@/lib/smoothScroll';

/** The Sweep sections, in page order (round 25: the Compare tab's report frame and section nav). */
export type SweepSectionKey = 'metrics' | 'by' | 'outcomes' | 'items';

export const sweepDomId = (key: SweepSectionKey) => `sweep-${key}`;

/** The section nav's travel, as the Compare tab's `goToSection`: 'summary' is the top of the page. */
export async function goToSweepSection(key: SweepSectionKey | 'summary'): Promise<void> {
  const scroller = document.getElementById('shell-content');
  cancelAlign();
  const glide = !!scroller && !prefersReducedMotion();
  if (key === 'summary') {
    if (glide) await smoothScrollTo(scroller, () => 0);
    else scroller?.scrollTo({ top: 0 });
    return;
  }
  const el = document.getElementById(sweepDomId(key));
  if (!el) return;
  focusSectionHeading(el);
  if (glide && !(await smoothScrollTo(scroller, () => sectionScrollTop(scroller, el)))) return;
  alignToElement(el);
}

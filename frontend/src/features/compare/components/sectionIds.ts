import { alignToElement, cancelAlign, focusSectionHeading } from '@/lib/scrollToElement';
import { prefersReducedMotion, sectionScrollTop, smoothScrollTo } from '@/lib/smoothScroll';
import { keepInPlace } from '@/lib/keepInPlace';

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

/** The reading line: a section whose top is above this many pixels below the scroller top is the one being read. */
const READING_LINE = 120;

/**
 * The compare section being read: the last `[data-report-section]` whose top is above the reading line, else the
 * first. A control in the sticky nav or the hero changes every section (D13-A), so it holds that section in view.
 */
function readingSection(): HTMLElement | null {
  const scroller = document.getElementById('shell-content');
  const sections = Array.from(document.querySelectorAll<HTMLElement>('[data-report-section]'));
  if (!scroller || !sections.length) return sections[0] ?? null;
  const line = scroller.getBoundingClientRect().top + READING_LINE;
  let at: HTMLElement | null = null;
  for (const section of sections) {
    if (section.getBoundingClientRect().top <= line) at = section;
  }
  return at ?? sections[0]!;
}

/** Run `change` (a view change from the nav or the hero) and keep the section being read where it is. */
export function keepReadingInPlace(change: () => void, settleMs?: number): void {
  keepInPlace(readingSection(), change, settleMs);
}

/**
 * Run `change` (an Items filter, sort or search) and keep the Items toolbar where it is: every section above Items
 * follows the Items filter (D13-A), so without the hold the toolbar moves with their new heights.
 */
export function keepItemsInPlace(change: () => void, settleMs?: number): void {
  const items = document.getElementById(sectionDomId('items'));
  keepInPlace(items?.querySelector('[data-part="items-toolbar"]') ?? items, change, settleMs);
}

/**
 * Run `change` (a toggle or a select in a section card) and keep the pressed control where it is: the focused
 * element when it is in the section `key`, else the section. The sections above follow the filter (D13-A).
 */
export function keepSectionInPlace(key: SectionKey, change: () => void): void {
  const section = document.getElementById(sectionDomId(key));
  const focused = document.activeElement;
  keepInPlace(section && focused && section.contains(focused) ? focused : section, change);
}

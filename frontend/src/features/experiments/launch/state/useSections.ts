/**
 * Section frame state: which sections are open, the settings card's search / groups, the
 * registry of focusable fields, and "click a problem" (open the section and the group, clear the
 * search, scroll with scroll-margin, focus the field, fall back to the section heading).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { scrollParentOf } from '@/lib/keepInPlace';
import type { ValidationItem } from '../model';
import { heldOnHome, stepOfItem, stepOfSection, type RevealStep } from '../wizard/steps';
import {
  sectionHeadingId,
  sectionOfItem,
  type SectionId,
  type SectionState,
  type SettingsUi,
} from '../types';

const DEFAULT_OPEN: Record<SectionId, boolean> = {
  models: true,
  settings: true,
  sweeps: true,
  evaluation: false,
  raw: false,
};

const FOCUSABLE = 'input, textarea, select, button, [tabindex]:not([tabindex="-1"])';
const RETRY_MS = 30;
const MAX_TRIES = 12;

const FLASH_MS = 1200;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Frames the element's box must hold still before the scroll, and the most frames to wait for that. */
const STILL_FRAMES = 2;
const MAX_FRAMES = 24;

/** The element is wholly in the scroller's view, above the sticky launch bar. */
function inView(el: HTMLElement): boolean {
  const scroller = scrollParentOf(el);
  if (!scroller) return false;
  const box = el.getBoundingClientRect();
  const view =
    scroller === document.scrollingElement
      ? { top: 0, bottom: window.innerHeight }
      : scroller.getBoundingClientRect();
  const bar = document.querySelector('[data-part="launch-bar"]')?.getBoundingClientRect();
  const bottom = bar && bar.top > view.top ? Math.min(view.bottom, bar.top) : view.bottom;
  return box.height > 0 && box.top >= view.top && box.bottom <= bottom;
}

/**
 * Focuses the element (or its first control), flashes an outline for 1.2s (`data-flash`, a static outline, not an
 * animation) and, unless it is already wholly in view, scrolls it to the centre (smooth unless the user prefers
 * reduced motion). The scroll waits for the element's box to hold still: a section that has just opened animates its
 * height, and a scroll aimed at a moving box lands short (or scrolls the clipped body itself).
 */
export function revealElement(el: HTMLElement): void {
  el.style.scrollMarginBlock = 'var(--space-xl)';
  const target = el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE);
  (target ?? el).focus({ preventScroll: true });
  el.setAttribute('data-flash', 'true');
  setTimeout(() => el.removeAttribute('data-flash'), FLASH_MS);
  let frames = 0;
  let still = 0;
  let last = '';
  const settle = () => {
    if (!el.isConnected) return;
    const box = el.getBoundingClientRect();
    const now = `${box.top}:${box.height}`;
    still = now === last ? still + 1 : 0;
    last = now;
    if (still < STILL_FRAMES && frames++ < MAX_FRAMES) {
      requestAnimationFrame(settle);
      return;
    }
    if (!inView(el))
      el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  };
  settle();
}

/** `reveal` brings the step that holds a field on screen (the wizard); absent in the editor page. */
export function useSections(reveal?: RevealStep) {
  const revealRef = useRef(reveal);
  useEffect(() => {
    revealRef.current = reveal;
  });
  const [open, setOpenMap] = useState<Record<SectionId, boolean>>(DEFAULT_OPEN);
  const [settingsUi, setSettingsUiState] = useState<SettingsUi>({
    search: '',
    changedOnly: false,
    groupOpen: {},
  });
  const fields = useRef(new Map<string, HTMLElement>());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => clearTimeout(t));
  }, []);

  const setOpen = useCallback(
    (id: SectionId, value: boolean) => setOpenMap((p) => (p[id] === value ? p : { ...p, [id]: value })),
    [],
  );
  const toggle = useCallback((id: SectionId) => setOpenMap((p) => ({ ...p, [id]: !p[id] })), []);
  const openSection = useCallback(
    (id: SectionId) => {
      setOpen(id, true);
      revealRef.current?.(stepOfSection(id));
    },
    [setOpen],
  );
  const setSettingsUi = useCallback(
    (updater: (ui: SettingsUi) => SettingsUi) => setSettingsUiState(updater),
    [],
  );

  const registerField = useCallback((name: string, el: HTMLElement | null) => {
    if (el) fields.current.set(name, el);
    else fields.current.delete(name);
  }, []);

  /** Focus a registered field, retrying while its section renders; falls back to a section heading. */
  const focusField = useCallback((name: string, fallback: SectionId | null = null) => {
    if (fallback) revealRef.current?.(stepOfSection(fallback));
    let tries = 0;
    const attempt = () => {
      const el = fields.current.get(name);
      if (el && el.isConnected) {
        revealElement(el);
        return;
      }
      tries += 1;
      if (tries < MAX_TRIES) {
        const t = setTimeout(attempt, RETRY_MS);
        timers.current.add(t);
        return;
      }
      const heading = fallback ? document.getElementById(sectionHeadingId(fallback)) : null;
      if (heading) revealElement(heading);
    };
    const t = setTimeout(attempt, 0);
    timers.current.add(t);
  }, []);

  const focusIssue = useCallback(
    (item: ValidationItem) => {
      const section = sectionOfItem(item);
      revealRef.current?.(stepOfItem(item), { home: heldOnHome(item) });
      if (section) {
        setOpen(section, true);
        if (section === 'settings') {
          setSettingsUiState((ui) => ({
            search: '',
            changedOnly: false,
            groupOpen: item.groupId ? { ...ui.groupOpen, [item.groupId]: true } : ui.groupOpen,
          }));
        }
      }
      focusField(item.fieldName, section);
    },
    [focusField, setOpen],
  );

  const revealStep = useCallback<RevealStep>((step, opts) => revealRef.current?.(step, opts), []);
  const sectionState: SectionState = { open, setOpen, toggle };
  return {
    sectionState,
    openSection,
    settingsUi,
    setSettingsUi,
    registerField,
    focusField,
    focusIssue,
    revealStep,
  };
}

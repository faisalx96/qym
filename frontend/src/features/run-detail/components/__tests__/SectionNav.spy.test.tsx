/**
 * The section nav's scroll-spy (shared by the run page and the compare view): the last entry (Items) is active at the
 * end of the scroller, and a pressed entry whose section cannot reach the activation line stays active until the
 * reader scrolls (r24 QA: pressing Items left the entry before it active).
 */
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atScrollEnd, SectionNavBar, spyPick } from '../SectionNav';

describe('spyPick', () => {
  const sections = [
    { id: 'a', top: -300 },
    { id: 'b', top: 20 },
    { id: 'c', top: 500 },
  ];
  it('is Summary until the nav sticks', () => {
    expect(spyPick(sections, 64, false, true)).toBe('summary');
  });
  it('is the last section whose top passed the line', () => {
    expect(spyPick(sections, 64, true, false)).toBe('b');
  });
  it('is the last section at the end of the scroller, even when its top cannot reach the line', () => {
    expect(spyPick(sections, 64, true, true)).toBe('c');
  });
});

describe('atScrollEnd', () => {
  it('is true only at the end (2 px rounding), never at the top', () => {
    expect(atScrollEnd({ scrollTop: 500, clientHeight: 800, scrollHeight: 1300 })).toBe(true);
    expect(atScrollEnd({ scrollTop: 499, clientHeight: 800, scrollHeight: 1301 })).toBe(true);
    expect(atScrollEnd({ scrollTop: 400, clientHeight: 800, scrollHeight: 1300 })).toBe(false);
    expect(atScrollEnd({ scrollTop: 0, clientHeight: 800, scrollHeight: 800 })).toBe(false);
  });
});

describe('SectionNavBar scroll-spy', () => {
  const tops: Record<string, number> = { 'sec-a': -400, 'sec-b': 300, 'sec-c': 600 };
  let shell: HTMLDivElement;
  const metrics = { scrollTop: 0, clientHeight: 800, scrollHeight: 1300 };

  beforeEach(() => {
    shell = document.createElement('div');
    shell.id = 'shell-content';
    for (const k of ['scrollTop', 'clientHeight', 'scrollHeight'] as const)
      Object.defineProperty(shell, k, { configurable: true, get: () => metrics[k] });
    for (const id of Object.keys(tops)) {
      const sec = document.createElement('section');
      sec.id = id;
      shell.appendChild(sec);
    }
    document.body.appendChild(shell);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this.tagName === 'NAV' ? 0 : (tops[this.id] ?? 0);
      const height = this.tagName === 'NAV' ? 40 : 100;
      return { top, bottom: top + height, left: 0, right: 100, width: 100, height, x: 0, y: top } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    shell.remove();
  });

  const entries = [
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta' },
    { id: 'c', label: 'Items' },
  ];
  const activeEntry = () =>
    document.querySelector('nav a[aria-current="location"]')?.getAttribute('data-section') ?? null;
  const scrollTo = (top: number) =>
    act(() => {
      metrics.scrollTop = top;
      fireEvent.scroll(shell);
    });

  function renderBar(onSection: () => Promise<void> = () => Promise.resolve()) {
    return render(
      <SectionNavBar
        entries={entries}
        label="Sections"
        identity={null}
        onSection={onSection}
        domId={(id) => `sec-${id}`}
        hash={(id) => id}
        heightVars={[]}
      />,
    );
  }

  it('marks the last entry at the end of the scroller, where its section cannot reach the line', () => {
    renderBar();
    scrollTo(300);
    expect(activeEntry()).toBe('a');
    scrollTo(500);
    expect(activeEntry()).toBe('c');
  });

  it('keeps a pressed entry active when its section cannot reach the line, until the reader scrolls', async () => {
    renderBar();
    scrollTo(500);
    const beta = document.querySelector<HTMLAnchorElement>('nav a[data-section="b"]')!;
    await act(async () => {
      fireEvent.click(beta);
      await Promise.resolve();
    });
    // the travel ended at the end of the scroller with Beta's top below the line: Beta stays the active entry
    expect(activeEntry()).toBe('b');
    // a scroll event at the same place (the travel's last frame) keeps it
    scrollTo(500);
    expect(activeEntry()).toBe('b');
    // the reader scrolls up: the spy takes over again
    scrollTo(300);
    expect(activeEntry()).toBe('a');
  });
});

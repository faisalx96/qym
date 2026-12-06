/**
 * The item pane's choices for the session: which parts are open (Input, Expected, Output, the sections). One store for
 * every pane, so the next item opens as the reader left the last one. They live in sessionStorage: a new tab starts
 * from the defaults. The layout of the texts (Expected beside the output, or over it) is a lasting choice of the reader:
 * it lives in localStorage.
 */
import { useCallback, useSyncExternalStore } from 'react';

const subs = new Set<() => void>();
const memory = new Map<string, string | null>();

type Store = 'session' | 'local';

const storeOf = (store: Store) => (store === 'local' ? window.localStorage : window.sessionStorage);

function read(key: string, store: Store = 'session'): string | null {
  if (memory.has(key)) return memory.get(key)!;
  try {
    return storeOf(store).getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null, store: Store = 'session'): void {
  memory.set(key, value);
  try {
    if (value === null) storeOf(store).removeItem(key);
    else storeOf(store).setItem(key, value);
  } catch {
    // private mode or blocked storage: the choice lasts until the page reloads
  }
  subs.forEach((f) => f());
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

/** A string choice of the session (null: the default). */
export function useSessionPref(key: string): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(subscribe, () => read(key));
  const set = useCallback((next: string | null) => write(key, next), [key]);
  return [value, set];
}

/** Whether a part of the pane is open. `fallback` is the part's default when the reader has not chosen. */
export function usePartOpen(part: string, fallback: boolean): [boolean, (open: boolean) => void] {
  const [value, set] = useSessionPref(`qym:item-pane:open:${part}`);
  const open = value === null ? fallback : value === 'open';
  const setOpen = useCallback((next: boolean) => set(next ? 'open' : 'closed'), [set]);
  return [open, setOpen];
}

/** How the pane lays out Expected and the output: side by side (the default), or each on a row of its own. */
export type TextsLayout = 'side' | 'stacked';

const TEXTS_KEY = 'qym:item-pane:texts';

/** Set the layout of Expected and the output, for every item pane (the run page and the compare page). */
export function setTextsLayout(next: TextsLayout): void {
  write(TEXTS_KEY, next === 'side' ? null : next, 'local');
}

export function useTextsLayout(): [TextsLayout, (layout: TextsLayout) => void] {
  const value = useSyncExternalStore(subscribe, () => read(TEXTS_KEY, 'local'));
  return [value === 'stacked' ? 'stacked' : 'side', setTextsLayout];
}

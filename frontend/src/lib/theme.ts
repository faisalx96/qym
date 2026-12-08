/**
 * Colour theme (dark by default, light on request). The choice lives in localStorage under
 * KEYS.theme and is applied as `data-theme` on <html>, which switches the palette in tokens.css.
 * index.html applies the stored choice before the first paint, so a light page never flashes dark.
 */
import { useSyncExternalStore } from 'react';
import { KEYS, readLocal, writeLocal } from './storage';

export type Theme = 'dark' | 'light';

const EVENT = 'qym:theme-change';

export function readTheme(): Theme {
  return readLocal(KEYS.theme) === 'light' ? 'light' : 'dark';
}

/** Put the theme on the document: data-theme for the palette, the color-scheme meta for browser-drawn parts. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  // Every colour moves at once: no control animates its own background or border to the new palette.
  root.setAttribute('data-theme-switching', '');
  root.setAttribute('data-theme', theme);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
  // Two frames: the new palette has painted before transitions come back.
  requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute('data-theme-switching')));
}

export function setTheme(theme: Theme): void {
  writeLocal(KEYS.theme, theme);
  applyTheme(theme);
  window.dispatchEvent(new Event(EVENT));
}

export function toggleTheme(): void {
  setTheme(readTheme() === 'light' ? 'dark' : 'light');
}

function subscribe(onChange: () => void): () => void {
  // Another tab changed the theme: follow it here too.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEYS.theme) return;
    applyTheme(readTheme());
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** The current theme; re-renders when it changes (here or in another tab). */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, readTheme, () => 'dark');
}

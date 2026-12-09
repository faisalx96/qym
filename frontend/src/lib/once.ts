/**
 * Run `load` once and hand every caller the same promise. Needed for dynamic imports that are started early (prefetch)
 * and again by `React.lazy`: Vite's preload helper skips a stylesheet whose `<link>` already exists without waiting for
 * it, so a second `import()` of the same chunk can resolve before its CSS has loaded and render the page unstyled.
 */
export function once<T>(load: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | null = null;
  return () => (promise ??= load());
}

/** A `once` loader that also exposes its value once it has resolved, so a caller can render it in the same frame. */
export interface Loader<T> {
  (): Promise<T>;
  /** The resolved value, or undefined while it loads (or before anyone asked for it). */
  readonly value: T | undefined;
}

/**
 * Like `once`, but a failed load is forgotten: a prefetch that failed on a flaky network does not doom the click that
 * comes later (that click starts the import again).
 */
export function loader<T>(load: () => Promise<T>): Loader<T> {
  let promise: Promise<T> | null = null;
  let value: T | undefined;
  const fn = () =>
    (promise ??= load().then(
      (v) => {
        value = v;
        return v;
      },
      (e: unknown) => {
        promise = null;
        throw e;
      },
    ));
  Object.defineProperty(fn, 'value', { get: () => value });
  return fn as Loader<T>;
}

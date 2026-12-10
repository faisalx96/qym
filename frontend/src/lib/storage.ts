/** localStorage/sessionStorage with the legacy key names, safe in private mode. */
export const KEYS = {
  sidebarCollapsed: 'qym:sidebar-collapsed',
  lastProjectSlug: 'qym:last-project-slug',
  /** The signed-in user's id, so a reload's skeleton can read that user's saved table layouts before /me answers. */
  lastUserId: 'qym:last-user-id',
  /** What the last /me looked like ({projects, admin}): the cold-load skeleton draws that many cards and tabs. */
  lastShape: 'qym:last-shape',
  me: 'qym:me',
  dataTableWidths: (storageKey: string) => `qym:data-table:widths:${storageKey}`,
  /** DataTable v2: widths, hidden, pins, order, density, collapsed groups; `scope` (the user id) separates layouts. */
  dataTableState: (storageKey: string, scope?: string) =>
    scope ? `qym:data-table:v2:${storageKey}:${scope}` : `qym:data-table:v2:${storageKey}`,
  runsPageSize: 'qym:runs:page-size',
  /** The shape of the last run page loaded in a project ({scores, boxes, chips}): a reload's run skeleton draws it. */
  runLastShape: (slug: string) => `qym:run:last-shape:${slug}`,
  /** The shape of the Charts page last loaded in a project ({scatter, tasks}): its skeleton draws the same cards. */
  chartsLastShape: (slug: string) => `qym:charts:last-shape:${slug}`,
  /** The score and context columns the runs table last loaded with, per project: its skeleton draws the same columns. */
  runsLastColumns: (slug: string) => `qym:runs:last-columns:${slug}`,
  /** How many rows a list last loaded with (lib/lastCount.ts): its skeleton draws that many, so nothing moves. */
  lastCount: (what: string, scope: string) => `qym:last-count:${what}:${scope}`,
  /** The runs table's drawn column widths ({id: px}) at its last load, per project: a first load's bones use them. */
  runsLastWidths: (slug: string) => `qym:runs:last-widths:${slug}`,
  /** A project's name at its last load: the switcher and breadcrumb show it while a reload fetches the project. */
  projectName: (slug: string) => `qym:project-name:${slug}`,
  textMode: 'qym.textMode',
  singleKeyShortcuts: 'qym:single-key-shortcuts',
  /** 'light' or 'dark' (lib/theme.ts); index.html reads the same key before the first paint. */
  theme: 'qym:theme',
} as const;

export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const raw = readLocal(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  writeLocal(key, JSON.stringify(value));
}

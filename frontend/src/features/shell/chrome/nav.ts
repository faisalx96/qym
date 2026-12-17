import type { IconName } from '@/ui';
import { performancePath, projectPath, vizAgentPath } from '@/app/routes';
import { FIRST_PAGE, docsPath } from '@/features/docs/content';

export interface NavItem {
  id: string;
  label: string;
  icon: IconName;
  to: string;
  /** Hidden for archived projects (they exist to change things). */
  hiddenWhenArchived?: boolean;
  /** Only for global admins. */
  adminOnly?: boolean;
  /** Route ids that highlight this item (shell.js parent mapping). */
  activeFor?: string[];
}

export const GLOBAL_NAV: NavItem[] = [
  { id: 'projects', label: 'Projects', icon: 'folder', to: '/' },
  // The first page itself, not /docs-guide: a redirect draws an empty frame between the click and the page.
  { id: 'docs', label: 'Docs', icon: 'book', to: docsPath(FIRST_PAGE) },
  { id: 'feedback', label: 'Feedback', icon: 'feedback', to: '/feedback' },
];

/** Docs and Feedback: the help links at the bottom of the sidebar (Projects moves to the sidebar top). */
export const HELP_NAV: NavItem[] = GLOBAL_NAV.filter((i) => i.id !== 'projects');

/** A titled group of project pages in the sidebar. */
export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

/** The project pages, in the sidebar's groups (Project settings sits apart, at the bottom). */
export function projectNavGroups(slug: string, vizEnabled = true): NavGroup[] {
  return [
    {
      id: 'overview',
      label: 'Overview',
      items: [
        { id: 'overview', label: 'Dashboard', icon: 'home', to: projectPath(slug, 'overview') },
        { id: 'charts', label: 'Charts', icon: 'chart', to: projectPath(slug, 'charts') },
      ],
    },
    {
      id: 'evaluate',
      label: 'Evaluate',
      items: [
        {
          id: 'runs',
          label: 'Runs',
          icon: 'list',
          to: projectPath(slug),
          activeFor: ['run-detail', 'compare'],
        },
        {
          id: 'experiments',
          label: 'Experiments',
          icon: 'flask',
          to: projectPath(slug, 'experiments'),
          activeFor: ['experiments-queue', 'environments'],
        },
        {
          id: 'analysis',
          label: 'Auto-analysis',
          icon: 'sparkles',
          to: projectPath(slug, 'analysis'),
          hiddenWhenArchived: true,
          activeFor: ['analyzer'],
        },
        { id: 'bookmarks', label: 'Bookmarks', icon: 'bookmark', to: projectPath(slug, 'bookmarks') },
      ],
    },
    {
      id: 'data',
      label: 'Data',
      items: [
        { id: 'datasets', label: 'Datasets', icon: 'database', to: projectPath(slug, 'datasets') },
        {
          id: 'reviews',
          label: 'Reviews',
          icon: 'review',
          to: projectPath(slug, 'reviews'),
          hiddenWhenArchived: true,
        },
        { id: 'factory', label: 'Factory', icon: 'factory', to: projectPath(slug, 'factory') },
      ],
    },
    {
      id: 'production',
      label: 'Production',
      items: [
        {
          id: 'live',
          label: 'Live',
          icon: 'clock',
          to: projectPath(slug, 'live'),
          activeFor: ['live-turns', 'live-turn', 'live-worker'],
        },
        {
          id: 'performance',
          label: 'Performance',
          icon: 'zap',
          to: performancePath(slug),
          activeFor: ['performance-new', 'performance-run', 'performance-runner', 'performance-targets'],
        },
        ...(vizEnabled
          ? [
              {
                id: 'viz-agent',
                label: 'Viz agent',
                icon: 'split' as const,
                to: vizAgentPath(slug),
                activeFor: [
                  'viz-new',
                  'viz-environments',
                  'viz-settings',
                  'viz-run',
                  'viz-question',
                  'viz-compare',
                  'viz-compare-question',
                ],
              },
            ]
          : []),
      ],
    },
  ];
}

export function projectSettingsNav(slug: string): NavItem {
  return { id: 'settings', label: 'Project settings', icon: 'settings', to: projectPath(slug, 'settings') };
}

/** Every project page in sidebar order, then Project settings (the command palette lists them flat). */
export function projectNav(slug: string, vizEnabled = true): NavItem[] {
  return [...projectNavGroups(slug, vizEnabled).flatMap((g) => g.items), projectSettingsNav(slug)];
}

export const PLATFORM_NAV: NavItem[] = [
  { id: 'admin', label: 'Admin', icon: 'shield', to: '/admin', adminOnly: true },
  { id: 'trash', label: 'Deleted runs', icon: 'trash', to: '/trash', adminOnly: true },
];

export interface RouteContext {
  /** Route id used for the active nav item and breadcrumbs. */
  page: string;
  projectSlug: string | null;
  runId: string | null;
  turnId?: string;
  /** Human label of the current page (breadcrumb tail). */
  label: string;
}

const PAGE_LABELS: Record<string, string> = {
  login: 'Sign in',
  projects: 'Projects',
  profile: 'Profile',
  admin: 'Admin',
  trash: 'Deleted runs',
  compare: 'Compare',
  reviews: 'Reviews',
  docs: 'Docs',
  feedback: 'Feedback',
  runs: 'Runs',
  overview: 'Dashboard',
  live: 'Live',
  'live-turns': 'Turns',
  'live-worker': 'Worker',
  'live-turn': 'Turn',
  performance: 'Performance',
  'performance-new': 'New run',
  'performance-run': 'Run',
  'performance-runner': 'Runner',
  'performance-targets': 'Targets',
  'viz-agent': 'Viz agent',
  'viz-new': 'New run',
  'viz-environments': 'Environments',
  'viz-settings': 'Settings',
  'viz-run': 'Run',
  'viz-question': 'Question',
  'viz-compare': 'Compare runs',
  'viz-compare-question': 'Question',
  charts: 'Charts',
  experiments: 'Experiments',
  'experiments-queue': 'Queue',
  environments: 'Environments',
  datasets: 'Datasets',
  analysis: 'Auto-analysis',
  analyzer: 'Auto-analysis',
  settings: 'Project settings',
  bookmarks: 'Bookmarks',
  factory: 'Factory',
  'run-detail': 'Run',
  'not-found': 'Not found',
};

/** Parse an app-relative pathname (no root-path prefix) into the shell's route context. */
export function parseRoute(pathname: string): RouteContext {
  const path = pathname.replace(/\/+$/, '') || '/';
  const project = /^\/projects\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (project) {
    const slug = decodeURIComponent(project[1]!);
    const rest = project[2] ?? '';
    let page = 'runs';
    let runId: string | null = null;
    let turnId: string | undefined;
    if (rest.startsWith('runs/')) {
      const tail = rest.slice(5);
      if (/\/analyzer$/.test(tail)) {
        page = 'analyzer';
        runId = decodeURIComponent(tail.replace(/\/analyzer$/, ''));
      } else {
        page = 'run-detail';
        runId = decodeURIComponent(tail);
      }
    } else if (rest.startsWith('live/turns/')) {
      page = 'live-turn';
      turnId = decodeURIComponent(rest.slice('live/turns/'.length));
    } else if (rest === 'live/turns') page = 'live-turns';
    else if (rest === 'live/worker') page = 'live-worker';
    else if (rest === 'live') page = 'live';
    else if (rest === 'performance/new') page = 'performance-new';
    else if (rest === 'performance/runner') page = 'performance-runner';
    else if (rest === 'performance/targets') page = 'performance-targets';
    else if (rest.startsWith('performance/runs/')) page = 'performance-run';
    else if (rest === 'viz-agent/new') page = 'viz-new';
    else if (rest === 'viz-agent/environments') page = 'viz-environments';
    else if (rest === 'viz-agent/settings') page = 'viz-settings';
    else if (rest === 'viz-agent/compare') page = 'viz-compare';
    else if (rest.startsWith('viz-agent/compare/questions/')) page = 'viz-compare-question';
    else if (rest.startsWith('viz-agent/runs/'))
      page = rest.includes('/questions/') ? 'viz-question' : 'viz-run';
    else if (rest === 'experiments/queue') page = 'experiments-queue';
    else if (rest.startsWith('experiments')) page = 'experiments';
    else if (rest.startsWith('environments')) page = 'environments';
    else if (rest.startsWith('datasets')) page = 'datasets';
    else if (rest) page = rest.split('/')[0]!;
    return {
      page,
      projectSlug: slug,
      runId,
      ...(turnId !== undefined ? { turnId } : {}),
      label: PAGE_LABELS[page] ?? page,
    };
  }
  if (path === '/') return { page: 'projects', projectSlug: null, runId: null, label: 'Projects' };
  const run = /^\/run\/(.+?)(\/analyzer)?$/.exec(path);
  if (run)
    return {
      page: run[2] ? 'analyzer' : 'run-detail',
      projectSlug: null,
      runId: decodeURIComponent(run[1]!),
      label: 'Run',
    };
  const head = path.split('/')[1] ?? '';
  const page = head === 'docs-guide' || head === 'docs' ? 'docs' : head || 'not-found';
  return { page, projectSlug: null, runId: null, label: PAGE_LABELS[page] ?? 'Not found' };
}

export function isNavActive(item: NavItem, page: string): boolean {
  return item.id === page || Boolean(item.activeFor?.includes(page));
}

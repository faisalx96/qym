import { Link, useLocation, useSearchParams } from 'react-router-dom';
import type { Project } from '@/api/types';
import { performancePath, projectPath, vizAgentPath } from '@/app/routes';
import { useCurrentCrumbLabel, useCurrentItemCrumbLabel } from '@/lib/crumb-label';
import { LIST_PARAM, normalizeContext } from '@/lib/runs-order';
import { Icon } from '@/ui';
import { useMediaQuery } from '../hooks';
import { ProjectSwitcher, ProjectSwitcherSkeleton } from './ProjectSwitcher';
import type { RouteContext } from './nav';
import styles from './Breadcrumbs.module.css';

/** The dataset page's tabs below its main page (Items), by their `tab=` value; `versions` is the legacy Lineage. */
const DATASET_TAB_LABELS = new Map([
  ['runs', 'Runs'],
  ['lineage', 'Lineage'],
  ['versions', 'Lineage'],
  ['access', 'Access'],
  ['settings', 'Settings'],
]);

/** The factory page's tabs below its main page (Rules), by their `tab=` value. */
const FACTORY_TAB_LABELS = new Map([
  ['categories', 'Categories'],
  ['generation', 'Generation'],
  ['access', 'Access'],
  ['settings', 'Settings'],
]);

export interface BreadcrumbsProps {
  route: RouteContext;
  project: Project | null;
  /** The URL names a project that is still loading: the switcher is a placeholder and the crumbs read as loaded. */
  projectPending?: boolean;
}

/**
 * "<project switcher> / Page" or "Runs / <run id>" or "Datasets / <dataset> / Lineage";
 * the current item carries aria-current="page".
 */
export function Breadcrumbs({ route, project, projectPending }: BreadcrumbsProps) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const pageLabel = useCurrentCrumbLabel();
  const itemLabel = useCurrentItemCrumbLabel();
  const narrow = useMediaQuery('(max-width: 639px)');
  const crumbs: { label: string; to?: string; mono?: boolean; fixed?: boolean }[] = [];
  // While the project loads, the crumbs are built from the URL slug, so they do not change when it arrives.
  const projectSlug = project?.slug ?? (projectPending ? route.projectSlug : null);
  if (projectSlug) {
    if (route.page === 'run-detail' && route.runId) {
      // The run id stays the last crumb (owner, C124). Runs goes back to the filtered list the run was opened from.
      const listContext = normalizeContext(params.get(LIST_PARAM));
      crumbs.push(
        { label: 'Runs', to: `${projectPath(projectSlug)}${listContext ? `?${listContext}` : ''}` },
        { label: route.runId, mono: true },
      );
    } else if (route.page === 'analyzer' && route.runId) {
      // C212: the way back to Runs and to the run; the run reads by its id, as on the run page (C124)
      crumbs.push(
        { label: 'Runs', to: projectPath(projectSlug) },
        { label: route.runId, to: projectPath(projectSlug, `runs/${route.runId}`), mono: true },
        { label: 'Auto-analysis' },
      );
    } else if (route.page === 'compare') {
      // Round 19: a comparison of a project's runs sits under its Runs, as a run does
      crumbs.push({ label: 'Runs', to: projectPath(projectSlug) }, { label: route.label });
    } else if (route.page === 'live-worker') {
      crumbs.push({ label: 'Live', to: projectPath(projectSlug, 'live') }, { label: 'Worker' });
    } else if (route.page === 'live-turns' || route.page === 'live-turn') {
      crumbs.push(
        { label: 'Live', to: projectPath(projectSlug, 'live') },
        { label: 'Turns', to: projectPath(projectSlug, 'live/turns') },
      );
      if (route.page === 'live-turn') crumbs.push({ label: route.turnId ?? 'Turn', mono: true });
    } else if (route.page.startsWith('viz-') && route.page !== 'viz-agent') {
      if (!narrow) crumbs.push({ label: 'Viz agent', to: vizAgentPath(projectSlug) });
      if (route.page === 'viz-question' || route.page === 'viz-compare-question') {
        if (!narrow)
          crumbs.push({
            label: route.page === 'viz-question' ? pageLabel || 'Run' : 'Compare runs',
            to: pathname.split('/questions/')[0] + (params.size ? `?${params}` : ''),
          });
        crumbs.push({ label: 'Question', fixed: true });
      } else crumbs.push({ label: route.page === 'viz-run' ? pageLabel || route.label : route.label });
    } else if (route.page.startsWith('performance-')) {
      // The run's crumb is its running number ("Run 24"), which the run page publishes once it has loaded.
      crumbs.push(
        { label: 'Performance', to: performancePath(projectSlug) },
        { label: route.page === 'performance-run' ? pageLabel || route.label : route.label },
      );
    } else if (route.page === 'experiments-queue') {
      crumbs.push({ label: 'Experiments', to: projectPath(projectSlug, 'experiments') }, { label: 'Queue' });
    } else if (route.page === 'experiments' && /\/experiments\/[^/]+$/.test(pathname)) {
      const isNew = /\/experiments\/new$/.test(pathname);
      crumbs.push(
        { label: 'Experiments', to: projectPath(projectSlug, 'experiments') },
        { label: isNew ? 'New experiment' : pageLabel || 'Experiment' },
      );
    } else if (route.page === 'environments' && /\/environments\/[^/]+/.test(pathname)) {
      const envPath = /\/environments\/([^/]+)/.exec(pathname)![1]!;
      const nested = /\/environments\/[^/]+\/./.test(pathname);
      crumbs.push(
        { label: 'Experiments', to: projectPath(projectSlug, 'experiments') },
        { label: 'Environments', to: projectPath(projectSlug, 'environments') },
        nested
          ? { label: pageLabel || 'Environment', to: projectPath(projectSlug, `environments/${envPath}`) }
          : { label: pageLabel || 'Environment' },
      );
      if (nested) crumbs.push({ label: 'Default preset' });
    } else if (route.page === 'environments') {
      crumbs.push(
        { label: 'Experiments', to: projectPath(projectSlug, 'experiments') },
        { label: 'Environments' },
      );
    } else if (route.page === 'datasets' && params.get('view') === 'deleted') {
      // C233: Datasets is a crumb, so Deleted datasets needs no in-page back link
      crumbs.push(
        { label: 'Datasets', to: projectPath(projectSlug, 'datasets') },
        { label: 'Deleted datasets' },
      );
    } else if (route.page === 'datasets' && /\/datasets\/[^/]+/.test(pathname)) {
      // Every page below a dataset (an item, a tab other than Items, the version comparison) links back to the
      // dataset's main page, at the version in view; on the main page itself the dataset is the last crumb.
      const datasetPath = pathname.replace(/\/compare$/, '');
      const item = params.get('item');
      const sub =
        pathname !== datasetPath
          ? 'Compare versions'
          : item
            ? itemLabel || item
            : DATASET_TAB_LABELS.get(params.get('tab') ?? '');
      const version = params.get('v');
      crumbs.push({ label: 'Datasets', to: projectPath(projectSlug, 'datasets') });
      if (sub) {
        crumbs.push(
          {
            label: pageLabel || 'Dataset',
            to: version ? `${datasetPath}?${new URLSearchParams({ tab: 'items', v: version })}` : datasetPath,
          },
          { label: sub },
        );
      } else crumbs.push({ label: pageLabel || 'Dataset' });
    } else if (route.page === 'factory' && /\/factory\/[^/]+/.test(pathname)) {
      // A factory's page sits under the Factory list; a tab other than Rules links back to its main page.
      const tab = FACTORY_TAB_LABELS.get(params.get('tab') ?? '');
      const factory = pageLabel || 'Dataset';
      crumbs.push({ label: 'Factory', to: projectPath(projectSlug, 'factory') });
      if (tab) crumbs.push({ label: factory, to: pathname }, { label: tab });
      else crumbs.push({ label: factory });
    } else if (route.page === 'bookmarks' && /\/bookmarks\/[^/]+/.test(pathname)) {
      crumbs.push(
        { label: 'Bookmarks', to: projectPath(projectSlug, 'bookmarks') },
        { label: pageLabel || 'Group' },
      );
    } else {
      crumbs.push({ label: route.label });
    }
  } else if (route.projectSlug) {
    // No project loaded for this slug (missing, no access, or still loading): "Projects / <slug>" (C209).
    crumbs.push({ label: route.projectSlug, mono: true });
  } else if (route.page === 'feedback' && /^\/feedback\/.+/.test(pathname)) {
    crumbs.push(
      { label: 'Feedback', to: '/feedback' },
      { label: pathname === '/feedback/new' ? 'New feedback' : pageLabel || 'Request' },
    );
  } else {
    crumbs.push({ label: route.label });
  }
  return (
    <nav className={styles.nav} aria-label="Breadcrumb">
      <ol className={styles.list}>
        {project ? (
          <li className={styles.item}>
            <ProjectSwitcher current={project} />
          </li>
        ) : projectSlug ? (
          <li className={styles.item}>
            <ProjectSwitcherSkeleton slug={projectSlug} />
          </li>
        ) : route.page !== 'projects' ? (
          <li className={styles.item}>
            <Link to="/" className={styles.link}>
              Projects
            </Link>
          </li>
        ) : null}
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${c.label}-${i}`} className={styles.item} data-fixed={c.fixed ? '' : undefined}>
              <Icon name="chevron-right" size={12} className={styles.sep} />
              {c.to && !last ? (
                <Link to={c.to} className={styles.link} data-mono={c.mono ? '' : undefined} dir="auto">
                  {c.label}
                </Link>
              ) : (
                <span
                  className={styles.current}
                  aria-current={last ? 'page' : undefined}
                  data-mono={c.mono ? '' : undefined}
                  dir="auto"
                >
                  {c.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

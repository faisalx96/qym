import { createBrowserRouter, Navigate, Outlet, type RouteObject } from 'react-router-dom';
import { crossfadePageChanges } from '@/lib/crossfade';
import { appBase, isDev } from '@/lib/runtime';
import { ROUTES } from './routes';
import { AppShell } from '@/features/shell/AppShell';
import { RequireAuth } from '@/features/shell/RequireAuth';
import { ProjectLayout } from '@/features/shell/ProjectLayout';
import { ProjectsPage } from '@/features/shell/projects/ProjectsPage';
import { LegacyRunRedirect } from '@/features/shell/LegacyRunRedirect';
import { NotFound } from '@/features/shell/NotFound';
import { RunsIndexRedirect } from '@/features/shell/RunsIndexRedirect';
import { ProjectRedirect } from '@/features/shell/ProjectRedirect';
import { RouteError } from '@/features/shell/RouteError';
import { AdminGuard } from '@/features/admin/AdminGuard';
import { DocsRedirect } from '@/features/docs/DocsRedirect';
import { RunsPage } from '@/features/runs-list';
import { RunAnalyzerRedirect } from '@/features/analyzer/RunAnalyzerRedirect';
import { RunSkeleton } from '@/features/run-detail/components/RunSkeleton';
import { lazyPage } from './lazyPage';
import { runRouteLoader } from './prefetch';
import { CHUNKS } from './routeChunks';

// Heavy pages are fetched on first visit so the entry chunk stays small (see frontend/README.md). C079: settings (with
// its environment editors), profile and login load only when opened. Each module has one loader (routeChunks), shared
// with the link-intent and idle preloads.
const LoginPage = lazyPage(CHUNKS.login, 'LoginPage');
const ProfilePage = lazyPage(CHUNKS.profile, 'ProfilePage');
const ProjectSettingsPage = lazyPage(CHUNKS.settings, 'ProjectSettingsPage');
const OverviewPage = lazyPage(CHUNKS.overview, 'OverviewPage');
const ChartsPage = lazyPage(CHUNKS.charts, 'ChartsPage');
const RunDetailPage = lazyPage(CHUNKS.runDetail, 'RunDetailPage', <RunSkeleton />);
const ComparePage = lazyPage(CHUNKS.compare, 'ComparePage');
const AnalyzerPage = lazyPage(CHUNKS.analysis, 'AnalyzerPage');
const DatasetsRoutes = lazyPage(CHUNKS.datasets, 'DatasetsRoutes');
const ReviewsPage = lazyPage(CHUNKS.reviews, 'ReviewsPage');
const TrashPage = lazyPage(CHUNKS.trash, 'TrashPage');
const BookmarkRoutes = lazyPage(CHUNKS.bookmarks, 'BookmarkRoutes');
const FactoryRoutes = lazyPage(CHUNKS.factory, 'FactoryRoutes');
const AdminPage = lazyPage(CHUNKS.admin, 'AdminPage');
const DocsPage = lazyPage(CHUNKS.docs, 'DocsPage');
// The experiments area is the heaviest (launch form, editors).
const ExperimentsIndexRoute = lazyPage(CHUNKS.experiments, 'ExperimentsIndexRoute');
const ExperimentsSplatRoute = lazyPage(CHUNKS.experiments, 'ExperimentsSplatRoute');
const QueuePage = lazyPage(CHUNKS.queue, 'QueuePage');
const EnvironmentsRoute = lazyPage(CHUNKS.environments, 'EnvironmentsRoute');
const FeedbackIndexRoute = lazyPage(CHUNKS.feedback, 'FeedbackIndexRoute');
const FeedbackNewRoute = lazyPage(CHUNKS.feedback, 'FeedbackNewRoute');
const FeedbackItemRoute = lazyPage(CHUNKS.feedback, 'FeedbackItemRoute');
const LiveOverviewRoute = lazyPage(CHUNKS.live, 'LiveOverviewRoute');
const LiveWorkerRoute = lazyPage(CHUNKS.live, 'LiveWorkerRoute');
const LiveTurnsRoute = lazyPage(CHUNKS.live, 'LiveTurnsRoute');
const LiveTurnRoute = lazyPage(CHUNKS.live, 'LiveTurnRoute');
const PerformanceHomeRoute = lazyPage(CHUNKS.performance, 'PerformanceHomeRoute');
const PerformanceNewRunRoute = lazyPage(CHUNKS.performance, 'PerformanceNewRunRoute');
const PerformanceRunRoute = lazyPage(CHUNKS.performance, 'PerformanceRunRoute');
const PerformanceRunnerRoute = lazyPage(CHUNKS.performance, 'PerformanceRunnerRoute');
const PerformanceTargetsRoute = lazyPage(CHUNKS.performance, 'PerformanceTargetsRoute');
const VizAgentHomePage = lazyPage(CHUNKS.vizAgent, 'VizAgentHomePage');
const VizNewRunPage = lazyPage(CHUNKS.vizNew, 'VizNewRunPage');
const VizEnvironmentsPage = lazyPage(CHUNKS.vizEnvironments, 'VizEnvironmentsPage');
const VizSettingsPage = lazyPage(CHUNKS.vizSettings, 'VizSettingsPage');
const VizRunPage = lazyPage(CHUNKS.vizRun, 'VizRunPage');
const VizQuestionPage = lazyPage(CHUNKS.vizQuestion, 'VizQuestionPage');
const VizComparePage = lazyPage(CHUNKS.vizCompare, 'VizComparePage');
const VizCompareQuestionPage = lazyPage(CHUNKS.vizCompareQuestion, 'VizCompareQuestionPage');

const C = ROUTES.projectChildren;

/** Project-scoped routes (brief 01 §8). */
const projectChildren: RouteObject[] = [
  { index: true, element: <RunsPage /> },
  { path: C.overview, element: <OverviewPage /> },
  { path: C.charts, element: <ChartsPage /> },
  // The Models page was removed (C052): old links land on Charts.
  { path: C.models, element: <Navigate to="../charts" replace /> },
  { path: C.experimentsQueue, element: <QueuePage /> },
  { path: C.experiments, element: <ExperimentsIndexRoute /> },
  { path: C.experimentsSplat, element: <ExperimentsSplatRoute /> },
  { path: C.environments, element: <EnvironmentsRoute /> },
  { path: C.datasets, element: <DatasetsRoutes /> },
  { path: C.datasetsSplat, element: <DatasetsRoutes /> },
  { path: C.analysis, element: <AnalyzerPage /> },
  { path: C.reviews, element: <ReviewsPage /> },
  { path: C.bookmarks, element: <BookmarkRoutes /> },
  { path: C.bookmarksSplat, element: <BookmarkRoutes /> },
  { path: C.factory, element: <FactoryRoutes /> },
  { path: C.factorySplat, element: <FactoryRoutes /> },
  { path: C.compare, element: <ComparePage /> },
  { path: C.settings, element: <ProjectSettingsPage /> },
  // A run URL trimmed to its list (C209); ranks above the run page's splat.
  { path: C.runsTrimmed, element: <RunsIndexRedirect /> },
  { path: C.live, element: <LiveOverviewRoute /> },
  { path: C.liveWorker, element: <LiveWorkerRoute /> },
  { path: C.liveTurns, element: <LiveTurnsRoute /> },
  { path: C.liveTurn, element: <LiveTurnRoute /> },
  { path: C.performance, element: <PerformanceHomeRoute /> },
  { path: C.performanceNew, element: <PerformanceNewRunRoute /> },
  { path: C.performanceRunner, element: <PerformanceRunnerRoute /> },
  { path: C.performanceTargets, element: <PerformanceTargetsRoute /> },
  { path: C.performanceRunsTrimmed, element: <Navigate to="../performance" replace /> },
  { path: C.performanceRun, element: <PerformanceRunRoute /> },
  { path: C.vizAgent, element: <VizAgentHomePage /> },
  { path: C.vizNew, element: <VizNewRunPage /> },
  { path: C.vizEnvironments, element: <VizEnvironmentsPage /> },
  { path: C.vizSettings, element: <VizSettingsPage /> },
  { path: C.vizRun, element: <VizRunPage /> },
  { path: C.vizQuestion, element: <VizQuestionPage /> },
  { path: C.vizCompare, element: <VizComparePage /> },
  { path: C.vizCompareQuestion, element: <VizCompareQuestionPage /> },
  {
    path: C.runs_detail,
    loader: runRouteLoader,
    // The loader returns at once (it only starts prefetches), so nothing needs to show while it runs. Without
    // this, every deep link to a run logs React Router's missing-HydrateFallback warning (C197).
    hydrateFallbackElement: null,
    element: (
      <RunAnalyzerRedirect>
        <RunDetailPage />
      </RunAnalyzerRedirect>
    ),
  },
];

const devRoutes: RouteObject[] = isDev
  ? [
      {
        path: ROUTES.devUi,
        lazy: () => import('@/features/dev/UiGallery').then((m) => ({ Component: m.UiGallery })),
      },
      {
        path: ROUTES.devMock,
        lazy: () => import('@/features/dev/MockHost').then((m) => ({ Component: m.MockHost })),
      },
    ]
  : [];

export const routes: RouteObject[] = [
  { path: ROUTES.login, element: <LoginPage />, errorElement: <RouteError /> },
  ...devRoutes,
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    children: [
      {
        element: <AppShell />,
        children: [
          { path: ROUTES.projects, element: <ProjectsPage /> },
          { path: ROUTES.profile, element: <ProfilePage /> },
          {
            element: <AdminGuard />,
            children: [
              { path: ROUTES.admin, element: <Navigate to="/admin/runs" replace /> },
              { path: ROUTES.adminTab, element: <AdminPage /> },
            ],
          },
          {
            path: ROUTES.trash,
            element: <TrashPage />,
          },
          { path: ROUTES.feedback, element: <FeedbackIndexRoute /> },
          { path: ROUTES.feedbackNew, element: <FeedbackNewRoute /> },
          { path: ROUTES.feedbackItem, element: <FeedbackItemRoute /> },
          {
            path: ROUTES.compare,
            element: (
              <ProjectRedirect page="compare">
                <ComparePage />
              </ProjectRedirect>
            ),
          },
          {
            path: ROUTES.reviews,
            element: (
              <ProjectRedirect page="reviews">
                <ReviewsPage />
              </ProjectRedirect>
            ),
          },
          { path: ROUTES.docs, element: <DocsRedirect /> },
          { path: ROUTES.docsIndex, element: <DocsRedirect /> },
          { path: ROUTES.docsPage, element: <DocsPage /> },
          { path: ROUTES.docsNew, element: <DocsRedirect /> },
          { path: ROUTES.legacyRun, element: <LegacyRunRedirect /> },
          // A trimmed project URL goes to the projects list (C209).
          { path: ROUTES.projectsIndex, element: <Navigate to="/" replace /> },
          { path: ROUTES.project, element: <ProjectLayout />, children: projectChildren },
          { path: '/index.html', element: <Navigate to="/" replace /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];

export function createAppRouter() {
  return crossfadePageChanges(createBrowserRouter(routes, { basename: appBase() }), appBase());
}

export { Outlet };

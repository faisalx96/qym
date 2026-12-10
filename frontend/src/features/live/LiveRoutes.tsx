import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useLiveSources } from '@/api/live';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { useDocumentTitle } from '@/features/shell/hooks';
import { fullWidth } from '@/features/shell/layout';
import { useDelayedPending } from '@/lib/pending';
import { useSearchParamsState } from '@/lib/url-state';
import { boneEpisodeShown, ErrorState, PageHeader, Text } from '@/ui';
import { ActivityLine, ActivityLinePlaceholder } from './components/ActivityLine';
import { LiveEmptyState } from './LiveEmptyState';
import { LiveOverviewPage, LiveOverviewSkeleton } from './LiveOverviewPage';
import { LiveTurnPage, LiveTurnSkeleton } from './LiveTurnPage';
import { LiveWorkerPage, LiveWorkerSkeleton } from './LiveWorkerPage';
import { LiveTurnsPage, LiveTurnsSkeleton } from './LiveTurnsPage';
import { zoneToday } from './lib/zone';
import styles from './live.module.css';

/**
 * True from the moment the sources gate shows its bones (300 ms of pending) and after: the page that replaces the gate
 * then shows its own loading frame at once instead of hiding it for another 300 ms. True from the start when the gate
 * takes over bones already on screen (the route skeleton, while the Live chunk loaded): hiding them would blink.
 */
function useGateRevealed(pending: boolean): boolean {
  const shown = useDelayedPending(pending);
  const [revealed, setRevealed] = useState(boneEpisodeShown);
  if (shown && !revealed) setRevealed(true);
  return shown || revealed;
}

/**
 * The live sources pick what every live page reads. While they load, the page's own loading frame shows under the
 * activity line's frame; with no source the page is the empty state.
 */
function LiveRoute({ title, skeleton }: { title: string; skeleton: ReactNode }) {
  const { slug, project } = useProjectContext();
  useDocumentTitle(`${project.name} · ${title}`);
  const query = useLiveSources(slug);

  if (query.isPending)
    return (
      <>
        <ActivityLinePlaceholder />
        {skeleton}
      </>
    );
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      <PageHeader title={title} />
      {query.isError ? (
        <ErrorState
          error={query.error}
          title="Couldn’t load live sources"
          onRetry={() => void query.refetch()}
        />
      ) : query.data.sources.length === 0 ? (
        <LiveEmptyState />
      ) : (
        <Text tone="muted">Coming in the next task</Text>
      )}
    </div>
  );
}

export function LiveOverviewRoute() {
  const { slug } = useProjectContext();
  const query = useLiveSources(slug);
  const { get } = useSearchParamsState();
  const source = get('source') || query.data?.default_source || query.data?.sources[0]?.key;
  const sourceInfo = query.data?.sources.find((item) => item.key === source || item.id === source);
  const revealed = useGateRevealed(query.isPending);
  if (query.data?.sources.length && source) {
    return (
      <>
        <ActivityLine slug={slug} source={source} />
        <LiveOverviewPage
          slug={slug}
          source={source}
          zone={sourceInfo?.day_key_timezone}
          day={get('day') || sourceInfo?.today || zoneToday(sourceInfo?.day_key_timezone)}
          revealed={revealed}
        />
      </>
    );
  }
  return (
    <LiveRoute title="Live evaluation" skeleton={<LiveOverviewSkeleton slug={slug} visible={revealed} />} />
  );
}

export function LiveTurnsRoute() {
  const { slug } = useProjectContext();
  const query = useLiveSources(slug);
  const { get } = useSearchParamsState();
  const source = get('source') || query.data?.default_source || query.data?.sources[0]?.key;
  if (query.data?.sources.length && source)
    return (
      <>
        <ActivityLine slug={slug} source={source} />
        <LiveTurnsPage slug={slug} source={source} />
      </>
    );
  return <LiveRoute title="Turns" skeleton={<LiveTurnsSkeleton />} />;
}

export function LiveTurnRoute() {
  const { slug } = useProjectContext();
  const query = useLiveSources(slug);
  const { get } = useSearchParamsState();
  // The turn id is the splat after live/turns/; producers may use ids with slashes.
  const splat = useParams()['*'] ?? '';
  const turnId = splat
    .split('/')
    .map((part) => decodeURIComponent(part))
    .join('/');
  const source = get('source') || query.data?.default_source || query.data?.sources[0]?.key;
  const revealed = useGateRevealed(query.isPending);
  if (query.data?.sources.length && source && turnId) {
    return (
      <>
        <ActivityLine slug={slug} source={source} turnId={turnId} />
        <LiveTurnPage slug={slug} source={source} turnId={turnId} revealed={revealed} />
      </>
    );
  }
  return <LiveRoute title="Turn" skeleton={<LiveTurnSkeleton visible={revealed} />} />;
}

export function LiveWorkerRoute() {
  const { slug } = useProjectContext();
  const query = useLiveSources(slug);
  const { get } = useSearchParamsState();
  const source = get('source') || query.data?.default_source || query.data?.sources[0]?.key;
  if (query.data?.sources.length && source)
    return (
      <>
        <ActivityLine slug={slug} source={source} />
        <LiveWorkerPage slug={slug} source={source} />
      </>
    );
  return <LiveRoute title="Worker" skeleton={<LiveWorkerSkeleton />} />;
}

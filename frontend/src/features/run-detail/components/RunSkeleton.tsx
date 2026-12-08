/**
 * The run page while nothing has arrived. One component for the router's lazy fallback, the route skeleton, the legacy
 * run redirect and the run loader, so the frame does not change when one hands over to the next (skeleton redesign).
 * Round 25: the compare page's loading frame (CompareSkeleton): hero, nav and section frames at their loaded places.
 */
import { fullWidth } from '@/features/shell/layout';
import bodyStyles from '../RunBody.module.css';
import { RunPageSkeleton } from './StageSkeletons';

export function RunSkeleton() {
  return (
    <div
      className={`${fullWidth} ${bodyStyles.page}`}
      data-testid="run-skeleton"
      role="status"
      aria-busy="true"
      aria-label="Loading run"
    >
      <RunPageSkeleton />
    </div>
  );
}

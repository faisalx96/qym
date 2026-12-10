/**
 * The Compare tab's section nav on the Sweep tab (round 25). It lives in its own file: the nav shows the shared run
 * status (a lifecycle status, as on the Compare tab), while the Sweep body shows results and never a status mark
 * (status-rules S-02).
 */
import { Button, ClearFiltersButton, Icon, RunStatusBadge } from '@/ui';
import {
  NavIdentityName,
  NavMetricControl,
  NavThresholdControl,
  SectionNavBar,
} from '@/features/run-detail/components/SectionNav';
import { useCompare } from '../../CompareContext';
import { compareTitle } from '../../lib/title';
import { sharedStatus } from '../CompareBar';
import { keepReadingInPlace } from '../sectionIds';
import { goToSweepSection, sweepDomId, type SweepSectionKey } from './sweepSections';
import styles from './SweepView.module.css';

/** The sticky marker of the compare nav: the item pane sits under it (ComparePane `navSelector`). */
const SWEEP_NAV_VARS = ['--report-nav-h', '--compare-chrome-h'] as const;
const SWEEP_NAV_ATTRS = { 'data-compare-sticky': '', 'data-part': 'section-nav' } as const;

/**
 * The same SectionNavBar, identity and Metric picker as the Compare tab, with the Sweep sections as its links.
 * Reverse sides and Clear sit with the page controls, as Filters and Clear do on the Compare tab.
 */
export function SweepBar({
  entries,
  reverse,
  onReverse,
  clearCount = 0,
  onClear,
}: {
  entries: { id: SweepSectionKey; label: string; count?: number }[];
  reverse?: boolean;
  onReverse?: () => void;
  clearCount?: number;
  onClear?: () => void;
}) {
  const { model, metric, ctx, c, baseline } = useCompare();
  const title = compareTitle(model, baseline);
  const status = sharedStatus(model.runs.map((r) => r.run.status));
  const type = model.types[metric] ?? 'score';
  const dir = ctx.direction;
  return (
    <SectionNavBar<SweepSectionKey>
      entries={entries}
      label="Sweep sections"
      navAttrs={SWEEP_NAV_ATTRS}
      heightVars={SWEEP_NAV_VARS}
      domId={sweepDomId}
      hash={sweepDomId}
      onSection={goToSweepSection}
      identity={
        <>
          <NavIdentityName title={title}>{title}</NavIdentityName>
          {status ? <RunStatusBadge status={status} label={status.toLowerCase()} /> : null}
        </>
      }
      actions={
        <span className={styles.controls} data-part="page-controls">
          <NavMetricControl
            names={model.metrics}
            value={metric}
            onChange={(k) =>
              keepReadingInPlace(() =>
                c.setView({ metric: k, filters: { ...c.view.filters, baseline: null } }),
              )
            }
            data-part="metric-control"
          />
          {type === 'boolean' || type === 'numeric' || !dir ? null : (
            <NavThresholdControl
              label={dir === 'minimize' ? 'Pass if ≤' : 'Pass if ≥'}
              minValue={5}
              value={Math.round(ctx.threshold * 100)}
              onCommit={(v) => keepReadingInPlace(() => c.setThreshold(metric, v / 100))}
              data-testid="nav-threshold"
            />
          )}
          {onReverse ? (
            <Button
              size="sm"
              variant="neutral"
              icon={<Icon name="swap" size={12} />}
              aria-pressed={!!reverse}
              onPress={onReverse}
            >
              Reverse sides
            </Button>
          ) : null}
          {onClear ? (
            <ClearFiltersButton
              count={clearCount}
              onClear={onClear}
              testId="sweep-clear-filters"
              data-part="sweep-clear-btn"
            />
          ) : null}
        </span>
      }
    />
  );
}

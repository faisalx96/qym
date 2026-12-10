/**
 * The compare page's sticky section nav (round 19): the run page's own bar (`SectionNavBar`), so the links, the
 * scroll-spy, the stuck identity, the More menu and Back to top are the run page's, pixel for pixel. The page
 * controls on the right follow the run page's recipe (K6, C154): Metric, the Pass if slider, Filters and one red
 * Clear. No section repeats them. Filters opens the rule builder above the items (the compare items own it).
 */
import { useMemo } from 'react';
import {
  NavIdentityName,
  NavMetricControl,
  NavThresholdControl,
  SectionNavBar,
} from '@/features/run-detail/components/SectionNav';
import { Button, ClearFiltersButton, CountTile, Icon, RunStatusBadge } from '@/ui';
import { useCompare } from '../CompareContext';
import { clearedView } from '../lib/activeChips';
import { activeFilterCount } from '../lib/filters';
import { compareTitle } from '../lib/title';
import { useItemsUi } from './items/ItemsUi';
import { useSectionList } from './ReportSections';
import {
  goToSection,
  keepReadingInPlace,
  scrollToSection,
  sectionDomId,
  type SectionKey,
} from './sectionIds';
import styles from './CompareBar.module.css';

/** Sticky offsets of the page (sections, the items toolbar and sidebar, the item pane) follow the nav's height. */
const COMPARE_NAV_VARS = ['--report-nav-h', '--compare-chrome-h'] as const;
const COMPARE_NAV_ATTRS = { 'data-compare-sticky': '', 'data-part': 'section-nav' } as const;

/** One status for the page when every compared run has it (the run cards show each run's own). */
export function sharedStatus(statuses: Array<string | null | undefined>): string | null {
  const set = new Set(statuses.map((s) => String(s || '').toUpperCase()));
  const [only] = Array.from(set);
  return set.size === 1 && only ? only : null;
}

export function CompareBar() {
  const { model, baseline } = useCompare();
  const sections = useSectionList();
  const entries = useMemo(
    () => sections.map((s) => ({ id: s.key, label: s.label, count: s.count, danger: s.danger, tip: s.tip })),
    [sections],
  );
  const title = compareTitle(model, baseline);
  const status = sharedStatus(model.runs.map((r) => r.run.status));
  return (
    <SectionNavBar<SectionKey>
      entries={entries}
      label="Comparison sections"
      navAttrs={COMPARE_NAV_ATTRS}
      heightVars={COMPARE_NAV_VARS}
      domId={sectionDomId}
      hash={sectionDomId}
      onSection={goToSection}
      identity={
        <>
          <NavIdentityName title={title}>{title}</NavIdentityName>
          {status ? <RunStatusBadge status={status} label={status.toLowerCase()} /> : null}
        </>
      }
      actions={<PageControls />}
    />
  );
}

function PageControls() {
  const { model, metric, ctx, c, defs } = useCompare();
  const { filtersOpen, setFiltersOpen } = useItemsUi();
  const type = model.types[metric] ?? 'score';
  const dir = ctx.direction;
  const count = activeFilterCount(c.view, defs);
  const clearCount = count + (c.view.q ? 1 : 0);
  return (
    <span className={styles.controls} data-part="page-controls">
      <NavMetricControl
        names={model.metrics}
        value={metric}
        onChange={(k) =>
          keepReadingInPlace(() => c.setView({ metric: k, filters: { ...c.view.filters, baseline: null } }))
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
      {model.alignment.status === 'aligned' ? (
        <Button
          size="sm"
          variant="neutral"
          icon={<Icon name="list" size={12} />}
          aria-expanded={filtersOpen}
          data-part="items-filters-btn"
          data-testid="nav-open-filters"
          onPress={() => {
            setFiltersOpen(!filtersOpen);
            if (!filtersOpen) scrollToSection('items');
          }}
        >
          {/* C217: no zero count at rest */}
          Filters{count ? <CountTile>{count}</CountTile> : null}
        </Button>
      ) : null}
      <ClearFiltersButton
        count={clearCount}
        onClear={() => keepReadingInPlace(() => c.setView(clearedView()))}
        testId="nav-clear-filters"
        data-part="items-clear-btn"
      />
    </span>
  );
}

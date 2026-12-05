/**
 * The one Items toolbar of the run page and the compare view (D11 B, round 26): on the left the search, the outcome
 * filter (a segmented switch; a Select between 641 and 1099px), any page filter and Quick filters; on the right Sort,
 * Metrics (compare only), Display and CSV. A list count is not in a toolbar (DESIGN_LANGUAGE, list toolbars): the
 * table footer shows the range and "Filtered from N items"; the count here is a polite live region for screen readers.
 * Each page passes its own state; compare imports this from run-detail (no import cycle).
 */
import { useState, type ReactNode } from 'react';
import { Button, Icon, Popover, SearchField, SegmentedControl, Select } from '@/ui';
import styles from './ItemsToolbar.module.css';

export interface ToolbarOption<K extends string> {
  value: K;
  label: string;
}

export interface ItemsToolbarProps<O extends string, S extends string> {
  search: { label: string; placeholder: string; value: string; onChange: (q: string) => void };
  outcome: { options: ToolbarOption<O>[]; value: string; onChange: (value: O | 'all') => void };
  /** Page filters after the outcome filter (the Dataset select of a union run). */
  filters?: ReactNode;
  quickFilters: { open: boolean; onToggle: () => void };
  sort: { options: ToolbarOption<S>[]; value: S; onChange: (value: S) => void };
  /** The Metrics menu (compare only). */
  metrics?: ReactNode;
  /** The body of the Display menu. */
  display: ReactNode;
  /** The CSV export button. */
  csv: ReactNode;
  /** The screen-reader count ("12 of 40 items"). */
  status: string;
  /** Test hook of the status (`data-testid` on the run page, `data-part` on compare). */
  statusTestId?: string;
  statusPart?: string;
}

export function ItemsToolbar<O extends string, S extends string>({
  search,
  outcome,
  filters,
  quickFilters,
  sort,
  metrics,
  display,
  csv,
  status,
  statusTestId,
  statusPart,
}: ItemsToolbarProps<O, S>) {
  const [displayOpen, setDisplayOpen] = useState(false);
  const pick = (v: string) => outcome.onChange(v as O | 'all');
  return (
    <div
      className={styles.bar}
      role="search"
      aria-label="Filter items"
      data-part="items-toolbar"
      data-testid="items-toolbar"
    >
      <div className={styles.start}>
        <SearchField
          label={search.label}
          hideLabel
          placeholder={search.placeholder}
          value={search.value}
          onChange={search.onChange}
          onClear={() => search.onChange('')}
          width="var(--search-width)"
          className={styles.search}
        />
        <span className={styles.showSegmented}>
          <SegmentedControl
            label="Show items"
            options={outcome.options}
            value={outcome.value}
            onChange={pick}
          />
        </span>
        {/* Between 641 and 1099px the segmented filter would not fit the row: the same choice as a Select (round 5 R4-2). */}
        <span className={styles.showSelect}>
          <Select
            label="Show"
            triggerVariant="bar"
            showValue="always"
            items={outcome.options.map((o) => ({ key: o.value, label: o.label }))}
            value={outcome.value}
            onChange={(k) => k && pick(String(k))}
          />
        </span>
        {filters}
        <Button
          size="sm"
          variant="neutral"
          icon={<Icon name="sidebar" size={12} />}
          aria-expanded={quickFilters.open}
          data-part="items-facets-btn"
          onPress={quickFilters.onToggle}
        >
          Quick filters
        </Button>
      </div>
      <div className={styles.end}>
        <Select
          label="Sort"
          triggerVariant="bar"
          showValue="always"
          items={sort.options.map((o) => ({ key: o.value, label: o.label }))}
          value={sort.value}
          onChange={(k) => k && sort.onChange(String(k) as S)}
        />
        {metrics}
        <Popover
          label="Display"
          placement="bottom end"
          isOpen={displayOpen}
          onOpenChange={setDisplayOpen}
          trigger={
            <Button
              size="sm"
              variant="neutral"
              icon={<Icon name="settings" size={12} />}
              data-part="items-display-btn"
            >
              Display
            </Button>
          }
        >
          <div className={styles.display} data-part="display-popover">
            {display}
          </div>
        </Popover>
        {csv}
      </div>
      <span
        className={styles.srOnly}
        role="status"
        aria-live="polite"
        data-testid={statusTestId}
        data-part={statusPart}
      >
        {status}
      </span>
    </div>
  );
}

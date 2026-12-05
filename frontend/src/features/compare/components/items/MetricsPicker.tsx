/**
 * Round 18 (owner note 8): the Metrics menu of the items toolbar. The item table has a column group for each metric;
 * with many metrics the reader hides some here. The look is the DataTable Columns menu (a neutral button with the list
 * glyph, All, then a checkbox for each metric); the last shown metric cannot be hidden. The choice lasts in this
 * browser (ItemsUi, `qym:compare-hidden-metrics`).
 */
import { Button, Checkbox, Icon, Popover } from '@/ui';
import { useCompare } from '../../CompareContext';
import { useItemsUi } from './ItemsUi';
import styles from './MetricsPicker.module.css';

export function MetricsPicker() {
  const { model } = useCompare();
  const { shownMetrics, setMetricShown, showAllMetrics } = useItemsUi();
  if (model.metrics.length < 2) return null;
  const shown = new Set(shownMetrics);
  return (
    <Popover
      label="Metrics"
      trigger={
        <Button
          size="sm"
          variant="neutral"
          icon={<Icon name="list" size={12} />}
          aria-label={`Metrics (${shown.size} of ${model.metrics.length} shown)`}
          data-part="items-metrics-btn"
        >
          Metrics
        </Button>
      }
    >
      <div className={styles.menu} data-part="metrics-picker">
        <div className={styles.bulk}>
          <Button variant="neutral" onPress={showAllMetrics} isDisabled={shown.size === model.metrics.length}>
            All
          </Button>
        </div>
        <fieldset className={styles.list}>
          <legend className={styles.legend}>Metrics shown in the table</legend>
          {model.metrics.map((m) => {
            const on = shown.has(m);
            return (
              <Checkbox
                key={m}
                isSelected={on}
                // the last shown metric stays: the table always has one
                isDisabled={on && shown.size === 1}
                onChange={(next) => setMetricShown(m, next)}
              >
                {m}
              </Checkbox>
            );
          })}
        </fieldset>
      </div>
    </Popover>
  );
}

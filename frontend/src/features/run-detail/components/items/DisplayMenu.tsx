/**
 * The one Display menu body of the Items toolbar on the run page and the compare view (S13, round 27): one list of
 * entries in one order, with the same label and control for an entry on both pages. The entries both pages have come
 * first (Text, Item fields); the entries of one page only come last (Layout and Metric fields, the run page). An entry
 * shows only when its page passes it (Item fields and Metric fields also need at least one field).
 */
import type { ReactNode } from 'react';
import { MultiSelect, SegmentedControl } from '@/ui';
import { setTextMode, type TextMode } from '@/lib/text';
import type { ToolbarOption } from './ItemsToolbar';
import styles from './DisplayMenu.module.css';

export type DisplayEntry = 'text' | 'itemFields' | 'layout' | 'metricFields';

/** The order of the Display menu: the shared entries, then the page-only entries. */
export const DISPLAY_ORDER: readonly DisplayEntry[] = ['text', 'itemFields', 'layout', 'metricFields'];

export const DISPLAY_LABEL: Record<DisplayEntry, string> = {
  text: 'Text',
  itemFields: 'Item fields',
  layout: 'Layout',
  metricFields: 'Metric fields',
};

/** A list of fields shown on the items; the page keeps the hidden ones. */
export interface DisplayFields {
  keys: string[];
  hidden: ReadonlySet<string>;
  onHiddenChange: (hidden: string[]) => void;
}

export interface DisplayMenuProps {
  text: { value: TextMode; onChange: (m: TextMode) => void };
  itemFields?: DisplayFields;
  /** The run page with repeats: Cards or Heatmap. */
  layout?: { options: ToolbarOption<string>[]; value: string; onChange: (value: string) => void };
  /** The run page: the metric metadata fields. */
  metricFields?: DisplayFields;
}

function FieldsPicker({ entry, fields }: { entry: DisplayEntry; fields: DisplayFields }) {
  return (
    <MultiSelect
      inline
      label={DISPLAY_LABEL[entry]}
      items={fields.keys.map((k) => ({ key: k, label: k }))}
      value={new Set<string | number>(fields.keys.filter((k) => !fields.hidden.has(k)))}
      placeholder="None shown"
      onlyAction={false}
      onChange={(shown) => fields.onHiddenChange(fields.keys.filter((k) => !shown.has(k)))}
    />
  );
}

/** A segmented entry: its visible label at the start of the row, the control (named by the same label) at the end. */
function SegmentedRow({ entry, children }: { entry: DisplayEntry; children: ReactNode }) {
  return (
    <div className={styles.row} data-part={`display-${entry}`}>
      <span className={styles.label}>{DISPLAY_LABEL[entry]}</span>
      {children}
    </div>
  );
}

export function DisplayMenu({ text, itemFields, layout, metricFields }: DisplayMenuProps) {
  const render = (entry: DisplayEntry) => {
    switch (entry) {
      case 'text':
        return (
          <SegmentedRow key={entry} entry={entry}>
            <SegmentedControl<TextMode>
              label={DISPLAY_LABEL.text}
              options={[
                { value: 'raw', label: 'Raw' },
                { value: 'rendered', label: 'Rendered' },
              ]}
              value={text.value}
              onChange={(m) => {
                setTextMode(m);
                text.onChange(m);
              }}
            />
          </SegmentedRow>
        );
      case 'itemFields':
        return itemFields?.keys.length ? (
          <FieldsPicker key={entry} entry={entry} fields={itemFields} />
        ) : null;
      case 'layout':
        return layout ? (
          <SegmentedRow key={entry} entry={entry}>
            <SegmentedControl
              label={DISPLAY_LABEL.layout}
              options={layout.options}
              value={layout.value}
              onChange={layout.onChange}
            />
          </SegmentedRow>
        ) : null;
      case 'metricFields':
        return metricFields?.keys.length ? (
          <FieldsPicker key={entry} entry={entry} fields={metricFields} />
        ) : null;
    }
  };
  return <>{DISPLAY_ORDER.map(render)}</>;
}

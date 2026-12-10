/**
 * Building blocks for page skeletons (skeleton redesign). Each one is the real component in its loading form: the real
 * PageHeader, the real Tabs, the real DataTable header with bone rows. A skeleton built from them has the loaded
 * page's boxes, so nothing moves when the data arrives. Keep this module light: it is in the main chunk, because the
 * route skeletons render before a page's chunk has loaded.
 */
import type { ReactNode } from 'react';
import { Bone, DataTable, PageHeader, TabPanel, Tabs, type Column, type TabItem } from '@/ui';

/** Props that make a subtree inert (not focusable, not clickable) under React 18, which has no `inert` prop yet. */
export const INERT = { inert: '' } as Record<string, string>;

/** The page's real tab strip, inert while the page loads (the selected tab is the one the URL names). */
export function SkeletonTabs({
  label,
  items,
  selected,
  children,
}: {
  label: string;
  items: TabItem[];
  selected: string;
  /** The selected tab's body. It is drawn in the real TabPanel, so it gets the panel's top space like the page. */
  children?: ReactNode;
}) {
  return (
    <div {...INERT}>
      <Tabs label={label} items={items} selected={selected} onSelect={() => undefined}>
        {children === undefined ? null : <TabPanel id={selected}>{children}</TabPanel>}
      </Tabs>
    </div>
  );
}

export interface SkeletonHeaderProps {
  /** A known title is text; an unknown one (a project or dataset name) is a bone of about that many characters. */
  title: string | number;
  description?: string | number | null;
  /** Each item: text, a bone of that many characters, or a node that mixes the two ("Retention <Bone />"). */
  meta?: ReactNode[];
  actions?: ReactNode;
  tabs?: ReactNode;
  leading?: ReactNode;
}

const text = (v: ReactNode) => (typeof v === 'number' ? <Bone w={`${v}ch`} /> : v);

/** The real PageHeader with bones where the text comes from data. */
export function SkeletonHeader({ title, description, meta, actions, tabs, leading }: SkeletonHeaderProps) {
  return (
    <PageHeader
      title={text(title)}
      description={description == null ? undefined : text(description)}
      meta={meta?.map(text)}
      actions={actions ? <div {...INERT}>{actions}</div> : undefined}
      tabs={tabs}
      leading={leading}
    />
  );
}

export type SkeletonColumn =
  | string
  | {
      header: string;
      type?: Column<unknown>['type'];
      width?: number;
      minWidth?: number;
      flex?: boolean;
      /** The real column's phone-card priority; any priority makes the table draw cards on phones, like the page. */
      priority?: Column<unknown>['priority'];
      cardTitle?: boolean;
    };

/** The real DataTable: its header row and `rows` bone rows. */
export function TableSkeleton({
  label,
  columns,
  rows = 8,
  variant,
  density,
  toolbar,
  filters,
  trailing,
  menus = false,
  footer,
  className,
}: {
  label: string;
  columns: SkeletonColumn[];
  rows?: number;
  variant?: 'card' | 'embedded';
  density?: 'compact' | 'regular' | 'comfortable';
  toolbar?: ReactNode;
  /** Filter controls after the search, in the toolbar's filters slot. */
  filters?: ReactNode;
  /** The toolbar's end controls (a sort Select). */
  trailing?: ReactNode;
  /** Show the Columns and Density menus, as tables with a saved layout do. */
  menus?: boolean;
  footer?: ReactNode;
  className?: string;
}) {
  const cols: Column<unknown>[] = columns.map((c, i) => {
    const spec = typeof c === 'string' ? { header: c } : c;
    return {
      id: `c${i}-${spec.header || 'blank'}`,
      header: spec.header,
      type: spec.type,
      width: spec.width,
      minWidth: spec.minWidth,
      flex: spec.flex ?? i === 0,
      priority: spec.priority,
      cardTitle: spec.cardTitle,
      sortable: false,
    };
  });
  return (
    <div {...INERT} className={className} style={{ display: 'contents' }}>
      <DataTable<unknown>
        aria-label={label}
        rows={[]}
        rowKey={() => ''}
        columns={cols}
        loading
        skeletonRows={rows}
        variant={variant}
        density={density}
        densityLocked
        columnMenu={false}
      >
        {toolbar || trailing || menus ? (
          <DataTable.Toolbar
            search={toolbar}
            filters={filters}
            trailing={trailing}
            columnsMenu={menus}
            densityMenu={menus}
          />
        ) : null}
        {footer ? <DataTable.Footer trailing={footer} /> : null}
      </DataTable>
    </div>
  );
}

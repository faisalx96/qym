import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Callout } from '@/features/experiments/launch/components/Callout';
import {
  downloadExport,
  EXPORT_FORMATS,
  useFeedbackList,
  useFeedbackStatus,
  type ExportFormat,
} from '@/api/feedback';
import { useAuth } from '@/features/shell/AuthContext';
import { useDocumentTitle, useMediaQuery } from '@/features/shell/hooks';
import { constrained } from '@/features/shell/layout';
import { useSearchParamsState } from '@/lib/url-state';
import {
  ActionTile,
  Button,
  Card,
  ClearFiltersButton,
  DataTable,
  DropdownMenu,
  Drawer,
  EmptyState,
  Icon,
  MultiSelect,
  PageHeader,
  SearchField,
  Select,
  StaleBanner,
  useToast,
  type Key,
} from '@/ui';
import { DraftsStrip } from './DraftsStrip';
import { DraftsStripSkeleton } from './DraftsStripSkeleton';
import {
  activeFilterCount,
  apiParams,
  isFiltered,
  metaLine,
  PAGE_SIZE,
  sortToState,
  viewFromParams,
} from './listModel';
import { RequestsTable } from './RequestsTable';
import { FEEDBACK_DESCRIPTION, FEEDBACK_META_LOADING, readFrame, writeFrame } from './ListFrame';
import { FeedbackGlyph } from './FeedbackGlyph';
import styles from './feedback.module.css';

const STATUSES = ['new', 'accepted', 'planned', 'done', 'declined'].map((k) => ({
  key: k,
  label: k.charAt(0).toUpperCase() + k.slice(1),
}));
const PRIORITIES = ['low', 'medium', 'high', 'critical'].map((k) => ({
  key: k,
  label: k.charAt(0).toUpperCase() + k.slice(1),
}));
const COMPLEXITIES = ['S', 'M', 'L', 'XL'].map((k) => ({ key: k, label: k }));
const ABOUT = [
  { key: 'platform', label: 'qym itself' },
  { key: 'product', label: 'A product' },
];

export function NewFeedbackButton({ disabled }: { disabled?: boolean }) {
  const navigate = useNavigate();
  return (
    <Button
      variant="primary"
      icon={<Icon name="plus" size={12} />}
      isDisabled={disabled}
      disabledReason="An admin must connect a model first"
      data-testid={disabled ? 'new-feedback-disabled' : undefined}
      onPress={() => navigate('/feedback/new')}
    >
      New feedback
    </Button>
  );
}

/** /feedback: everything people asked for. Everyone signed in reads it; administrators triage (G2). */
export function FeedbackListPage() {
  useDocumentTitle('Feedback');
  const { isAdmin } = useAuth();
  const toast = useToast();
  const { params, replaceUrlQuery } = useSearchParamsState();
  const view = useMemo(() => viewFromParams(params), [params]);
  const apiQuery = useMemo(() => apiParams(view), [view]);
  const status = useFeedbackStatus();
  const list = useFeedbackList(apiQuery);
  const phone = useMediaQuery('(max-width: 599px)');
  const [drawer, setDrawer] = useState(false);
  const configured = status.data?.configured ?? list.data?.configured ?? true;
  const data = list.data;
  // QE-125: the loading frame is the loaded frame. It draws as many rows as the last page had and keeps the height the
  // table had last time at this width (both remembered for the tab); a first visit draws eight rows.
  const frame = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [remembered] = useState(readFrame);
  const rowsLoaded = data
    ? data.items.length + Object.values(data.children).reduce((n, k) => n + k.length, 0)
    : 0;
  useEffect(() => {
    if (!data) return;
    // The drafts strip sits above the table and arrives with the list: its size is remembered too (QE-125).
    if (frame.current && rowsLoaded > 0)
      writeFrame({
        rows: rowsLoaded,
        height: frame.current.getBoundingClientRect().height,
        drafts: data.drafts.length,
      });
    else writeFrame({ drafts: data.drafts.length });
  }, [data, rowsLoaded]);
  const filtered = isFiltered(view);
  const set = (patch: Record<string, string | string[] | boolean | null>) =>
    replaceUrlQuery({ page: null, ...patch });
  const multi = (key: 'status' | 'about' | 'project' | 'priority' | 'complexity') => (next: Set<Key>) =>
    set({ [key]: [...next].join(',') || null });

  const facetNodes = (
    <>
      <MultiSelect
        label="Status"
        triggerVariant="bar"
        emptyMeansAll
        items={STATUSES}
        value={new Set(view.status)}
        onChange={multi('status')}
      />
      <MultiSelect
        label="About"
        triggerVariant="bar"
        emptyMeansAll
        items={ABOUT}
        value={new Set(view.about)}
        onChange={multi('about')}
      />
      <MultiSelect
        label="Project"
        triggerVariant="bar"
        emptyMeansAll
        items={(data?.facets.projects ?? []).map((p) => ({ key: p.slug, label: p.name, count: p.count }))}
        value={new Set(view.project)}
        onChange={multi('project')}
      />
      <MultiSelect
        label="Priority"
        triggerVariant="bar"
        emptyMeansAll
        items={PRIORITIES}
        value={new Set(view.priority)}
        onChange={multi('priority')}
      />
      <MultiSelect
        label="Complexity"
        triggerVariant="bar"
        emptyMeansAll
        items={COMPLEXITIES}
        value={new Set(view.complexity)}
        onChange={multi('complexity')}
      />
    </>
  );
  const whose = (
    <Select
      label="Created by"
      hideLabel
      triggerVariant="bar"
      items={[
        { key: 'all', label: 'Everyone' },
        { key: 'mine', label: 'Me' },
      ]}
      value={view.mine ? 'mine' : 'all'}
      onChange={(v) => set({ mine: v === 'mine' ? '1' : null })}
    />
  );
  const filterRow = phone ? (
    <>
      <Button
        variant={activeFilterCount(view) ? 'accent' : 'neutral'}
        icon={<Icon name="list" size={12} />}
        data-testid="filters-trigger"
        onPress={() => setDrawer(true)}
      >
        Filters{activeFilterCount(view) ? ` · ${activeFilterCount(view)}` : ''}
      </Button>
      <Drawer open={drawer} onOpenChange={setDrawer} title="Filters" width={360}>
        <div className={styles.drawerFacets}>
          {facetNodes}
          {whose}
        </div>
      </Drawer>
    </>
  ) : (
    <div className={styles.filterRow} data-testid="filter-row">
      <span className={styles.facets}>{facetNodes}</span>
      {whose}
      <ClearFiltersButton
        count={activeFilterCount(view) + (view.q ? 1 : 0)}
        onClear={() =>
          set({
            status: null,
            about: null,
            project: null,
            priority: null,
            complexity: null,
            q: null,
            mine: null,
          })
        }
      />
    </div>
  );

  const exportMenu = isAdmin ? (
    <ExportMenu
      disabled={!data || data.matching === 0}
      onPick={async (format) => {
        try {
          const name = await downloadExport(format, apiQuery);
          toast.show(`Exported ${name}`, { tone: 'success' });
        } catch {
          toast.show('Couldn’t export the list.', { tone: 'error' });
        }
      }}
    />
  ) : null;

  // Not while the rows are another query's (a filter or sort just changed): a background refetch of an empty list
  // keeps the empty card, instead of swapping it for the table frame and back.
  const empty = data && data.counts.all === 0 && !filtered && !list.isPlaceholderData;
  return (
    <div className={`${constrained} ${styles.page}`} data-testid="feedback-list-page">
      <PageHeader
        title="Feedback"
        description={FEEDBACK_DESCRIPTION}
        meta={data ? metaLine(data.counts) : FEEDBACK_META_LOADING}
        actions={<NewFeedbackButton disabled={!configured} />}
      />
      {!configured ? (
        <Callout tone="warning" title="The feedback assistant is not set up">
          You can read every request. New feedback opens once an administrator connects a model.
        </Callout>
      ) : data ? (
        <DraftsStrip drafts={data.drafts} />
      ) : (
        <DraftsStripSkeleton count={remembered.drafts} />
      )}
      {list.isError && data ? (
        <StaleBanner
          since={new Date(list.dataUpdatedAt)}
          filtersApplied
          onRetry={() => void list.refetch()}
        />
      ) : null}
      {empty ? (
        <Card as="section" aria-label="No feedback">
          <EmptyState
            icon={<FeedbackGlyph size={48} />}
            title="No feedback yet"
            body="Tell the assistant what you need and it turns it into a request the team can act on."
            action={<NewFeedbackButton disabled={!configured} />}
          />
        </Card>
      ) : (
        <div
          ref={frame}
          className={styles.tableFrame}
          style={!data && remembered.height ? { minBlockSize: remembered.height } : undefined}
          data-testid="feedback-table-frame"
        >
          <RequestsTable
            data={data}
            loading={list.isPending}
            refreshing={list.isPlaceholderData}
            error={list.error}
            onRetry={() => void list.refetch()}
            sort={sortToState(view.sort)}
            onSortChange={(s) => set({ sort: s ? `${s.key}:${s.direction}` : null })}
            filtered={filtered}
            q={view.q || undefined}
            lastCount={remembered.rows}
            toolbar={
              <DataTable.Toolbar
                search={
                  <SearchField
                    ref={searchRef}
                    label="Search requests"
                    placeholder="Search requests"
                    width="var(--search-width)"
                    shortcut="/"
                    value={view.q}
                    onChange={(q) => set({ q: q || null })}
                    onClear={() => set({ q: null })}
                  />
                }
                rows={filterRow}
                trailing={exportMenu}
                columnsMenu={false}
                densityMenu={false}
              />
            }
            footer={
              <DataTable.Footer
                testId="feedback-footer"
                ariaLabel="Feedback status"
                filterNote={data && filtered ? `Filtered from ${data.counts.all} requests` : undefined}
                pagination={
                  data
                    ? {
                        total: data.total,
                        page: view.page,
                        pageSize: PAGE_SIZE,
                        noun: 'requests',
                        onPageChange: (page) => replaceUrlQuery({ page: page > 1 ? page : null }),
                      }
                    : undefined
                }
              />
            }
          />
        </div>
      )}
    </div>
  );
}

const FORMAT_GLYPH = { csv: 'sheet', xlsx: 'xgrid', json: 'braces', jsonl: 'braces-lines' } as const;

function ExportMenu({ disabled, onPick }: { disabled: boolean; onPick: (f: ExportFormat) => void }) {
  const trigger = (
    <Button
      variant="accent"
      size="sm"
      icon={<Icon name="download" size={12} />}
      isDisabled={disabled}
      data-testid="export-menu"
    >
      Export
    </Button>
  );
  if (disabled)
    return (
      <span className={styles.exportWrap} title="No requests to export" data-testid="export-disabled">
        {trigger}
      </span>
    );
  return (
    <DropdownMenu
      label="Export format"
      trigger={trigger}
      items={EXPORT_FORMATS.map((f) => ({
        id: f.id,
        label: f.label,
        icon: <ActionTile icon={FORMAT_GLYPH[f.id]} />,
      }))}
      onAction={(id) => onPick(id as ExportFormat)}
    />
  );
}

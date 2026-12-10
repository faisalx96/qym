/**
 * The feedback list before it loads (skeleton redesign): the page's header, filter row and table in their loading
 * state, with the row count and height the list had last time at this width. The route skeleton draws it while the
 * account or the page's chunk loads; the page itself draws the same pieces while the list loads.
 */
import { useContext, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AuthContext } from '@/features/shell/AuthContext';
import { useMediaQuery } from '@/features/shell/hooks';
import { constrained } from '@/features/shell/layout';
import { readLastShape } from '@/features/shell/skeletons/lastShape';
import { INERT } from '@/features/shell/skeletons/parts';
import { Bone, Button, DataTable, Icon, MultiSelect, PageHeader, SearchField, Select } from '@/ui';
import { DraftsStripSkeleton } from './DraftsStripSkeleton';
import { sortToState, viewFromParams } from './listModel';
import { RequestsTable } from './RequestsTable';
import styles from './feedback.module.css';

const FRAME_KEY = () => `qym:feedback-list-frame:${typeof window === 'undefined' ? 0 : window.innerWidth}`;

/** The list's last shape at this width: its rows, the table frame's height and the caller's draft count. */
export function readFrame(): { rows: number; height: number; drafts: number } {
  try {
    const v = JSON.parse(sessionStorage.getItem(FRAME_KEY()) ?? 'null') as {
      rows?: number;
      height?: number;
      drafts?: number;
    } | null;
    return {
      rows: Math.max(1, Number(v?.rows) || 8),
      height: Number(v?.height) || 0,
      drafts: Math.max(0, Number(v?.drafts) || 0),
    };
  } catch {
    return { rows: 8, height: 0, drafts: 0 };
  }
}

/** Remember part of the list's shape; the parts not given keep their stored value. */
export function writeFrame(patch: { rows?: number; height?: number; drafts?: number }) {
  try {
    const next = { ...readFrame(), ...patch };
    next.height = Math.round(next.height * 10) / 10;
    sessionStorage.setItem(FRAME_KEY(), JSON.stringify(next));
  } catch {
    /* storage can be unavailable */
  }
}

export const FEEDBACK_DESCRIPTION =
  "Everything people asked for, with the assistant's proposed priority and complexity. Admins triage.";

/** The header's count line while the list loads, so the header keeps its loaded height. */
export const FEEDBACK_META_LOADING = [<Bone key="a" w="10ch" />, <Bone key="b" w="6ch" />];

const noop = () => undefined;
const FACETS = ['Status', 'About', 'Project', 'Priority', 'Complexity'];

/** The whole list page in its loading state. */
export function FeedbackListSkeleton() {
  const [params] = useSearchParams();
  const view = viewFromParams(params);
  const auth = useContext(AuthContext);
  const isAdmin = auth?.isAdmin ?? readLastShape()?.admin ?? false;
  const phone = useMediaQuery('(max-width: 599px)');
  const [remembered] = useState(readFrame);
  return (
    <div className={`${constrained} ${styles.page}`} aria-busy="true" {...INERT}>
      <PageHeader
        title="Feedback"
        description={FEEDBACK_DESCRIPTION}
        meta={FEEDBACK_META_LOADING}
        actions={
          <Button variant="primary" icon={<Icon name="plus" size={12} />}>
            New feedback
          </Button>
        }
      />
      <DraftsStripSkeleton count={remembered.drafts} />
      <div
        className={styles.tableFrame}
        style={remembered.height ? { minBlockSize: remembered.height } : undefined}
      >
        <RequestsTable
          data={undefined}
          loading
          error={null}
          onRetry={noop}
          sort={sortToState(view.sort)}
          onSortChange={noop}
          filtered={false}
          lastCount={remembered.rows}
          toolbar={
            <DataTable.Toolbar
              search={
                <SearchField
                  label="Search requests"
                  placeholder="Search requests"
                  width="var(--search-width)"
                  hint="/"
                />
              }
              rows={
                phone ? (
                  <Button variant="neutral" icon={<Icon name="list" size={12} />}>
                    Filters
                  </Button>
                ) : (
                  <div className={styles.filterRow}>
                    <span className={styles.facets}>
                      {FACETS.map((f) => (
                        <MultiSelect
                          key={f}
                          label={f}
                          triggerVariant="bar"
                          items={[]}
                          value={new Set()}
                          onChange={noop}
                        />
                      ))}
                    </span>
                    <Select
                      label="Created by"
                      hideLabel
                      triggerVariant="bar"
                      items={[
                        { key: 'all', label: 'Everyone' },
                        { key: 'mine', label: 'Me' },
                      ]}
                      value={view.mine ? 'mine' : 'all'}
                      onChange={noop}
                    />
                  </div>
                )
              }
              trailing={
                isAdmin ? (
                  <Button variant="accent" size="sm" icon={<Icon name="download" size={12} />} isDisabled>
                    Export
                  </Button>
                ) : null
              }
              columnsMenu={false}
              densityMenu={false}
            />
          }
          footer={<DataTable.Footer testId="feedback-footer" ariaLabel="Feedback status" />}
        />
      </div>
    </div>
  );
}

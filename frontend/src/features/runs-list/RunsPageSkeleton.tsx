/**
 * The Runs page before the account or the project has loaded (skeleton redesign): the real RunsTable in its loading
 * state, with the column set this project last loaded with and the user's saved layout (hidden columns, order,
 * widths), so the header, toolbar and footer sit where the loaded page puts them.
 */
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { readPersisted } from '@/ui/DataTable/model';
import { useMediaQuery } from '@/features/shell/hooks';
import { Button, Text } from '@/ui';
import { KEYS, readLocal } from '@/lib/storage';
import { buildColumns } from './columns';
import { EMPTY_CTX, RunsCtx } from './context';
import { RunsTable } from './RunsTable';
import { useRunsToolbarParts } from './RunsToolbar';
import { readVisibleColumns } from './selection';
import { readLastColumns } from './useRunsData';
import { PAGE_SIZE, PAGE_SIZE_OPTIONS, parseSort, parseView } from './urlState';
import { FooterTrailing } from './StatusBar';
import styles from './RunsPage.module.css';

const noop = () => undefined;
const NONE = new Set<string>();
const PERM = { readOnly: true, canManage: false, isAdmin: false, meId: '' };

export function RunsPageSkeleton({
  slug,
  userId,
  scoped = false,
}: {
  slug: string;
  userId?: string | null;
  /** Inside a host page (a bookmark group), as RunsPage with a `scope`: no page heading, the host's padding. */
  scoped?: boolean;
}) {
  const [params] = useSearchParams();
  const view = useMemo(() => parseView(params), [params]);
  const scope = userId ?? readLocal(KEYS.lastUserId) ?? undefined;
  const { columns, defaultHidden } = useMemo(() => {
    const last = readLastColumns(slug);
    const trace = new Set<string>(
      last?.trace ? ['avg_tokens', 'avg_llm_calls', 'avg_tool_calls', 'tool_success_rate'] : [],
    );
    const options = {
      mainMetric: last?.mainMetric ?? null,
      withData: { experiment: last?.experiment ?? true, version: last?.version ?? true },
    };
    const visible = readVisibleColumns();
    const set = buildColumns(last?.metrics ?? [], trace, visible, null, options);
    const shown = new Set(set.visible.map((c) => c.id));
    return {
      columns: set.ordered,
      defaultHidden: new Set(set.all.filter((c) => !shown.has(c.id)).map((c) => c.id)),
    };
  }, [slug]);
  const hidden = useMemo(() => {
    const saved = scope ? readPersisted('runs.v2', scope).hidden : null;
    return saved ? new Set(saved) : null;
  }, [scope]);
  const n = Number(readLocal(KEYS.runsPageSize));
  const pageSize = PAGE_SIZE_OPTIONS.includes(n) ? n : PAGE_SIZE;
  const parts = useRunsToolbarParts({ view, facets: undefined, owners: {}, onChange: noop });
  // As on the page (C224): card mode has no Density menu and no Shortcuts button.
  const cards = useMediaQuery('(max-width: 639px)');
  return (
    <RunsCtx.Provider value={{ ...EMPTY_CTX, slug }}>
      <div
        className={styles.runs}
        data-scoped={scoped ? '' : undefined}
        aria-busy="true"
        {...({ inert: '' } as Record<string, string>)}
      >
        {scoped ? null : (
          <Text variant="title" as="h1" className={styles.srOnly}>
            Runs
          </Text>
        )}
        <RunsTable
          slug={slug}
          rows={[]}
          columns={columns}
          defaultHidden={hidden ?? defaultHidden}
          storageScope={scope}
          sort={parseSort(view.sort)}
          onSort={noop}
          selectMode={false}
          selected={NONE}
          onToggleSelect={noop}
          onSelectPage={noop}
          expanded={NONE}
          onToggleExpand={noop}
          focusedIndex={-1}
          onFocusIndex={noop}
          onOpen={noop}
          perm={PERM}
          onAction={noop}
          onSignalDetails={noop}
          loading
          className={styles.table}
          toolbar={{
            search: parts.search,
            filters: parts.filters,
            rows: parts.rows,
            trailing: <Button variant="neutral">Select</Button>,
            densityMenu: cards ? false : undefined,
          }}
          footer={{
            pagination: {
              total: 0,
              page: 1,
              pageSize,
              noun: 'runs',
              pageSizeOptions: PAGE_SIZE_OPTIONS,
              onPageSizeChange: noop,
              onPageChange: noop,
            },
            trailing: (
              <FooterTrailing updatedAt={null} freshness={undefined} onHelp={cards ? undefined : noop} />
            ),
          }}
        />
      </div>
    </RunsCtx.Provider>
  );
}

/**
 * Round 27 (D5b): "Other runs" from the Compare menu. A dialog lists the runs the viewer can read (the runs list
 * query, so the server applies access), newest first: the same task and dataset by default, or every run of the
 * project. Search ("/" focuses it) asks the server; "Show N more" asks for the next page. This run is ticked, locked
 * and the baseline unless the person picks another; the compare takes 20 runs at most (MAX_COMPARE_RUNS). A run
 * still running with no finished item cannot be ticked and says why in its row; a failed run with items can.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useModelIndex, useRunsPage } from '@/api/dashboard';
import type { RunRow } from '@/api/dashboardTypes';
import { projectPath } from '@/app/routes';
import { formatDateParts } from '@/lib/format';
import { formatPercent, metricDirection, type MetricDirection } from '@/lib/metrics';
import { DEFAULT_SORT } from '@/lib/runs-order';
import { MAX_COMPARE_RUNS } from '@/features/compare/lib/refs';
import { BaselineTag } from '@/features/compare/components/RunTag';
import { modelKeyOf, modelSlot, plainModelName, type Series } from '@/features/runs-list/model';
import {
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Icon,
  LinkButton,
  ModelTag,
  RunStatusBadge,
  ScoreValue,
  SearchField,
  SegmentedControl,
  Select,
  Tag,
  Text,
  UserName,
  type Column,
} from '@/ui';
import { useDebounced } from '../hooks/useItemSearch';
import { commitState, pickedText, RUN_PICKER_PAGE, runPickReason, runsCompareUrl } from '../lib/compareMenu';
import type { RunModel } from '../lib/runModel';
import styles from './CompareMenu.module.css';

type Key = string | number;
export type RunScope = 'same' | 'project';

export interface PickerRun {
  run_id: string;
  name: string;
}

const runName = (r: Pick<RunRow, 'external_run_id' | 'run_name' | 'run_id'>) =>
  r.external_run_id || r.run_name || r.run_id.slice(0, 8);

export function RunPicker({
  open,
  onClose,
  slug,
  self,
  task,
  dataset,
  scopeText,
  compareRoute,
  model,
  selectedMetric,
  defaultScope,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  self: PickerRun;
  task: string | null;
  /** The runs list's dataset filter value (name, or name␟version). */
  dataset: string;
  scopeText: string;
  compareRoute: string;
  model: RunModel;
  selectedMetric: string | null;
  defaultScope: RunScope;
}) {
  const navigate = useNavigate();
  const modelIndex = useModelIndex(slug);
  const [scope, setScope] = useState<RunScope>(defaultScope);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 250);
  const [limit, setLimit] = useState(RUN_PICKER_PAGE);
  // Ticked runs by id: their names stay known when a search hides their rows.
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [baseChoice, setBaseChoice] = useState<string | null>(null);
  const filters =
    scope === 'same' && task
      ? { tasks: [task], ...(dataset ? { datasets: [dataset] } : {}), ...(q ? { q } : {}) }
      : q
        ? { q }
        : {};
  const page = useRunsPage(
    { project_slug: slug, filters, sort: DEFAULT_SORT, limit, offset: 0 },
    { enabled: open && !!slug },
  );
  const rows = useMemo(() => page.data?.rows ?? [], [page.data]);
  // total_runs counts the runs that match the filters; total_count is the whole project
  const total = page.data?.total_runs ?? 0;
  const others = rows.some((r) => r.run_id === self.run_id) ? total - 1 : total;
  const more = Math.min(RUN_PICKER_PAGE, Math.max(0, total - rows.length));
  const ticked = [self.run_id, ...picked.keys()];
  const full = ticked.length >= MAX_COMPARE_RUNS;
  const baseline = baseChoice && ticked.includes(baseChoice) ? baseChoice : self.run_id;
  const commit = commitState(ticked.length, 'run');
  const metric =
    selectedMetric && model.metricNames.includes(selectedMetric)
      ? selectedMetric
      : (model.metricNames[0] ?? null);
  const selected = new Set<Key>(ticked);

  const reset = () => {
    setPicked(new Map());
    setBaseChoice(null);
    setSearch('');
    setLimit(RUN_PICKER_PAGE);
    setScope(defaultScope);
  };
  const close = () => {
    reset();
    onClose();
  };
  const onChange = (keys: Set<Key>) => {
    const next = new Map<string, string>();
    // keep ticked runs the current list does not show; take the shown ones from the table's new set
    const shown = new Set(rows.map((r) => r.run_id));
    for (const [id, name] of picked) if (!shown.has(id)) next.set(id, name);
    const want = rows.filter((r) => r.run_id !== self.run_id && keys.has(r.run_id) && !runPickReason(r));
    // runs ticked before stay; new ones join in list order while the compare has room (this run counts as one)
    for (const r of want) if (picked.has(r.run_id)) next.set(r.run_id, runName(r));
    for (const r of want)
      if (!next.has(r.run_id) && next.size + 1 < MAX_COMPARE_RUNS) next.set(r.run_id, runName(r));
    setPicked(next);
  };
  const go = () => {
    if (ticked.length < 2) return;
    navigate(runsCompareUrl(compareRoute, ticked, baseline));
  };

  const columns: Column<RunRow>[] = [
    {
      id: 'name',
      header: 'Run',
      flex: true,
      minWidth: 220,
      cell: (r) => {
        const mine = r.run_id === self.run_id;
        const reason = mine ? null : runPickReason(r);
        return (
          <span className={styles.nameCell}>
            <span data-id="">{runName(r)}</span>
            {mine ? <Tag>This run</Tag> : null}
            {baseline === r.run_id ? <BaselineTag /> : null}
            {reason ? <span className={styles.reason}>{reason}</span> : null}
          </span>
        );
      },
    },
    {
      id: 'model',
      header: 'Model',
      width: 170,
      cell: (r) => {
        const key = modelKeyOf(r);
        return (
          <ModelTag
            name={plainModelName(key)}
            title={r.model_name}
            series={modelIndex ? (modelSlot(key, modelIndex) as Series) : undefined}
            reasoning={key.endsWith('|||reasoning')}
          />
        );
      },
    },
    {
      id: 'started',
      header: 'Started',
      type: 'date',
      width: 170,
      cell: (r) => {
        const d = formatDateParts(r.timestamp);
        return (
          <time dateTime={r.timestamp} title={d.full}>
            {d.date} · {d.time}
          </time>
        );
      },
    },
    {
      id: 'owner',
      header: 'Owner',
      width: 150,
      cell: (r) => <UserName id={r.owner?.id} name={r.owner?.display_name} email={r.owner?.email} />,
    },
    ...(metric
      ? [
          {
            id: `metric:${metric}`,
            header: metric,
            type: 'score',
            align: 'center',
            width: 120,
            cell: (r: RunRow) => {
              const v = r.metric_averages?.[metric];
              return typeof v === 'number' ? (
                <ScoreValue
                  variant="plain"
                  value={v}
                  type={model.metricTypes[metric]}
                  direction={metricDirection(r.metric_specs?.[metric]) as MetricDirection}
                  digits={1}
                  text={
                    model.metricTypes[metric] === 'numeric'
                      ? String(Math.round(v * 10) / 10)
                      : formatPercent(v, 1)
                  }
                />
              ) : (
                <span className={styles.muted}>—</span>
              );
            },
          } satisfies Column<RunRow>,
        ]
      : []),
    {
      id: 'items',
      header: 'Items',
      type: 'number',
      width: 80,
      cell: (r) => <span>{r.total_items ?? 0}</span>,
    },
    {
      id: 'status',
      header: 'Status',
      width: 130,
      cell: (r) => <RunStatusBadge status={r.status} />,
    },
  ];

  const nothing = !page.isLoading && !others && !q;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? undefined : close())}
      size="xl"
      title="Compare with other runs"
      description={
        scope === 'same' && task
          ? `Runs of ${scopeText}, newest first. This run is in the compare and is the baseline, unless you pick another baseline below.`
          : 'Runs of this project, newest first. This run is in the compare and is the baseline, unless you pick another baseline below.'
      }
      data-testid="run-picker"
      footer={
        <div className={styles.footer}>
          <span className={styles.inlineLabel}>
            <span aria-hidden="true">Baseline</span>
            <Select
              label="Baseline"
              hideLabel
              value={baseline}
              onChange={(k) => setBaseChoice(k == null ? null : String(k))}
              items={ticked.map((id) => ({
                key: id,
                label: id === self.run_id ? `${self.name} (this run)` : (picked.get(id) ?? id),
              }))}
              isDisabled={ticked.length < 2}
              width="max-content"
            />
          </span>
          <Text variant="sm" tone="muted" data-testid="run-picker-count">
            {pickedText(ticked.length, null, 'run', MAX_COMPARE_RUNS)}
          </Text>
          <span className={styles.footerEnd}>
            <Button variant="neutral" size="md" onPress={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Icon name="split" size={12} />}
              isDisabled={!!commit.reason}
              disabledReason={commit.reason ?? undefined}
              onPress={go}
              data-testid="run-picker-compare"
            >
              {commit.label}
            </Button>
          </span>
        </div>
      }
    >
      <div className={styles.body}>
        <div className={styles.bar}>
          <SearchField
            label="Search runs"
            placeholder="Search name, model or owner"
            width="var(--search-width)"
            shortcut="/"
            value={search}
            onChange={(v) => {
              setSearch(v);
              setLimit(RUN_PICKER_PAGE);
            }}
          />
          {task ? (
            <SegmentedControl<RunScope>
              label="Runs to list"
              value={scope}
              onChange={(s) => {
                setScope(s);
                setLimit(RUN_PICKER_PAGE);
              }}
              options={[
                { value: 'same', label: 'Same task and dataset' },
                { value: 'project', label: 'All runs of this project' },
              ]}
            />
          ) : null}
          <Text variant="sm" tone="muted" className={styles.barEnd}>
            {page.isLoading ? 'Loading runs' : `${others} other ${others === 1 ? 'run' : 'runs'}`}
          </Text>
        </div>
        {nothing ? (
          <EmptyState
            compact
            icon={<Icon name="list" size={20} />}
            title={
              scope === 'same' && task ? `No other runs of ${scopeText}` : 'No other runs in this project'
            }
            body={
              scope === 'same' && task
                ? 'Show all runs of this project, or compare runs from the runs list.'
                : 'A compare needs a second run. Start one, then compare.'
            }
            action={
              <LinkButton to={projectPath(slug)} size="sm" variant="neutral">
                Open the runs list
              </LinkButton>
            }
          />
        ) : (
          <>
            <DataTable<RunRow>
              aria-label={scope === 'same' && task ? 'Runs of this task and dataset' : 'Runs of this project'}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.run_id}
              selection={{
                selected,
                onChange,
                isDisabled: (r) =>
                  r.run_id === self.run_id || !!runPickReason(r) || (full && !picked.has(r.run_id)),
              }}
              selectAllLabel="Select the runs on this page"
              rowLabel={(r) => runName(r)}
              selectOnRowClick
              groupBand={false}
              density="compact"
              densityLocked
              columnMenu={false}
              stickyHeader={false}
              loading={page.isLoading}
              empty={page.isError ? 'Could not load the runs.' : `No run matches “${q}”.`}
            />
            {more > 0 ? (
              <div className={styles.more}>
                <Button size="sm" variant="neutral" onPress={() => setLimit((n) => n + RUN_PICKER_PAGE)}>
                  Show {more} more
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}

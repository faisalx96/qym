/**
 * Round 27 (D5b): "Passes of this run" from the Compare menu. A dialog lists the run's passes with their scores,
 * latency and errors; the person ticks 2 to 20 passes (MAX_COMPARE_PASSES, the compare view's column limit) and picks
 * the baseline (the first ticked pass unless changed). The list scrolls inside the dialog; Select all ticks the first
 * 20 passes that have a finished item, Clear unticks all.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePassesQuery } from '@/api/runs';
import { formatPercent, type MetricDirection } from '@/lib/metrics';
import { BaselineTag } from '@/features/compare/components/RunTag';
import { BoltLabel } from '@/features/runs-list/cells';
import { Button, DataTable, Dialog, Icon, ScoreValue, Select, Text, type Column } from '@/ui';
import {
  clampSelection,
  commitState,
  MAX_COMPARE_PASSES,
  passCompareUrl,
  pickedText,
} from '../lib/compareMenu';
import { latencyLabel } from '../lib/rowDisplay';
import type { RunModel } from '../lib/runModel';
import type { PassSummary } from '../types';
import styles from './CompareMenu.module.css';

type Key = string | number;

/** Metrics the picker shows: the page's metric first, then the next ones, three at most (a dialog, not the report). */
export function pickerMetrics(names: string[], selected: string | null, max = 3): string[] {
  const first = selected && names.includes(selected) ? [selected] : [];
  return first.concat(names.filter((m) => m !== selected)).slice(0, max);
}

/** A pass with no finished item has nothing to compare yet. */
export function passPickReason(p: Pick<PassSummary, 'completed_count' | 'error_count'>): string | null {
  return (p.completed_count ?? 0) + (p.error_count ?? 0) > 0 ? null : 'No item finished yet';
}

function metricText(model: RunModel, m: string, v: number): string {
  return model.metricTypes[m] === 'numeric' ? String(Math.round(v * 10) / 10) : formatPercent(v, 1);
}

export function PassPicker({
  open,
  onClose,
  runId,
  runName,
  scopeText,
  compareRoute,
  model,
  selectedMetric,
}: {
  open: boolean;
  onClose: () => void;
  runId: string;
  runName: string;
  scopeText: string;
  compareRoute: string;
  model: RunModel;
  selectedMetric: string | null;
}) {
  const navigate = useNavigate();
  const query = usePassesQuery(runId, open);
  const passes = useMemo(
    () => [...(query.data?.passes ?? [])].sort((a, b) => a.pass_number - b.pass_number),
    [query.data],
  );
  const order = useMemo(() => passes.filter((p) => !passPickReason(p)).map((p) => p.pass_number), [passes]);
  const [selected, setSelected] = useState<Set<Key>>(new Set());
  const [baseChoice, setBaseChoice] = useState<number | null>(null);
  const ticked = order.filter((n) => selected.has(n));
  const baseline = baseChoice != null && ticked.includes(baseChoice) ? baseChoice : (ticked[0] ?? null);
  const full = ticked.length >= MAX_COMPARE_PASSES;
  const setTicked = (keys: Iterable<Key>) =>
    setSelected(clampSelection<Key>(keys, order, MAX_COMPARE_PASSES));
  const metrics = pickerMetrics(model.metricNames, selectedMetric);
  const commit = commitState(ticked.length, 'pass');
  const close = () => {
    setSelected(new Set());
    setBaseChoice(null);
    onClose();
  };
  const go = () => {
    if (baseline == null || ticked.length < 2) return;
    navigate(passCompareUrl(compareRoute, runId, ticked, baseline));
  };
  const columns: Column<PassSummary>[] = [
    {
      id: 'pass',
      header: 'Pass',
      width: 220,
      // content fit measures the cell before a pass is ticked: keep room for the Baseline tag
      minWidth: 200,
      sort: { key: 'pass', first: 'asc', compare: (a, b) => a.pass_number - b.pass_number },
      cell: (p) => {
        const reason = passPickReason(p);
        return (
          <span className={styles.nameCell}>
            <span>Pass {p.pass_number}</span>
            {baseline === p.pass_number ? <BaselineTag /> : null}
            {reason ? <span className={styles.reason}>{reason}</span> : null}
          </span>
        );
      },
    },
    ...metrics.map<Column<PassSummary>>((m) => ({
      id: `metric:${m}`,
      header: m,
      type: 'score',
      align: 'center',
      flex: true,
      minWidth: 110,
      cell: (p) => {
        const v = p.metric_means?.[m];
        return typeof v === 'number' ? (
          <ScoreValue
            variant="plain"
            value={v}
            type={model.metricTypes[m]}
            direction={(model.metricDirections[m] ?? null) as MetricDirection}
            digits={1}
            text={metricText(model, m, v)}
          />
        ) : (
          <span className={styles.muted}>—</span>
        );
      },
    })),
    {
      id: 'latency',
      header: <BoltLabel label="Avg latency" />,
      label: 'Avg latency',
      type: 'duration',
      width: 130,
      cell: (p) => (p.avg_latency_ms != null ? latencyLabel(p.avg_latency_ms) : '—'),
    },
    {
      id: 'errors',
      header: 'Errors',
      type: 'number',
      width: 90,
      cell: (p) => <span className={p.error_count ? styles.danger : undefined}>{p.error_count ?? 0}</span>,
    },
  ];
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? undefined : close())}
      size="data"
      title="Compare passes of this run"
      description={`${runName} ran ${scopeText} ${passes.length || model.samples} times. Tick the passes to compare. The first ticked pass is the baseline.`}
      data-testid="pass-picker"
      footer={
        <div className={styles.footer}>
          <span className={styles.inlineLabel}>
            <span aria-hidden="true">Baseline</span>
            <Select
              label="Baseline"
              hideLabel
              value={baseline == null ? null : String(baseline)}
              onChange={(k) => setBaseChoice(k == null ? null : Number(k))}
              items={ticked.map((n) => ({ key: String(n), label: `Pass ${n}` }))}
              placeholder="First ticked pass"
              isDisabled={ticked.length < 2}
              width="max-content"
            />
          </span>
          <Text variant="sm" tone="muted" data-testid="pass-picker-count">
            {pickedText(ticked.length, passes.length, 'pass', MAX_COMPARE_PASSES)}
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
              data-testid="pass-picker-compare"
            >
              {commit.label}
            </Button>
          </span>
        </div>
      }
    >
      <div className={styles.body}>
        <div className={styles.bar}>
          <Button
            size="sm"
            variant="neutral"
            onPress={() => setTicked(order)}
            isDisabled={ticked.length === Math.min(order.length, MAX_COMPARE_PASSES)}
          >
            {order.length > MAX_COMPARE_PASSES ? `Select the first ${MAX_COMPARE_PASSES}` : 'Select all'}
          </Button>
          <Button size="sm" variant="neutral" onPress={() => setTicked([])} isDisabled={!ticked.length}>
            Clear
          </Button>
        </div>
        <DataTable<PassSummary>
          aria-label="Passes of this run"
          columns={columns}
          rows={passes}
          rowKey={(p) => p.pass_number}
          selection={{
            selected,
            onChange: setTicked,
            // at the limit, an unticked pass cannot be ticked (the footer says why)
            isDisabled: (p) => !!passPickReason(p) || (full && !selected.has(p.pass_number)),
          }}
          selectAllLabel={
            order.length > MAX_COMPARE_PASSES
              ? `Select the first ${MAX_COMPARE_PASSES} passes`
              : 'Select all passes'
          }
          rowLabel={(p) => `Pass ${p.pass_number}`}
          selectOnRowClick
          groupBand={false}
          density="compact"
          densityLocked
          columnMenu={false}
          stickyHeader={false}
          sort={{ key: 'pass', direction: 'asc' }}
          allowUnsorted
          loading={query.isLoading}
          empty={query.isError ? 'Could not load the passes of this run.' : 'This run has no passes yet.'}
        />
      </div>
    </Dialog>
  );
}

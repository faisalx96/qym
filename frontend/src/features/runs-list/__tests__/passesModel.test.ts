import { beforeEach, describe, expect, it } from 'vitest';
import type { RunPass } from '@/api/dashboardTypes';
import {
  issuesSummaryText,
  passIssues,
  passProgress,
  passRowsView,
  readStoredMetric,
  writeStoredMetric,
} from '../passes/model';

const pass = (n: number, status: string) => ({ pass_number: n, status }) as unknown as RunPass;

describe('passRowsView', () => {
  it('lists started passes and folds the waiting ones into one line', () => {
    const { rows } = passRowsView([pass(1, 'completed'), pass(2, 'running')], 5, 'RUNNING');
    expect(rows.filter((r) => r.kind === 'pass')).toHaveLength(2);
    expect(rows.at(-1)).toMatchObject({ kind: 'queued', first: 3, last: 5, count: 3, notRun: false });
  });
  it('says "not run" once the run ended without them', () => {
    const { rows } = passRowsView([pass(1, 'completed')], 3, 'FAILED');
    expect(rows.at(-1)).toMatchObject({ kind: 'queued', notRun: true });
  });
  it('shows a Scoring pass as its own row, and the terminal status once the run ended', () => {
    const live = passRowsView([pass(1, 'scoring'), pass(2, 'running')], 2, 'RUNNING');
    expect(live.rows.map((r) => (r.kind === 'pass' ? r.status : r.kind))).toEqual(['scoring', 'running']);
    const stopped = passRowsView([pass(1, 'scoring'), pass(2, 'running')], 2, 'STOPPED');
    expect(stopped.rows.map((r) => (r.kind === 'pass' ? r.status : r.kind))).toEqual(['stopped', 'stopped']);
  });
  it('keeps the next pass a Running row while the earlier pass still scores (its tasks run: two passes run)', () => {
    const { rows } = passRowsView(
      [
        pass(1, 'completed'),
        pass(2, 'completed'),
        pass(3, 'running'),
        pass(4, 'running'),
        pass(5, 'pending'),
      ],
      12,
      'RUNNING',
    );
    const shown = rows.flatMap((r) => (r.kind === 'pass' ? [[r.pass.pass_number, r.status]] : []));
    expect(shown).toEqual([
      [1, 'completed'],
      [2, 'completed'],
      [3, 'running'],
      [4, 'running'],
    ]);
    expect(rows.at(-1)).toMatchObject({ kind: 'queued', first: 5, last: 12, count: 8 });
  });
});

describe('passProgress', () => {
  const live = (over: Partial<RunPass>) =>
    ({ pass_number: 4, items_total: 148, completed_count: 0, ...over }) as RunPass;
  it('names both counts while the tasks of a running pass run ahead of its scores', () => {
    expect(passProgress(live({ items_started: 37 }), 'running')).toMatchObject({
      done: 0,
      total: 148,
      ahead: 37,
      unit: 'scored',
      aheadUnit: 'run',
      label: 'Pass 4, run 37 of 148, scored 0 of 148',
    });
    expect(passProgress(live({ items_started: 37 }), 'running')?.title).toMatch(
      /^Pass 4: 37 of 148 tasks started, 0 items done \(scored or failed\)\. Metrics score outputs in the order/,
    );
  });
  it('keeps "items done/total" when every started item is done', () => {
    expect(passProgress(live({ items_started: 90, completed_count: 90 }), 'running')).toMatchObject({
      done: 90,
      ahead: null,
      unit: 'items',
      aheadUnit: null,
      title: '',
    });
  });
  it('a scoring pass: its scored count as text, every run task as the lighter fill', () => {
    expect(passProgress(live({ items_started: 148, completed_count: 90 }), 'scoring')).toMatchObject({
      done: 90,
      ahead: 148,
      unit: 'items',
      aheadUnit: null,
      label: 'Pass 4, every task ran, items 90 of 148 scored',
    });
  });
  it('without a started count (an older server) shows the done count only', () => {
    expect(passProgress(live({}), 'running')).toMatchObject({ ahead: null, unit: 'items' });
  });
  it('is null for a pass that is not live, or with no item total', () => {
    expect(passProgress(live({ items_started: 3 }), 'completed')).toBeNull();
    expect(passProgress(live({ items_started: 3, items_total: 0 }), 'running')).toBeNull();
  });
});

describe('passIssues', () => {
  it('is empty for a clean pass', () => {
    expect(passIssues({} as never)).toEqual([]);
    expect(issuesSummaryText([])).toBe('');
  });
  it('orders task errors, metric errors and retries and keeps the tooltip wording', () => {
    const issues = passIssues({ task_error_count: 1, metric_error_count: 2, retry_count: 3 } as never);
    expect(issues.map((i) => i.kind)).toEqual(['task', 'metric', 'retry']);
    expect(issues.map((i) => i.tone)).toEqual(['danger', 'warning', 'info']);
    expect(issuesSummaryText(issues)).toBe('1 task error, 2 metric errors, 3 retries');
  });
});

describe('remembered metric', () => {
  beforeEach(() => sessionStorage.clear());
  it('round-trips per project', () => {
    expect(readStoredMetric('a')).toBeNull();
    writeStoredMetric('a', 'accuracy');
    expect(readStoredMetric('a')).toBe('accuracy');
    expect(readStoredMetric('b')).toBeNull();
  });
});

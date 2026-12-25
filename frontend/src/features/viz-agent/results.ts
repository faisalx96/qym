import { traceHref } from '@/features/live/components/turn/presentation';
import type { StateTagTone } from '@/ui';
import type { Chart, ChartTheme, RunResult, SideDetail, State, ToolRef, Verdict } from './types';

export const chartThemeLabel: Record<ChartTheme, string> = {
  account: 'Same as the Insightor account',
  default: 'Insightor default',
  gold: 'Gold',
  executive: 'Executive',
};

export const stateLabel: Record<State, string> = {
  good: 'Good',
  problems: 'Has problems',
  wrong: 'Wrong',
  not_judged: 'Not judged',
};
export const stateTone: Record<State, StateTagTone> = {
  good: 'success',
  problems: 'warning',
  wrong: 'danger',
  not_judged: 'neutral',
};

export const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
export const questions = (n: number) => `${n} question${n === 1 ? '' : 's'}`;
export const toolName = (tool: ToolRef) => tool.name.replace(/ charts?$/i, '') || tool.name;
export const versionLabel = (version: string) => (/^v/i.test(version) ? version : `v${version}`);

export function verdictLabel(verdict: Verdict, tools: ToolRef[], compare: boolean) {
  switch (verdict) {
    case 'a_better':
      return compare ? 'Got worse' : `${tools[0] ? toolName(tools[0]) : 'First'} better`;
    case 'b_better':
      return compare ? 'Got better' : `${tools[1] ? toolName(tools[1]) : 'Second'} better`;
    case 'both_good':
      return 'Both good';
    case 'both_bad':
      return 'Both bad';
    case 'not_comparable':
      return 'Not compared';
  }
}

export const verdictTone: Record<Verdict, StateTagTone> = {
  a_better: 'warning',
  b_better: 'success',
  both_good: 'neutral',
  both_bad: 'danger',
  not_comparable: 'neutral',
};

export type Count = { key: State | Verdict; label: string; count: number; tone: StateTagTone };

export function resultCounts(result: RunResult, compare = false): Count[] {
  if (result.kind === 'single') {
    const keys: State[] = ['good', 'problems', 'wrong', 'not_judged'];
    return keys
      .filter((key) => key !== 'not_judged' || result.counts[key])
      .map((key) => ({
        key,
        label: stateLabel[key],
        count: result.counts[key],
        tone: stateTone[key],
      }));
  }
  const keys: Verdict[] = compare ? ['b_better', 'a_better'] : ['a_better', 'b_better'];
  keys.push('both_good', 'both_bad');
  if (result.counts.not_comparable) keys.push('not_comparable');
  return keys.map((key) => ({
    key,
    label: verdictLabel(key, [result.a, result.b], compare),
    count: result.counts[key],
    tone: verdictTone[key],
  }));
}

export function headline(result: RunResult, compare: boolean) {
  const { total } = result;
  if (result.kind === 'single') {
    const { good, problems, wrong, not_judged: missing } = result.counts;
    return [
      `${result.tool.label} gave good charts for ${good} of ${questions(total)}.`,
      `${problems} ${problems === 1 ? 'has' : 'have'} problems, ${wrong} ${wrong === 1 ? 'is' : 'are'} wrong.`,
      ...(missing ? [`${missing} ${missing === 1 ? 'was' : 'were'} not judged.`] : []),
    ];
  }
  const { a_better: a, b_better: b, not_comparable: missing } = result.counts;
  if (missing === total) return ['None of these questions could be compared.'];
  if (compare) return [`${b} of ${questions(total)} got better.`, `${a} got worse.`];
  return [
    `${toolName(result.a)} did better on ${a} of ${questions(total)}.`,
    `${toolName(result.b)} did better on ${b}.`,
  ];
}

export function chartHref(value: string | null) {
  if (!value || !/^https?:\/\/[^/]/i.test(value) || /[\s\\]/.test(value)) return null;
  return traceHref(value);
}

export function defaultChartView(chart: Pick<Chart, 'marks' | 'state' | 'failure'>): 'live' | 'picture' {
  return chart.marks.length || chart.failure || chart.state === 'wrong' || chart.state === 'problems'
    ? 'picture'
    : 'live';
}

export function unanswered(chart: Chart) {
  return chart.state === 'not_judged' && !chart.delivered && !!chart.failure;
}

export function askSummary(side: SideDetail) {
  const types = side.types.map(({ label, count }) => `${label.toLowerCase()} ${times(count)}`);
  const missing = side.charts.filter(unanswered).length;
  if (missing) types.push(`no answer ${times(missing)}`);
  const changed = side.steady === 'different' || side.steady === 'changed';
  return (
    `Asked ${times(side.charts.length)}${types.length ? ': ' + types.join(', ') : ''}.` +
    (changed ? ' The chart type is not steady.' : side.steady === 'same' ? ' The chart type is steady.' : '')
  );
}

export function scoreSummary(side: SideDetail) {
  const scores = side.scores.filter((n): n is number => n != null);
  const values = new Intl.ListFormat('en-GB').format(scores.map(String));
  const score =
    side.score == null
      ? 'No score.'
      : `Score ${side.score}${scores.length > 1 ? ': the average of ' + values : ''}.`;
  const judged = side.charts.filter((chart) => chart.state !== 'not_judged').length;
  const state =
    side.state === 'good' && judged > 1
      ? `Good, because at least ${Math.floor(judged / 2) + 1} of ${judged} are good.`
      : `${stateLabel[side.state]}.`;
  return `${score} ${state}`;
}

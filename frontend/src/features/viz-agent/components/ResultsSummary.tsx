import { Card, CardTitle, ChartTooltipHost, Icon, Mark, StatStrip, type IconName } from '@/ui';
import { useVizFilters } from '../filters';
import { headline, resultCounts, type Count } from '../results';
import type { FaultRow, RunResult } from '../types';
import s from '../viz.module.css';

const icons: Record<Count['key'], IconName> = {
  a_better: 'chevron-left',
  b_better: 'chevron-right',
  both_good: 'check',
  both_bad: 'close',
  not_comparable: 'minus',
  good: 'check',
  problems: 'minus',
  wrong: 'close',
  not_judged: 'info',
};

export function ResultBar({ counts }: { counts: Count[] }) {
  const visible = counts.filter(({ count }) => count > 0);
  if (!visible.length) return null;
  return (
    <div
      className={s.segments}
      role="img"
      aria-label={visible.map((item) => `${item.label} ${item.count}`).join(', ')}
    >
      {visible.map(({ key, tone, count, label }) => (
        <span
          key={key}
          title={`${label} · ${count}`}
          className={s.fill}
          data-tone={tone}
          style={{ flex: count }}
        />
      ))}
    </div>
  );
}

export function ResultsSummary({
  result,
  faults,
  compare = false,
}: {
  result: RunResult;
  faults: FaultRow[];
  compare?: boolean;
}) {
  const { filter, filters } = useVizFilters();
  const counts = resultCounts(result, compare);
  const tools = result.kind === 'pair' ? [result.a, result.b] : [result.tool];
  const labels = tools
    .map((tool, i) => ({
      key: compare ? (i ? 'b' : 'a') : tool.key,
      label: compare ? (i ? 'After' : 'Before') : tool.label,
      series: (i || (!compare && tools.length === 1 && tool.key === 'new') ? 2 : 1) as 1 | 2,
    }))
    .filter(({ key }) => faults.some((row) => row.counts[key]));
  const max = Math.max(1, ...faults.flatMap((row) => labels.map(({ key }) => row.counts[key] ?? 0)));
  const title = compare
    ? 'Did the charts get better?'
    : result.kind === 'pair'
      ? 'Which charts did better?'
      : 'How good are these charts?';
  return (
    <div className={s.summary}>
      <div className={s.outcomes}>
        <Card fill>
          <div className={s.headline}>
            <CardTitle title={title} />
            <div className={s.answer}>
              {headline(result, compare).map((sentence) => (
                <span key={sentence}>{sentence}</span>
              ))}
            </div>
            <ResultBar counts={counts} />
            <div className={s.row}>
              {counts
                .filter(({ count }) => count > 0)
                .map(({ key, tone, label }) => (
                  <span className={s.legend} key={key}>
                    <span className={s.swatch} data-tone={tone} />
                    {label}
                  </span>
                ))}
            </div>
          </div>
        </Card>
        <StatStrip
          pairs
          aria-label="Filter by result"
          items={counts.map(({ key, tone, count, label }) => ({
            key,
            label,
            tone,
            icon: (
              <Icon
                name={
                  compare && key === 'a_better'
                    ? 'chevron-down'
                    : compare && key === 'b_better'
                      ? 'chevron-up'
                      : icons[key]
                }
                size={14}
              />
            ),
            value: (
              <>
                {count} <span className={s.muted}>of {result.total}</span>
              </>
            ),
            isSelected: filters.result === key,
            onPress: () => filter('result', key),
          }))}
        />
      </div>
      <Card>
        <CardTitle
          title="What goes wrong most"
          description="Questions with each fault. Select a row to filter."
        />
        {faults.length === 0 ? (
          <p>No faults found.</p>
        ) : (
          <ChartTooltipHost className={s.faults}>
            <div className={s.fault} data-pair={labels.length === 2}>
              <span />
              {labels.map((item) => (
                <span key={item.key} className={s.legend}>
                  <span data-series={item.series} className={s.swatch} />
                  {item.label}
                </span>
              ))}
            </div>
            {faults.map((row) => (
              <Mark
                as="button"
                key={row.key}
                className={s.fault}
                data-pair={labels.length === 2}
                isSelected={filters.fault === row.key}
                onPick={() => filter('fault', row.key)}
              >
                <span>{row.label}</span>
                {labels.map((item) => (
                  <span key={item.key} className={s.barValue}>
                    <span className={s.track}>
                      <span
                        className={s.fill}
                        data-series={item.series}
                        style={{ width: `${((row.counts[item.key] ?? 0) / max) * 100}%` }}
                      />
                    </span>
                    <span style={{ width: `${String(max).length}ch` }}>{row.counts[item.key] ?? 0}</span>
                  </span>
                ))}
              </Mark>
            ))}
          </ChartTooltipHost>
        )}
      </Card>
    </div>
  );
}

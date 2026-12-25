import { useState } from 'react';
import { Focusable } from 'react-aria-components';
import { useVizChartPage, vizPictureUrl } from '@/api/vizAgent';
import { Name } from '@/features/performance/components/shared/Name';
import { useMeasuredWidth } from '@/features/run-detail/components/charts/Charts';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { textDirAttrs } from '@/lib/text';
import {
  Card,
  CardTitle,
  EmptyState,
  InlineNotice,
  SegmentedControl,
  Skeleton,
  StateTag as Tag,
  Tooltip,
} from '@/ui';
import { askSummary, defaultChartView, scoreSummary, stateLabel, times, unanswered } from '../results';
import type { Chart, JudgeItem, JudgeView, Mark, SideDetail } from '../types';
import { Score, StateTag, ToolTag } from './shared';
import s from '../viz.module.css';
import c from './chart.module.css';

const items: Record<JudgeItem, string> = {
  answers: 'Does it answer the question?',
  type: 'Is the chart type right?',
  clear: 'Is it easy to read?',
  title: 'Is the title right?',
};
const readingLabels = ['Overall', 'Answers', 'Type', 'Clear', 'Title'];
const itemKeys = Object.keys(items) as JudgeItem[];
const answer = (score: number | undefined) =>
  score == null ? 'No answer' : score === 100 ? 'Yes' : score === 0 ? 'No' : 'Partly';

function Readings({ judge }: { judge: JudgeView }) {
  const final = [
    stateLabel[judge.state],
    ...itemKeys.map((key) => answer(judge.items.find((item) => item.key === key)?.score)),
  ];
  const rows = judge.readings.map((reading) => ({
    n: String(reading.n),
    values: [stateLabel[reading.overall], ...itemKeys.map((key) => answer(reading[key]))],
  }));
  const differs = rows.some((row) => row.values.some((value, i) => value !== final[i]));
  return (
    <div className={c.readings}>
      <strong>The judge read it {times(rows.length)}</strong>
      <div role="table" aria-label="Judge readings" className={c.matrix}>
        <div role="row">
          {['#', ...readingLabels].map((label) => (
            <span role="columnheader" key={label}>
              {label}
            </span>
          ))}
        </div>
        {[...rows, { n: 'Final', values: final }].map(({ n, values }, i) => (
          <div key={i} role="row">
            <span role="rowheader">
              {i < rows.length && <span className={c.readingLabel}>Reading </span>}
              {n}
            </span>
            {values.map((value, j) => (
              <span key={j} role="cell" data-label={readingLabels[j]} data-different={value !== final[j]}>
                {value}
                {value !== final[j] && ' ≠'}
              </span>
            ))}
          </div>
        ))}
      </div>
      {differs && <div>Cells marked ≠ differ from the judge’s final answer.</div>}
    </div>
  );
}

function ChartReport({ chart, judged }: { chart: Chart; judged: boolean }) {
  const { judge } = chart;
  return (
    <div className={c.report}>
      <div className={c.intro}>
        <CardTitle title={judged ? 'What the judge said' : 'What the checks found'} />
        <div className={s.row}>
          <strong>Ask {chart.ask}</strong>
          <StateTag state={judge?.state ?? chart.state} />
          {judge && (
            <>
              <Name text={judge.model} />
              {judge.agree.total > 1 && (
                <span>
                  {judge.agree.same} of {judge.agree.total} readings agree
                </span>
              )}
              {judge.unsure && <Tag tone="warning">Unsure</Tag>}
            </>
          )}
        </div>
        {chart.says && chart.says !== chart.failure && (
          <div>
            <strong>Main reason</strong>
            <div dir="auto">{chart.says}</div>
          </div>
        )}
        {judge?.error && <InlineNotice tone="warning">{judge.error}</InlineNotice>}
        {judge && (
          <>
            {judge.asked && (
              <div>
                <strong>What was asked</strong>
                <div dir="auto">{judge.asked}</div>
              </div>
            )}
            {judge.shows && (
              <div>
                <strong>What the chart shows</strong>
                <div dir="auto">{judge.shows}</div>
              </div>
            )}
          </>
        )}
      </div>
      {judge && (
        <>
          {judge.items.length > 0 && (
            <div className={c.judgements}>
              {judge.items.map((item) => (
                <div key={item.key} data-check={item.key}>
                  <div className={s.between}>
                    <strong>{items[item.key]}</strong>
                    <Tag tone={item.score === 100 ? 'success' : item.score === 0 ? 'danger' : 'warning'}>
                      {answer(item.score)}
                    </Tag>
                  </div>
                  <div dir="auto">{item.reason}</div>
                </div>
              ))}
            </div>
          )}
          {judge.readings.length > 0 && <Readings judge={judge} />}
          {judge.faults.length > 0 && (
            <div className={c.faults}>
              <strong>Faults the judge saw</strong>
              <ul className={c.faultList}>
                {judge.faults.map((fault, i) => (
                  <li key={i} dir="auto">
                    {fault}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {chart.checks.length > 0 && (
        <div className={c.checks}>
          <strong>Checked by code</strong>
          {chart.checks.map((check) => {
            // A visual check can clear the passing threshold despite a measured fault.
            // Picture marks say nothing about the source numbers or the requested type.
            const visual = check.key === 'drawing' || check.key === 'text';
            const pass = check.ok && !(visual && chart.marks.length);
            return (
              <div key={check.key} className={s.row}>
                <Tag tone={pass ? 'success' : 'warning'}>{pass ? 'Pass' : 'Check'}</Tag>
                <span dir="auto">{check.text || check.key}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MarkBox({ mark }: { mark: Mark }) {
  if (!mark.box) return null;
  const { x, y, w, h } = mark.box;
  const left = Math.max(0, Math.min(1, x));
  const top = Math.max(0, Math.min(1, y));
  const percent = (n: number) => `${n * 100}%`;
  const tone = mark.severity === 'error' ? 'danger' : 'warning';
  return (
    <>
      <span
        aria-hidden="true"
        className={c.box}
        data-tone={tone}
        style={{
          left: percent(left),
          top: percent(top),
          width: percent(Math.min(w, 1 - left)),
          height: percent(Math.min(h, 1 - top)),
        }}
      />
      <span
        aria-hidden="true"
        className={c.number}
        data-tone={tone}
        style={{ left: percent(left), top: percent(top) }}
      >
        {mark.n}
      </span>
    </>
  );
}

function Picture({ chart, showMarks }: { chart: Chart; showMarks: boolean }) {
  const [failed, setFailed] = useState(false);
  const { picture } = chart;
  const missing = !picture || failed;
  return (
    <div className={c.pictureBlock}>
      {missing ? (
        <EmptyState
          compact
          title={
            !chart.delivered
              ? chart.no_chart_expected
                ? 'No chart expected'
                : 'No chart'
              : 'No picture available'
          }
          body={chart.failure || (failed ? 'The picture could not be loaded.' : undefined)}
        />
      ) : (
        <div className={c.picture}>
          <img
            src={vizPictureUrl(picture)}
            alt={chart.title || `Chart for ask ${chart.ask}`}
            width={picture.width}
            height={picture.height}
            onError={() => setFailed(true)}
          />
          {showMarks && chart.marks.map((mark, i) => <MarkBox key={i} mark={mark} />)}
        </div>
      )}
      {chart.marks.length > 0 && (
        <div className={c.findings}>
          <strong>Found by measuring the picture</strong>
          {chart.marks.map((mark, i) => (
            <div key={i} className={c.finding}>
              {mark.box && !missing && (
                <span className={c.number} data-tone={mark.severity === 'error' ? 'danger' : 'warning'}>
                  {mark.n}
                </span>
              )}
              <span dir="auto">{mark.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SiteDisplay({ chart }: { chart: Chart }) {
  if (!chart.site_shows) return null;
  const drawn = chart.site_shows === 'chart' || chart.site_shows === 'map';
  const differs = drawn !== !!chart.picture;
  const badge = <Tag tone={differs ? 'warning' : 'neutral'}>Site shows: {chart.site_shows}</Tag>;
  return differs ? (
    <Tooltip content="This differs from what was drawn here.">
      <Focusable>
        <span>{badge}</span>
      </Focusable>
    </Tooltip>
  ) : (
    badge
  );
}

function LiveChart({
  page,
  html,
  title,
}: {
  page: NonNullable<Chart['page']>;
  html?: string;
  title: string;
}) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(page.width);
  const scale = Math.min(1, width / page.width);
  return (
    <div className={c.pictureBlock}>
      <div
        ref={ref}
        className={c.liveFrame}
        style={{ maxWidth: page.width, aspectRatio: `${page.width} / ${page.height}` }}
      >
        {html ? (
          <iframe
            sandbox="allow-scripts"
            srcDoc={html}
            title={title}
            loading="lazy"
            referrerPolicy="no-referrer"
            width={page.width}
            height={page.height}
            style={{ transform: `scale(${scale})` }}
          />
        ) : (
          <Skeleton reserve kind="chart" width="100%" height="100%" label="Loading live chart" />
        )}
      </div>
      <div className={s.muted}>
        Live chart as drawn by the worker. Verdicts and issue squares use the checked picture.
      </div>
    </div>
  );
}

type PanelProps = {
  side: SideDetail;
  showMarks: boolean;
  judged: boolean;
  prefix?: string;
  series?: 1 | 2;
};

function ChartCard({ chart, side, showMarks, judged, prefix, series }: PanelProps & { chart: Chart }) {
  const { slug } = useProjectContext();
  const [choice, setChoice] = useState(() => defaultChartView(chart));
  const multiple = side.charts.length > 1;
  const failed = unanswered(chart);
  const page = chart.has_page && !failed ? chart.page : null;
  const query = useVizChartPage(slug, chart, !!page && choice === 'live');
  const unavailable = choice === 'live' && query.isError;
  const live = choice === 'live' && !unavailable;
  return (
    <Card flush className={c.chart}>
      <div className={c.chartHeader}>
        <div className={s.row}>
          {prefix && <strong>{prefix}</strong>}
          <ToolTag tool={side.tool} series={series} />
          {multiple && <strong>Ask {chart.ask}</strong>}
          {chart.type?.label}
          <SiteDisplay chart={chart} />
        </div>
        {failed ? (
          <StateTag state={chart.state} />
        ) : (
          <span className={c.score}>
            Score <Score score={chart.score} />
          </span>
        )}
        {chart.site_note && (
          <div className={s.muted} {...textDirAttrs(chart.site_note)}>
            {chart.site_note}
          </div>
        )}
        {page && (
          <div className={s.row}>
            <SegmentedControl
              label={`Chart view for ${side.tool.label}`}
              value={live ? 'live' : 'picture'}
              options={[
                { value: 'live', label: 'Live' },
                { value: 'picture', label: 'Checked picture' },
              ]}
              onChange={(value) => {
                setChoice(value);
                if (value === 'live' && query.isError) void query.refetch();
              }}
            />
          </div>
        )}
        {page && unavailable && (
          <div className={s.muted} role="status">
            The live chart could not be loaded. The checked picture is still available.
          </div>
        )}
      </div>
      {failed ? (
        <div className={c.pictureBlock} dir="auto">
          {chart.failure}
        </div>
      ) : (
        <>
          {page && live ? (
            <LiveChart page={page} html={query.data} title={chart.title || `Chart for ask ${chart.ask}`} />
          ) : (
            <Picture key={chart.picture?.url ?? chart.id} chart={chart} showMarks={showMarks} />
          )}
          <ChartReport chart={chart} judged={judged} />
        </>
      )}
    </Card>
  );
}

export function ChartPanel({ side, showMarks, judged, prefix, series }: PanelProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const chart = side.charts.find((item) => item.ask === selected) ?? side.charts[0];
  if (!chart)
    return (
      <div className={c.panel}>
        <Card className={c.empty}>
          <ToolTag tool={side.tool} series={series} />
          <EmptyState compact title="No result yet" />
        </Card>
      </div>
    );
  const multiple = side.charts.length > 1;
  return (
    <div className={c.panel}>
      {multiple && (
        <>
          <div className={c.explanation}>
            <strong>{askSummary(side)}</strong>
            <div>{scoreSummary(side)}</div>
            {side.steady && side.steady !== 'same' && (
              <div className={s.muted}>A change in chart type does not lower the score.</div>
            )}
          </div>
          <div className={c.asks} role="group" aria-label={`Asks for ${side.tool.label}`}>
            {side.charts.map((item) => (
              <Card
                key={item.id}
                flush
                onPress={() => setSelected(item.ask)}
                isSelected={chart.ask === item.ask}
              >
                <span className={c.ask}>
                  {item.picture && <img alt="" src={vizPictureUrl(item.picture)} />}
                  <span>
                    <strong>Ask {item.ask}</strong>{' '}
                    {unanswered(item) ? (
                      <StateTag state={item.state} />
                    ) : (
                      <>
                        {item.type?.label ?? 'No chart'} <Score score={item.score} />
                      </>
                    )}
                  </span>
                </span>
              </Card>
            ))}
          </div>
        </>
      )}
      <ChartCard
        key={`${chart.id}:${chart.page_version ?? ''}`}
        chart={chart}
        side={side}
        showMarks={showMarks}
        judged={judged}
        prefix={prefix}
        series={series}
      />
    </div>
  );
}

/**
 * Charts loading frames (skeleton redesign), outside the lazy page chunk so the route skeleton can draw them before the
 * account, the project or the chunk has loaded: the toolbar, the heading, the scatter card and the task cards.
 */
import { useMemo } from 'react';
import { hintedRows, readLastCount } from '@/lib/lastCount';
import { KEYS, readJson, writeJson } from '@/lib/storage';
import { useSearchParams } from 'react-router-dom';
import { ChartCard } from '@/features/run-detail/components/charts/ChartCard';
import { Bone, Card, DataTable, SkeletonFrame, Text, type Column } from '@/ui';
import { ColumnsMenu } from './ColumnsMenu';
import { EMPTY_CTX, RunsCtx } from './context';
import { RunsToolbar } from './RunsToolbar';
import { parseView } from './urlState';
import styles from './ChartsPage.module.css';

const noop = () => undefined;

/** What the Charts page last drew in a project: whether the scatter card showed, and how many task cards. */
export interface ChartsShape {
  scatter: boolean;
  tasks: number;
  /** Table rows of the first task card. */
  rows: number;
}

const DEFAULT_CHARTS_SHAPE: ChartsShape = { scatter: true, tasks: 2, rows: 4 };

export function readChartsShape(slug: string): ChartsShape {
  const v = readJson<Partial<ChartsShape> | null>(KEYS.chartsLastShape(slug), null);
  return {
    scatter: typeof v?.scatter === 'boolean' ? v.scatter : DEFAULT_CHARTS_SHAPE.scatter,
    tasks: typeof v?.tasks === 'number' && v.tasks >= 1 ? Math.min(v.tasks, 4) : DEFAULT_CHARTS_SHAPE.tasks,
    rows: typeof v?.rows === 'number' && v.rows >= 1 ? Math.min(v.rows, 20) : DEFAULT_CHARTS_SHAPE.rows,
  };
}

/** Record one part of the loaded shape (the scatter and the task cards settle at different times). */
export function writeChartsShape(slug: string, part: Partial<ChartsShape>): void {
  const cur = readChartsShape(slug);
  if (Object.entries(part).every(([k, v]) => cur[k as keyof ChartsShape] === v)) return;
  writeJson(KEYS.chartsLastShape(slug), { ...cur, ...part });
}

/** Last-count hint name (lib/lastCount.ts) of the models in the page's legend, per project. */
export const CHARTS_MODELS = 'charts-models';

/** How many models the legend (and the scatter's key) last showed in a project. */
export function chartsModelCount(slug: string): number {
  return hintedRows(readLastCount(CHARTS_MODELS, slug), 12, 2);
}

/** The model legend while the overview loads: as many items as it last had, and its hint, so the heading keeps its height. */
export function LegendSkeleton({ slug }: { slug: string }) {
  const n = chartsModelCount(slug);
  if (!n) return null;
  return (
    <div className={styles.legend} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={styles.legendItem}>
          <Bone round w="12px" h="12px" />
          <Bone w={i % 2 ? '12ch' : '15ch'} />
        </span>
      ))}
      <Text variant="sm" tone="muted" as="span">
        Double-click a model to show only it.
      </Text>
    </div>
  );
}

/** The scatter's model key while its runs load (the loaded key lists the same models as the legend). */
export function ScatterKeySkeleton({ slug }: { slug: string }) {
  return (
    <ul className={styles.scatterKey} aria-hidden="true">
      {Array.from({ length: chartsModelCount(slug) }, (_, i) => (
        <li key={i}>
          <Bone round w="10px" h="10px" />
          <Bone w={i % 2 ? '10ch' : '13ch'} />
        </li>
      ))}
    </ul>
  );
}

/** The task cards while the overview loads, as many as the project last showed. */
export function TaskCardsSkeleton({ slug }: { slug: string }) {
  const { tasks, rows } = readChartsShape(slug);
  return (
    <>
      {Array.from({ length: tasks }, (_, i) => (
        <TaskCardSkeleton key={i} rows={i === 0 ? rows : DEFAULT_CHARTS_SHAPE.rows} />
      ))}
    </>
  );
}

/** The heading over the cards (also used by the loaded page, so the two cannot drift). */
export function ChartsIntro({ filtered }: { filtered: number | null }) {
  return (
    <div>
      <Text variant="xl" as="h2">
        Metrics by task and dataset
      </Text>
      <Text variant="sm" tone="muted" as="p">
        {filtered !== null ? `Filtered: ${filtered} runs · ` : ''}Average metric scores across all items in
        matching runs. The best score in each column is bold; latency bars are relative to the best run in the
        card.
      </Text>
    </div>
  );
}

/** The scatter card before its runs load: title, the X and Y picks and the plot area. */
export function ScatterCardSkeleton({ slug }: { slug: string }) {
  return (
    <ChartCard
      title={<Bone w="22ch" />}
      ariaLabel="Loading the scatter"
      slot={false}
      className={styles.scatterCard}
      controls={
        <span className={styles.scatterControls}>
          <span className={styles.axisPick}>X</span>
          <Bone control w="18ch" />
          <span className={styles.axisPick}>Y</span>
          <Bone control w="18ch" />
          <span className={styles.rValue}>
            r <Bone w="4ch" />
          </span>
        </span>
      }
      intro={
        <div className={styles.scatterIntro}>
          <p className={styles.scatterNote}>
            One dot per run in the page filters. Select a dot to open its run.
          </p>
          <ScatterKeySkeleton slug={slug} />
        </div>
      }
    >
      <Bone block w="100%" className={styles.scatterBone} />
    </ChartCard>
  );
}

/** One task card while the overview loads: the real card frame, with bones for its name, tabs and rows. */
export function TaskCardSkeleton({ rows = DEFAULT_CHARTS_SHAPE.rows }: { rows?: number }) {
  return (
    <Card as="section" flush className={styles.card} aria-hidden="true">
      <header className={styles.cardHead}>
        <Text variant="lg" as="span" className={styles.cardTitle}>
          <Bone w="10ch" />
        </Text>
        <Text variant="sm" tone="muted" as="span">
          <Bone w="22ch" />
        </Text>
      </header>
      <div className={styles.tabsBone}>
        <Bone w="11ch" />
        <Bone w="9ch" />
      </div>
      <div className={styles.toolbar}>
        <Text variant="sm" tone="muted" as="span" className={styles.toolbarLabel}>
          Rows
        </Text>
        <Bone control w="15ch" />
      </div>
      <DataTable<{ id: string }>
        aria-label="Loading runs"
        variant="embedded"
        columnMenu={false}
        columns={TASK_SKELETON_COLUMNS}
        rows={[]}
        rowKey={(r) => r.id}
        loading
        skeletonRows={rows}
      />
    </Card>
  );
}

const TASK_SKELETON_COLUMNS: Column<{ id: string }>[] = [
  { id: 'model', header: 'Model', flex: true },
  { id: 'm1', header: <Bone w="12ch" />, label: 'Metric', type: 'score' },
  { id: 'm2', header: <Bone w="14ch" />, label: 'Metric', type: 'score' },
  { id: 'latency', header: 'Avg latency', type: 'duration' },
  { id: 'median', header: 'Median latency', type: 'duration' },
];

/** The whole Charts page before the project (or the page's chunk) has loaded. */
export function ChartsSkeleton({ slug }: { slug: string }) {
  const [params] = useSearchParams();
  const view = useMemo(() => parseView(params), [params]);
  return (
    <RunsCtx.Provider value={{ ...EMPTY_CTX, slug }}>
      <div
        className={styles.screen}
        data-density="compact"
        aria-busy="true"
        {...({ inert: '' } as Record<string, string>)}
      >
        <RunsToolbar
          mode="charts"
          view={view}
          facets={undefined}
          owners={{}}
          onChange={noop}
          end={
            <ColumnsMenu
              groups={['metrics', 'system', 'trace', 'group']}
              all={[]}
              visible={[]}
              onChange={noop}
            />
          }
        />
        <div className={styles.head}>
          <ChartsIntro filtered={null} />
          <LegendSkeleton slug={slug} />
        </div>
        <SkeletonFrame label="Loading charts">
          {readChartsShape(slug).scatter ? <ScatterCardSkeleton slug={slug} /> : null}
          <TaskCardsSkeleton slug={slug} />
        </SkeletonFrame>
      </div>
    </RunsCtx.Provider>
  );
}

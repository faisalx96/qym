/**
 * Skeletons of the report sections while the rows are on their way (staged loading, perf round 6): each one is
 * sized from the run summary so the section keeps its height when the content arrives (CLS under 0.02). The Overview
 * skeleton reuses the Overview's own grid classes, so its columns and rows are those of the real cards.
 */
import { useLocation } from 'react-router-dom';
import { readLastCount } from '@/lib/lastCount';
import { metricTypeFromSpec } from '@/lib/metrics';
import { KEYS, readJson, writeJson } from '@/lib/storage';
import { Bone, Card, Icon, ReportLayout, ReportSection, Skeleton, StatStrip, Subsection } from '@/ui';
import { headerChips } from '../lib/heroModel';
import { useRunPage } from '../RunContext';
import type { RunPayload } from '../types';
import panels from './panels/Panels.module.css';
import items from './ItemsSection.module.css';
import heroStyles from './RunHero.module.css';
import styles from './StageSkeletons.module.css';

/**
 * Round 25: the head of a report page while nothing has arrived, the same on the run page and the compare page: the
 * hero card at its loaded one-band height (110px) and the 44px section nav bar under it, at their loaded places.
 */
export function PageHeadSkeleton() {
  return (
    <>
      <Card className={`${heroStyles.hero} ${styles.hero}`} data-part="hero-skeleton">
        <div className={heroStyles.heroBody}>
          <Skeleton kind="lines" rows={1} label="Loading title" className={styles.title} />
          <Skeleton kind="lines" rows={2} label="Loading facts" />
        </div>
      </Card>
      <div className={styles.nav} data-part="nav-skeleton" aria-hidden />
    </>
  );
}

/** Measured card heights at 1440, 1000 and 700 px (score card, box-plot card). */
const SCORE_CARD_H = 266;
const NUMERIC_CARD_H = 210;
/** The error-note line at a card's foot (Panels .cardFoot: its margin, padding, border and one sm line). */
const FOOT_H = 37;

/**
 * Last-count hints (lib/lastCount.ts, 1 or 0 per project) of the Scores notes the last loaded run showed: a foot line
 * on the score cards, one on the box-plot cards, or the score cards' shared note under their grid (OverviewTab).
 */
export const RUN_NOTES = {
  score: 'run-score-foot',
  number: 'run-number-foot',
  shared: 'run-shared-note',
} as const;

function readNotes(slug: string | undefined) {
  const on = (what: string) => !!slug && readLastCount(what, slug) === 1;
  return { score: on(RUN_NOTES.score), number: on(RUN_NOTES.number), shared: on(RUN_NOTES.shared) };
}

/**
 * The run page's shape: score cards, box-plot cards, and whether the hero has its chip band. The last loaded run of a
 * project leaves its shape behind, so a reload's skeleton (no summary yet) draws that project's page, not a guess.
 */
export interface RunShape {
  scores: number;
  boxes: number;
  chips: boolean;
}

/** Most runs score a few metrics and record some config: the shape drawn before any run of the project has loaded. */
const DEFAULT_SHAPE: RunShape = { scores: 2, boxes: 0, chips: true };

export function runShape(payload: RunPayload): RunShape {
  const names = payload.run.metric_names ?? payload.snapshot.metric_names ?? [];
  const specs = payload.run.metric_specs ?? payload.snapshot.metric_specs ?? {};
  const numeric = names.filter((n) => metricTypeFromSpec(specs[n]) === 'numeric').length;
  // box-plot cards share a second grid with the per-item tokens card (trace stats) when the run has them
  const boxes = numeric + (payload.run.trace_stats?.avg_tokens != null ? 1 : 0);
  return { scores: names.length - numeric, boxes, chips: headerChips(payload.run).length > 0 };
}

export function writeRunShape(slug: string, shape: RunShape): void {
  writeJson(KEYS.runLastShape(slug), shape);
}

export function readRunShape(slug: string | undefined): RunShape {
  const v = slug ? readJson<Partial<RunShape> | null>(KEYS.runLastShape(slug), null) : null;
  if (!v || typeof v.scores !== 'number' || typeof v.boxes !== 'number') return DEFAULT_SHAPE;
  return { scores: v.scores, boxes: v.boxes, chips: v.chips !== false };
}

/** The project slug of a run URL (/projects/:slug/runs/:id); none on the legacy /runs/:id link. */
function useRunUrlSlug(): string | undefined {
  const { pathname } = useLocation();
  return /^\/projects\/([^/]+)\//.exec(pathname)?.[1];
}

const FACTS = ['Task', 'Dataset', 'Model', 'Owner', 'Project', 'Started', 'Runtime'];

/**
 * The run hero while nothing has arrived, built from the hero's own classes: the 32px identity band, the seven
 * labelled facts at a tag's height, and the chip band when the project's runs have one. Its height is the hero's.
 */
function RunHeadSkeleton({ chips }: { chips: boolean }) {
  return (
    <>
      <Card className={heroStyles.hero} data-part="hero-skeleton">
        <div className={heroStyles.heroBody}>
          <div className={heroStyles.top}>
            <Bone w="28ch" h={24} />
            <Bone control w={280} />
          </div>
          <dl className={heroStyles.facts}>
            {FACTS.map((label) => (
              <div key={label} className={heroStyles.fact}>
                <dt className={heroStyles.factLabel}>{label}</dt>
                <dd className={heroStyles.factValue}>
                  <Bone w="10ch" />
                </dd>
              </div>
            ))}
          </dl>
          {chips ? <ChipBandSkeleton /> : null}
        </div>
      </Card>
      <div className={styles.nav} data-part="nav-skeleton" aria-hidden />
    </>
  );
}

/** The hero's chip band (versioning, config, metadata) before its chips are known: one line of chip bones. */
export function ChipBandSkeleton() {
  return (
    <div className={heroStyles.context} aria-hidden="true">
      <div className={heroStyles.contextRow}>
        <div className={heroStyles.flow}>
          {[14, 18, 12, 16].map((w, i) => (
            <Bone key={i} control w={`${w}ch`} />
          ))}
        </div>
      </div>
      {/* the closed "more facts" Collapse the loaded band keeps: it is empty, but the column gap above it is not */}
      <div />
    </div>
  );
}

function Cards({ count, height }: { count: number; height: number }) {
  if (count <= 0) return null;
  return (
    <div className={panels.chartGrid} data-count={count}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={styles.block} style={{ height }} />
      ))}
    </div>
  );
}

/**
 * The Scores cards at their loaded heights: the card counts, and the error notes the project's last run showed (a foot
 * line per card, or one shared line under the score grid).
 */
function ScoreStack({ scores, boxes, slug }: { scores: number; boxes: number; slug: string | undefined }) {
  const notes = readNotes(slug);
  const shared = notes.shared && scores > 1;
  return (
    <>
      <Cards count={scores} height={SCORE_CARD_H + (notes.score && !shared ? FOOT_H : 0)} />
      {shared ? (
        <p className={panels.gridNote} aria-hidden="true">
          <span className={panels.cardNote}>
            <Bone w="34ch" />
          </span>
        </p>
      ) : null}
      <Cards count={boxes} height={NUMERIC_CARD_H + (notes.number ? FOOT_H : 0)} />
    </>
  );
}

export function OverviewSkeleton() {
  const { payload } = useRunPage();
  const urlSlug = useRunUrlSlug();
  const { scores, boxes } = runShape(payload);
  return (
    <div className={panels.overviewStack} role="status" aria-label="Loading scores" aria-busy="true">
      <ScoreStack scores={scores} boxes={boxes} slug={payload.run.project?.slug ?? urlSlug} />
    </div>
  );
}

/** The Scores header's counts, with a dash for each value until the rows arrive (as the loaded strip shows them). */
const COUNTS = (
  <StatStrip
    variant="compact-header"
    aria-label="Run counts"
    items={[
      { key: 'items', label: 'Items', icon: <Icon name="list" size={12} />, value: '—' },
      {
        key: 'completed',
        label: 'Completed',
        icon: <Icon name="check" size={12} />,
        tone: 'success',
        value: '—',
      },
      { key: 'errors', label: 'Errors', icon: <Icon name="close" size={12} />, value: '—' },
    ]}
  />
);

/**
 * The whole run page while nothing has arrived (no summary yet): the sections in the loaded order (Scores, then
 * Latency and traces) at their loaded heights. The card counts and the hero's chip band come from the last run loaded
 * in this project (runShape), since a project's runs share their metrics.
 */
export function RunPageSkeleton() {
  const slug = useRunUrlSlug();
  const shape = readRunShape(slug);
  return (
    <>
      <RunHeadSkeleton chips={shape.chips} />
      {/* the loaded report column (RunBody), which spaces its sections itself */}
      <ReportLayout wide sidebarOpen={false}>
        <ReportSection
          id="run-section-overview"
          title="Scores"
          description="Score distributions per metric. Click a bar to filter the items."
          aside={COUNTS}
        >
          <div className={panels.overviewStack}>
            <ScoreStack scores={shape.scores} boxes={shape.boxes} slug={slug} />
          </div>
        </ReportSection>
        <ReportSection
          id="run-section-latency"
          title="Latency and traces"
          description="Response time, quality against latency, and where trace time goes."
        >
          <Subsection
            title="Response time"
            description="End-to-end latency of each item, and what speed costs in quality."
          >
            <Skeleton kind="chart" height={425} label="Loading latency" />
          </Subsection>
        </ReportSection>
      </ReportLayout>
    </>
  );
}

/** A section body that is one block of a known height (the card or table that will replace it). */
export function BlockSkeleton({ height, label }: { height: number; label: string }) {
  return <Skeleton kind="chart" height={height} label={label} />;
}

/** Last-count hint (lib/lastCount.ts) of the Consistency body's height in px, per project (written by RepeatTab). */
export const REPEAT_H = 'run-repeat-h';

/** The Consistency body (repeat runs) at the height the project's last repeat run drew (RepeatTab), 320 before any. */
export function RepeatSkeleton() {
  const { payload } = useRunPage();
  const slug = payload.run.project?.slug;
  const h = (slug && readLastCount(REPEAT_H, slug)) || 320;
  return <BlockSkeleton height={h} label="Loading consistency" />;
}

/** The Errors body is one short line when the run has none, a table of buckets otherwise. */
export function ErrorsSkeleton() {
  const { payload } = useRunPage();
  const failed = (payload.run.error_count ?? 0) > 0;
  return <BlockSkeleton height={failed ? 308 : 20} label="Loading errors" />;
}

/** The Items section's frame while its rows (or its chunk) are on the way: header, the filter bar's row, the first rows. */
export function ItemsSkeleton() {
  const { payload } = useRunPage();
  const total = payload.snapshot.rows_total ?? 0;
  return (
    <ReportSection
      id="run-items"
      title="Items"
      description="Every input, outcome and metric. Filters apply to the table and to every section above."
    >
      <div className={items.section}>
        <Skeleton kind="chart" height={56} label="Loading filters" />
        <Skeleton kind="chart" height={Math.max(1, Math.min(total, 12)) * 52 + 40} label="Loading items" />
      </div>
    </ReportSection>
  );
}

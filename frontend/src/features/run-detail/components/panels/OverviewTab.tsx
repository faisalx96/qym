/**
 * Overview: one card per metric. cv4 C1-3 and C1-4 give every card one anatomy, top to bottom: the metric name as the
 * card title with the count at the end (a plain number: a quiet "N items" caption at the end of the number row,
 * RD3); the main number (a score's ring and mean in its band colour, or plain green or red against a pass threshold,
 * C220; a plain number's mean in the box plot's tone, keyed by the plot's mean diamond); the plot (histogram with its
 * hatch key at the end of the number row, or the Median, 50% interval and 90th percentile strip, each keyed by its plot
 * symbol, over the box plot, RD4/RD5); then a foot under a hairline with the error note. No side rail, no header band. Tokens show only when the
 * traces carry them. Cost per item is not shown: every attempt reports it by default, so it says nothing about the run.
 */
import { useMemo, type CSSProperties } from 'react';
import { Card, CardTitle, EmptyState, HelpMarker, Icon, Tag } from '@/ui';
import { useRememberCount } from '@/lib/lastCount';
import { useRunPage } from '../../RunContext';
import { RUN_NOTES } from '../StageSkeletons';
import { metricBand } from '@/lib/metrics';
import { metricPassesFor } from '../../lib/filterRules';
import { metricHasPassThreshold } from '../../lib/runModel';
import { metricEntries, traceEntries, MIN_TRACE_ITEMS } from '../../lib/boxEntries';
import { metricCardModel, type MetricCardModel } from '../../lib/overviewModel';
import { metricGridStyles } from '../../lib/metricGrid';
import { boxStats } from '../../lib/boxStats';
import { boxFormatter, type BoxKind } from '../../lib/boxFormat';
import { BandValue, BoolBars, Histogram } from '../charts/Charts';
import { BOX_HELP, BoxCardBody, type BoxEntry } from '../charts/BoxCard';
import { BoxGlyph, type BoxGlyphKind } from '../charts/BoxPlot';
import { useChartFilters } from './useChartFilters';
import styles from './Panels.module.css';

/** A 36px ring filled to the score, in the score's band colour or its pass/fail tone (the first qym's gauge). */
function ScoreRing({
  value,
  band,
  tone,
}: {
  value: number;
  band: number | null;
  tone?: 'success' | 'danger' | null;
}) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(1, value));
  return (
    <svg
      className={styles.ring}
      viewBox="0 0 36 36"
      aria-hidden="true"
      data-band={tone ? undefined : (band ?? undefined)}
      data-tone={tone ?? undefined}
    >
      <circle cx="18" cy="18" r={r} className={styles.ringTrack} />
      <circle
        cx="18"
        cy="18"
        r={r}
        className={styles.ringFill}
        strokeDasharray={`${share * c} ${c}`}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}

/** The hatch the bars use for errored items: the plot's key, at the end of the main number's row. */
function HatchKey() {
  return (
    <span className={styles.hatchKey} title="Hatched part of a bar: items counted with an error">
      <span className={styles.hatchSwatch} aria-hidden="true" />
      Errored items
    </span>
  );
}

/**
 * cv4 C1-3: the card's foot, under the plot after a hairline: the error note (how errors count in the mean).
 * `reserve` keeps an empty foot's line, so the plots of a row stay level when one card has no note.
 */
function CardFoot({ note, reserve }: { note: MetricCardModel['errorNote']; reserve?: boolean }) {
  if (!note && !reserve) return null;
  return (
    <div className={styles.cardFoot} data-empty={note ? undefined : ''}>
      {note ? (
        <span className={styles.cardNote} title={note.title}>
          <Icon name="warning" size={12} />
          <span>{note.text}</span>
        </span>
      ) : (
        '\u00a0'
      )}
    </div>
  );
}

/** cv4 C1-3, C1-4: the card's title row: the name as the card title (CardTitle, cv4 X1), the count at the end. */
function CardHead({ title, hint, end }: { title: string; hint?: string; end: React.ReactNode }) {
  return <CardTitle title={<span title={hint}>{title}</span>} aside={end} />;
}

function ScoreCard({
  card,
  reserveFoot,
  sharedNote = false,
  style,
}: {
  card: MetricCardModel;
  reserveFoot: boolean;
  /** RD12: the card's span in the metric grid, per column count. */
  style?: CSSProperties;
  /** cv4 Y9: the grid shows the note and the hatch key once, under the cards; the card has neither. */
  sharedNote?: boolean;
}) {
  const filters = useChartFilters();
  const { api } = useRunPage();
  const band =
    card.avg !== null && card.kind !== 'empty' && card.direction
      ? metricBand(card.avg, card.type, card.direction)
      : null;
  const passes =
    card.avg !== null && card.kind !== 'empty' && metricHasPassThreshold(api.ctx.model, card.metric)
      ? metricPassesFor(api.ctx, card.metric, card.avg)
      : null;
  const verdict = passes === null ? null : passes ? 'pass' : 'fail';
  return (
    <Card
      as="section"
      fill
      aria-label={card.metric}
      className={styles.metricCard}
      style={style}
      data-testid="metric-card"
      data-metric={card.metric}
    >
      <CardHead title={card.metric} hint={card.directionLabel} end={<Tag kind="count">{card.badge}</Tag>} />
      <div className={styles.metricScore}>
        {card.avg !== null && card.kind !== 'empty' ? (
          <ScoreRing
            value={card.avg}
            band={band}
            tone={verdict ? (verdict === 'pass' ? 'success' : 'danger') : null}
          />
        ) : null}
        {card.avg === null ? (
          <span className={styles.heroValue}>{card.avgText}</span>
        ) : (
          <BandValue
            value={card.avg}
            type={card.type}
            direction={card.direction}
            verdict={verdict}
            className={styles.heroValue}
          >
            {card.avgText}
          </BandValue>
        )}
        {card.kind === 'score' && card.errorNote && !sharedNote ? <HatchKey /> : null}
      </div>
      <div className={styles.metricPlot}>
        {card.kind === 'score' && card.buckets ? (
          <Histogram
            buckets={card.buckets}
            direction={card.direction}
            metric={card.metric}
            onPick={(b) => filters.pickBucket(card.metric, b)}
          />
        ) : null}
        {card.kind === 'boolean' && card.segments ? (
          <BoolBars
            segments={card.segments}
            total={card.segmentTotal ?? 0}
            metric={card.metric}
            onPick={(s) => filters.pickSegment(card.metric, s)}
          />
        ) : null}
        {card.kind === 'empty' ? <p className={styles.slotEmpty}>No scored items</p> : null}
      </div>
      {sharedNote ? null : <CardFoot note={card.errorNote} reserve={reserveFoot} />}
    </Card>
  );
}

/**
 * A plain-number quantity (a numeric metric, tokens per item): the mean as the value with "◇ mean per item" and the
 * quiet "N items" caption on its row, a Median · 50% interval · 90th percentile strip (the plot's legend), then the
 * box plot. The help marker explains the plot.
 */
export function NumberCard({
  title,
  kind,
  entries,
  field,
  note,
  reserveFoot = false,
  style,
}: {
  title: string;
  kind: BoxKind;
  entries: BoxEntry[];
  field: string;
  note?: MetricCardModel['errorNote'];
  reserveFoot?: boolean;
  /** RD12: the card's span in the metric grid, per column count. */
  style?: CSSProperties;
}) {
  const values = useMemo(() => entries.map((e) => e.v), [entries]);
  const stats = useMemo(() => boxStats(values), [values]);
  const fmt = boxFormatter(kind);
  // RD4, RD5: exactly the plot's marks, each named by its symbol (the row is the plot's legend). Min and max are the
  // plot's end labels; the mean is the main number above.
  const facts: Array<[BoxGlyphKind, string, string]> = [
    ['median', 'Median', fmt(stats.median)],
    ['interval', '50% interval', `${fmt(stats.p25)} – ${fmt(stats.p75)}`],
    ['p90', '90th percentile', fmt(stats.p90)],
  ];
  // RD3: the count is a quiet caption, not a tag between the name and the number; round 2: the count only, no total
  const caption = `${entries.length.toLocaleString('en-US')} ${entries.length === 1 ? 'item' : 'items'}`;
  const metric = field.startsWith('metric:') ? field.slice(7) : null;
  return (
    <Card
      as="section"
      fill
      aria-label={title}
      className={styles.metricCard}
      style={style}
      data-testid={metric ? 'metric-card' : 'trace-card'}
      data-metric={metric ?? kind}
    >
      <CardHead title={title} end={<HelpMarker label={BOX_HELP.label}>{BOX_HELP.text}</HelpMarker>} />
      {/* C1-4: the mean is the main number; its key is the plot's hollow diamond, so the number names a mark */}
      <div
        className={styles.metricScore}
        data-tone={entries.length ? 'series' : undefined}
        data-series="1"
        data-compact=""
      >
        <span className={styles.heroValue}>{entries.length ? fmt(stats.mean) : '—'}</span>
        <span className={styles.meanKey}>
          <BoxGlyph kind="mean" />
          mean per item
        </span>
        <span className={styles.numberCaption} data-testid="number-card-caption">
          {caption}
        </span>
      </div>
      {entries.length ? (
        <dl className={styles.numberFacts} data-series="1">
          {facts.map(([glyph, k, v]) => (
            <div key={k} className={styles.numberFact} data-kpi={glyph}>
              <dt>
                <BoxGlyph kind={glyph} />
                {k}
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className={styles.metricBox}>
        <BoxCardBody entries={entries} kind={kind} name={title} field={field} />
      </div>
      <CardFoot note={note ?? null} reserve={reserveFoot} />
    </Card>
  );
}

/** The Tokens per item card shows when enough traces carry token counts and the counts are not all one value. */
export function showTokensCard(tokens: ReadonlyArray<{ v: number }>): boolean {
  if (tokens.length < MIN_TRACE_ITEMS || !tokens.some((t) => t.v > 0)) return false;
  return tokens.some((t) => t.v !== tokens[0]!.v);
}

export function OverviewTab() {
  const { items, api, payload } = useRunPage();
  const rows = useMemo(() => items.map((i) => i.row), [items]);
  const cards = useMemo(
    () =>
      api.ctx.model.metricNames
        .map((m) => metricCardModel(api.ctx, rows, m))
        .filter((c): c is MetricCardModel => !!c),
    [api.ctx, rows],
  );
  const numeric = useMemo(
    () =>
      new Map(
        cards
          .filter((c) => c.kind === 'numeric')
          .map((c) => [c.metric, metricEntries(api.ctx, rows, c.metric)]),
      ),
    [cards, api.ctx, rows],
  );
  const tokens = useMemo(() => traceEntries(rows, 'tokens'), [rows]);
  // Box plot cards (numeric metrics, tokens) share their own rows: a short plot never sits beside a tall histogram,
  // so no card stretches over dead space (round 5 R2).
  const scoreCards = cards.filter((c) => c.kind !== 'numeric');
  const numericCards = cards.filter((c) => c.kind === 'numeric');
  // tokens only when the traces carry token counts (round 10: not applicable means not shown), and only when the
  // counts differ (r26, S5: one flat value is a line, not a distribution; the other cards then fill the row)
  const showTokens = showTokensCard(tokens);
  // a row whose cards all lack a note has no foot; one note keeps the foot line on every card of that grid
  const scoreNotes = scoreCards.some((c) => c.errorNote);
  // cv4 Y9: the same note on every score card is said once, in one line under the grid, with the hatch key
  const firstNote = scoreCards[0]?.errorNote ?? null;
  const sharedNote =
    firstNote && scoreCards.length > 1 && scoreCards.every((c) => c.errorNote?.text === firstNote.text)
      ? firstNote
      : null;
  const numberNotes = numericCards.some((c) => c.errorNote);
  // the next loading frame of this project's runs draws these notes (StageSkeletons)
  const noteSlug = payload.run.project?.slug ?? null;
  const settled = cards.length > 0;
  useRememberCount(RUN_NOTES.score, noteSlug, settled ? +(scoreNotes && !sharedNote) : undefined);
  useRememberCount(RUN_NOTES.number, noteSlug, settled ? +numberNotes : undefined);
  useRememberCount(RUN_NOTES.shared, noteSlug, settled ? +!!sharedNote : undefined);
  if (!cards.length) return <EmptyState compact title="No scored items for these filters" />;
  // RD12: each grid fills its rows (fewest, most even rows; a row's cards share its width). The score cards and the
  // box plot cards keep their own grids, in that order, so each grid balances its own rows.
  const scoreGrid = metricGridStyles(scoreCards.length);
  const numberGrid = metricGridStyles(numericCards.length + +showTokens);
  return (
    <div className={styles.overviewStack}>
      {scoreCards.length ? (
        <div className={styles.metricGrid} style={scoreGrid.grid} data-count={scoreCards.length}>
          {scoreCards.map((c, i) => (
            <ScoreCard
              key={c.metric}
              card={c}
              reserveFoot={scoreNotes}
              sharedNote={!!sharedNote}
              style={scoreGrid.items[i]}
            />
          ))}
        </div>
      ) : null}
      {sharedNote ? (
        <p className={styles.gridNote} data-testid="overview-shared-note">
          <span className={styles.cardNote} title={sharedNote.title}>
            <Icon name="warning" size={12} />
            <span>{sharedNote.text}</span>
          </span>
          {scoreCards.some((c) => c.kind === 'score') ? <HatchKey /> : null}
        </p>
      ) : null}
      {numericCards.length || showTokens ? (
        <div
          className={styles.metricGrid}
          style={numberGrid.grid}
          data-count={numericCards.length + +showTokens}
        >
          {numericCards.map((c, i) => (
            <NumberCard
              key={c.metric}
              title={c.metric}
              kind="numeric"
              entries={numeric.get(c.metric) ?? []}
              field={`metric:${c.metric}`}
              note={c.errorNote}
              reserveFoot={numberNotes}
              style={numberGrid.items[i]}
            />
          ))}
          {showTokens ? (
            <NumberCard
              title="Tokens per item"
              kind="tokens"
              entries={tokens}
              field="tokens"
              reserveFoot={numberNotes}
              style={numberGrid.items[numericCards.length]}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

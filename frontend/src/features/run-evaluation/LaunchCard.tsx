/**
 * One launch: its state in plain words (place in the queue while it waits), and when it is done the results summary,
 * one line per metric: its average, how many items passed and a bar of that share. The full run is one link away.
 */
import type { Launch, LaunchField } from '@/api/launchPresets';
import { runPath } from '@/app/routes';
import { formatDateParts } from '@/lib/format';
import { Card, Tag, TextLink } from '@/ui';
import { formatMean, passLine, passShare, phaseLabel, phaseTone, valueText } from './lib';
import styles from './RunEvaluation.module.css';

export interface LaunchCardProps {
  launch: Launch;
  slug: string;
  /** The preset's fields, to name the values the launch used. */
  fields?: readonly LaunchField[];
  /** Show the evaluation's name (the list of every launch). */
  showName?: boolean;
}

function startedAt(iso: string): string {
  const { date, time } = formatDateParts(iso);
  return time ? `${date}, ${time}` : date;
}

export function LaunchCard({ launch, slug, fields = [], showName }: LaunchCardProps) {
  const summary = launch.summary;
  const used = fields.filter((f) => launch.values[f.pointer] !== undefined);
  return (
    <Card as="article" className={styles.launch} data-phase={launch.phase}>
      <div className={styles.launchHead}>
        <Tag tone={phaseTone(launch.phase)}>{phaseLabel(launch.phase)}</Tag>
        {showName && launch.launch_preset_name ? (
          <span className={styles.launchName}>{launch.launch_preset_name}</span>
        ) : null}
        <span className={styles.launchTime}>Started {startedAt(launch.created_at)}</span>
      </div>
      <p className={styles.launchMessage} role={launch.phase === 'failed' ? 'alert' : undefined}>
        {launch.message}
      </p>
      {launch.detail ? (
        <p className={styles.launchDetail}>Detail for the eval team: {launch.detail}</p>
      ) : null}
      {used.length ? (
        <p className={styles.launchValues}>
          {used.map((f) => `${f.label}: ${valueText(launch.values[f.pointer])}`).join(' · ')}
        </p>
      ) : null}
      {summary ? (
        <div className={styles.summary}>
          <p className={styles.summaryLead}>
            {summary.item_count} item{summary.item_count === 1 ? '' : 's'} checked
            {summary.error_item_count ? `, ${summary.error_item_count} could not be answered` : ''}.
          </p>
          {summary.metrics.length ? (
            <ul className={styles.metrics} aria-label="Results by metric">
              {summary.metrics.map((metric) => (
                <li key={metric.name} className={styles.metric}>
                  <span className={styles.metricLabel}>{metric.label}</span>
                  <span className={styles.metricMean} title="Average score">
                    {formatMean(metric.mean)}
                  </span>
                  <span className={styles.metricPass}>{passLine(metric)}</span>
                  <span className={styles.metricBar} aria-hidden="true">
                    <span
                      className={styles.metricBarFill}
                      style={{ inlineSize: `${Math.round(passShare(metric) * 100)}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.help}>This run has no scores yet.</p>
          )}
        </div>
      ) : null}
      {launch.run_id ? (
        <TextLink to={runPath(slug, launch.run_id)} arrow>
          {launch.phase === 'done' ? 'See every answer' : 'Open the run'}
        </TextLink>
      ) : null}
    </Card>
  );
}

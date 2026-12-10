/**
 * The compare page's hero (round 19, owner: "this part needs serious work to be on par with the run details page"):
 * the run page's hero card (`RunHero`), band for band. Band 1: the title, Copy link and the shared status at the
 * start; the page controls (Compare | Sweep, Baseline) and Export HTML at the end, where the run page has its
 * actions. Then the page's notices, then the labelled facts in the run hero's grid (what the runs share, or how many
 * differ). A cohort compare adds the "Compare sides" band under a hairline: one compact chip per side with its
 * letter tile, its editable label and its runs behind a popover.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useModelIndex } from '@/api/dashboard';
import { DatasetVersionTag } from '@/features/run-detail/components/DatasetChip';
import { Fact } from '@/features/run-detail/components/RunHero';
import heroStyles from '@/features/run-detail/components/RunHero.module.css';
import { runEntityLinks } from '@/features/run-detail/lib/heroModel';
import { modelSeriesOf } from '@/features/runs-list/model';
import { keepInPlace } from '@/lib/keepInPlace';
import { platformUrl } from '@/lib/runtime';
import {
  Button,
  Card,
  CopyButton,
  Icon,
  IconButton,
  LinkButton,
  ModelTag,
  Popover,
  RunStatusBadge,
  SegmentedControl,
  TaskTag,
  TextField,
  UserName,
} from '@/ui';
import { useCompare } from '../CompareContext';
import { comparesPasses } from '../lib/labels';
import { displayBases, inDisplayOrder, sideOrder } from '../lib/order';
import { compareTitle, compareTitleParts } from '../lib/title';
import { sharedStatus } from './CompareBar';
import { Notices } from './Notices';
import { RunTag } from './RunTag';
import { BaselineSelect } from './SelectionBar';
import styles from './CompareHero.module.css';

/** r26 (D8): why Sweep is off when the runs make no two sides (the hero's Compare | Sweep switch). */
export const SWEEP_NEEDS_SIDES =
  'Sweep compares two sides. To get two sides, pick Cohort A and Cohort B on the Runs page.';

/** `GET /api/compare/export-html`: a summary of the runs plus each run's offline report, in one file. */
export const MAX_EXPORT_RUNS = 8;
export function compareExportUrl(bases: string[]): string {
  const query = bases.map((id) => `files=${encodeURIComponent(id)}`).join('&');
  return platformUrl(`/api/compare/export-html?${query}`);
}

/** The distinct non-empty values, in first-seen order. */
function distinct(values: Array<string | null | undefined>): string[] {
  return Array.from(new Set(values.map((v) => String(v ?? '').trim()).filter(Boolean)));
}

/** A link around a fact value when the page knows where it goes (the run hero's MetaLink). */
function MetaLink({ to, title, children }: { to: string | null; title?: string; children: ReactNode }) {
  return to ? (
    <Link className={heroStyles.metaLink} to={to} title={title} data-link="block">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

/** "N tasks" when the runs differ in more ways than fit the fact. */
const MAX_TAGS = 3;

function Many({
  values,
  noun,
  render,
}: {
  values: string[];
  noun: string;
  render: (v: string) => ReactNode;
}) {
  if (values.length > MAX_TAGS)
    return (
      <span title={values.join(', ')}>
        {values.length} {noun}
      </span>
    );
  return (
    <span className={styles.tags}>
      {values.map((v) => (
        <span key={v} className={styles.tag}>
          {render(v)}
        </span>
      ))}
    </span>
  );
}

function CompareFacts() {
  const { model, columns, order } = useCompare();
  // one entry per run, in display order (lib/order: the baseline's first), so differing facts list it first
  const ordered = inDisplayOrder(model.runs, order).map(({ item }) => item);
  const runs = ordered.filter((r, i) => ordered.findIndex((o) => o.base === r.base) === i).map((r) => r.run);
  const first = runs[0];
  const projects = distinct(runs.map((r) => r.project?.slug));
  const slug = projects.length === 1 ? projects[0] : undefined;
  const links = first ? runEntityLinks(first, slug) : null;
  const tasks = distinct(runs.map((r) => r.task_name));
  const datasets = distinct(runs.map((r) => r.dataset_name));
  const versions = distinct(runs.map((r) => (r.dataset_version == null ? '' : String(r.dataset_version))));
  const models = distinct(runs.map((r) => r.model_name ?? (r.config?.model as string | undefined)));
  const owners = distinct(runs.map((r) => r.owner?.id));
  const projectNames = distinct(runs.map((r) => r.project?.name));
  const reasoning = runs.some((r) => r.trace_stats?.has_reasoning);
  const modelIndex = useModelIndex(slug);
  const passes = comparesPasses(model.runs);
  const passCount = model.runs[0]?.run.pass_count;
  return (
    <dl
      className={`${heroStyles.facts} ${styles.facts}`}
      aria-label="Comparison facts"
      data-testid="compare-hero-facts"
    >
      {passes ? (
        <Fact label="Passes">
          <span className={styles.num}>
            {model.runs.length}
            {passCount && passCount !== model.runs.length ? ` of ${passCount}` : ''}
          </span>
        </Fact>
      ) : (
        <Fact label="Runs">
          <span className={heroStyles.mono}>{model.bases.length}</span>
        </Fact>
      )}
      <Fact label={tasks.length > 1 ? 'Tasks' : 'Task'}>
        {tasks.length ? (
          <Many
            values={tasks}
            noun="tasks"
            render={(t) =>
              tasks.length === 1 ? (
                <MetaLink to={links?.task ?? null} title={`Runs of task ${t}`}>
                  <TaskTag name={t} />
                </MetaLink>
              ) : (
                <TaskTag name={t} />
              )
            }
          />
        ) : null}
      </Fact>
      <Fact label={datasets.length > 1 ? 'Datasets' : 'Dataset'}>
        {datasets.length === 1 && first ? (
          <MetaLink to={links?.dataset ?? null} title={links?.datasetTitle}>
            <DatasetVersionTag
              name={first.dataset_name}
              version={versions.length === 1 ? first.dataset_version : null}
              status={versions.length === 1 ? first.dataset_version_status : null}
              aliases={versions.length === 1 ? first.dataset_aliases : null}
            />
          </MetaLink>
        ) : datasets.length ? (
          <Many values={datasets} noun="datasets" render={(d) => <DatasetVersionTag name={d} />} />
        ) : null}
      </Fact>
      <Fact label={models.length > 1 ? 'Models' : 'Model'}>
        {models.length ? (
          <Many
            values={models}
            noun="models"
            render={(m) => {
              const tag = (
                <ModelTag
                  name={m}
                  title={m}
                  series={modelSeriesOf(modelIndex, m, reasoning)}
                  reasoning={reasoning}
                />
              );
              return models.length === 1 ? (
                <MetaLink to={links?.model ?? null} title={`Runs of model ${m}`}>
                  {tag}
                </MetaLink>
              ) : (
                tag
              );
            }}
          />
        ) : null}
      </Fact>
      <Fact label="Owner">
        {owners.length === 1 && first?.owner ? (
          <MetaLink to={links?.owner ?? null} title="Runs of this owner">
            <UserName id={first.owner.id} name={first.owner.display_name} email={first.owner.email} />
          </MetaLink>
        ) : owners.length > 1 ? (
          <span>{owners.length} owners</span>
        ) : null}
      </Fact>
      <Fact label={projectNames.length > 1 ? 'Projects' : 'Project'}>
        {projectNames.length === 1 ? (
          <MetaLink to={links?.project ?? null} title={`Runs in ${projectNames[0]}`}>
            {projectNames[0]}
          </MetaLink>
        ) : projectNames.length > 1 ? (
          <span>{projectNames.length} projects</span>
        ) : null}
      </Fact>
      <Fact label="Aligned items">
        {model.unpaired ? (
          <span>Not paired</span>
        ) : (
          <span className={heroStyles.mono} data-testid="compare-aligned-items">
            {model.itemIds.length}
          </span>
        )}
      </Fact>
      {columns.length !== model.bases.length && !passes ? (
        <Fact label="Columns">
          <span className={heroStyles.mono}>{columns.length}</span>
        </Fact>
      ) : null}
    </dl>
  );
}

/** One side of a cohort compare: its letter tile, its editable label, and its runs behind a popover. */
function SideChip({ side }: { side: 'left' | 'right' }) {
  const { cohorts, c, model, letter, order } = useCompare();
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  if (!cohorts) return null;
  const label = side === 'left' ? cohorts.leftLabel : cohorts.rightLabel;
  const tag = side === 'left' ? 'A' : 'B';
  const refs = side === 'left' ? cohorts.left : cohorts.right;
  // the side's runs in display order (lib/order: the baseline first)
  const members = inDisplayOrder(model.runs, order)
    .map(({ item }) => item)
    .filter((r) => refs.includes(r.ref));
  const count = refs.length;
  // r26 (D9): the side's tile takes its first run's colour in display order (lib/cohortAverages `SideInfo.index`)
  const firstRef = members[0]?.ref;
  const tileIndex = Math.max(
    0,
    model.runs.findIndex((r) => r.ref === firstRef),
  );
  const commit = (value: string) => {
    setEditing(false);
    // an empty label returns the side to its default name (the controller's rule)
    if (value.trim() !== label)
      c.setCohortLabels(side === 'left' ? { leftLabel: value.trim() } : { rightLabel: value.trim() });
  };
  return (
    <span className={styles.side} data-part="cohort-side">
      <RunTag index={tileIndex} letter={tag} showName={false} bare />
      {editing ? (
        <TextField
          label={`Label for cohort ${tag}`}
          hideLabel
          autoFocus
          defaultValue={label}
          width="18ch"
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <>
          <span className={styles.sideName} title={label}>
            {label}
          </span>
          <IconButton label={`Rename cohort ${tag}`} icon="edit" onPress={() => setEditing(true)} />
        </>
      )}
      <Popover
        label={`Runs on side ${tag}`}
        placement="bottom start"
        isOpen={open}
        onOpenChange={setOpen}
        trigger={
          <Button
            size="sm"
            variant="text"
            aria-expanded={open}
            data-part="cohort-side-runs"
            iconEnd={<Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} />}
          >
            {count} run{count === 1 ? '' : 's'}
          </Button>
        }
      >
        <div className={styles.members} data-part="cohort-side-members">
          <div className={styles.membersTitle}>
            Side {tag} · {label}
          </div>
          <ul className={styles.memberList}>
            {members.map((m) => (
              <li key={m.ref}>
                <RunTag index={m.position} letter={letter(m.position)} name={m.label} title={m.title} />
              </li>
            ))}
          </ul>
        </div>
      </Popover>
    </span>
  );
}

/**
 * Band 3 of a cohort compare: the two sides under the run hero's hairline, as one labelled fact (the run hero's Fact
 * recipe, sentence case; no uppercase eyebrow band, owner r19).
 */
function SidesBand() {
  const { cohorts, model, baseline } = useCompare();
  if (!cohorts) return null;
  // the baseline's side first (lib/order); each side keeps its letter
  const [first, second] = sideOrder(model, baseline, cohorts) as ['left' | 'right', 'left' | 'right'];
  return (
    <div
      className={`${heroStyles.context} ${styles.sides}`}
      role="group"
      aria-label="Compare sides"
      data-part="cohort-banner"
    >
      <dl className={styles.sidesFact}>
        <Fact label="Compare sides">
          <span className={styles.sideRow}>
            <SideChip side={first} />
            <span className={styles.vs} aria-hidden="true">
              vs
            </span>
            <SideChip side={second} />
          </span>
        </Fact>
      </dl>
    </div>
  );
}

export function CompareHero() {
  const { model, baseline, cohorts, c, order } = useCompare();
  const parts = compareTitleParts(model, baseline);
  const title = compareTitle(model, baseline);
  const status = sharedStatus(model.runs.map((r) => r.run.status));
  const sweep = c.view.tab === 'sweep' && !!cohorts;
  const tooMany = model.bases.length > MAX_EXPORT_RUNS;
  // r24 QA: the disabled export says why (on hover and on keyboard focus: the platform's disabled-reason recipe)
  const exportBlocked = tooMany
    ? `Export at most ${MAX_EXPORT_RUNS} runs at once.`
    : model.bases.length < 2
      ? comparesPasses(model.runs)
        ? 'Export needs two or more runs. To export these passes, use Export HTML on the run page.'
        : 'Export needs two or more runs.'
      : null;
  return (
    <Card
      as="section"
      aria-label="Comparison summary"
      className={heroStyles.hero}
      data-part="title-block"
      data-testid="compare-hero"
    >
      <div className={heroStyles.heroBody}>
        <div className={`${heroStyles.top} ${styles.titleRow}`}>
          <div className={heroStyles.headline}>
            <h1 className={heroStyles.name} data-testid="compare-title" title={title}>
              {parts.map((p, i) =>
                p.id ? (
                  // a run id keeps the run page title's id style (RunHero `.name[data-id]`: mono)
                  <span key={i} className={styles.titleId} data-id="">
                    {p.text}
                  </span>
                ) : (
                  p.text
                ),
              )}
            </h1>
            <CopyButton text={() => window.location.href} label="Copy link to this comparison" icon="link" />
            {status ? (
              <span className={heroStyles.status}>
                <RunStatusBadge status={status} label={status} />
              </span>
            ) : null}
          </div>
          <div className={heroStyles.right} data-part="page-actions">
            {/* r26 (D8): the switch stays in view; with no two sides Sweep is off and says why (hover and focus) */}
            <SegmentedControl<'compare' | 'sweep'>
              label="View"
              value={sweep ? 'sweep' : 'compare'}
              // The other tab has another height: hold the switch where it is (a short tab clamps at the page end).
              onChange={(v) =>
                keepInPlace(document.querySelector('[data-part="page-actions"]'), () => c.setView({ tab: v }))
              }
              options={[
                { value: 'compare', label: 'Compare' },
                { value: 'sweep', label: 'Sweep', disabled: !cohorts, disabledReason: SWEEP_NEEDS_SIDES },
              ]}
            />
            <BaselineSelect />
            <LinkButton
              // r26 (D9): the runs in display order: the export letters them A, B, C... and takes the first as baseline
              href={compareExportUrl(displayBases(model, order))}
              download
              size="sm"
              variant="accent"
              icon={<Icon name="download" size={12} />}
              isDisabled={!!exportBlocked}
              disabledReason={exportBlocked ?? undefined}
              title={exportBlocked ? undefined : 'Download this comparison as one self-contained HTML file'}
            >
              Export HTML
            </LinkButton>
          </div>
        </div>
        <Notices />
        <CompareFacts />
        <SidesBand />
      </div>
    </Card>
  );
}

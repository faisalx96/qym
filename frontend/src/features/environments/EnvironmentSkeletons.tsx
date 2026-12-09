/**
 * The environment page while it loads: the real sections (Status, Schema, Tasks, LLM model groups, Default preset,
 * Saved presets, Ranking, Policies) with their real titles, descriptions and labels, and bones where the values go.
 * Each block reuses the loaded component's CSS module classes, so its height is the loaded height. Light on purpose
 * (only `@/ui` and CSS modules): the route skeleton can draw the same frame before the page's chunk has loaded.
 */
import type { EvalEnvironment } from '@/api/evalCommon';
import { INERT } from '@/features/shell/skeletons/parts';
import {
  Bone,
  Button,
  Card,
  Disclosure,
  InlineNotice,
  KeyValueGrid,
  SkeletonFrame,
  StateTag,
  Tag,
  TextField,
} from '@/ui';
import { LATENCY_ROLE_HELP, LATENCY_ROLE_LABEL } from './copy';
import styles from './EnvironmentPage.module.css';
import slotStyles from './SlotEditor.module.css';
import tableStyles from './EnvironmentsTable.module.css';
import { Section } from './Section';

const ROLE_NAMES = ['Model', 'Base URL', 'API key'];

/** One LLM model group card in its loaded shape: name and key tags, then the three role cells of one key set. */
export function SlotCardSkeleton({ seed = 0 }: { seed?: number }) {
  return (
    <Card as="article" aria-hidden="true">
      <div className={slotStyles.stack}>
        <header className={slotStyles.header}>
          <span className={slotStyles.title}>
            <Bone w={`${12 + (seed % 3) * 3}ch`} />
          </span>
          <Tag kind="data">
            <Bone w="8ch" />
          </Tag>
        </header>
        <div className={slotStyles.keysets}>
          <div className={slotStyles.keyset}>
            <div className={slotStyles.roles}>
              {ROLE_NAMES.map((name) => (
                <div key={name} className={slotStyles.role}>
                  <span className={slotStyles.roleName}>{name}</span>
                  <span className={slotStyles.pointer}>
                    <Bone w="16ch" />
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

/** The number of LLM model groups the environment record already counts (its current schema's slots). */
export function slotCount(env: EvalEnvironment | null | undefined): number | null {
  const counts = env?.model_slots?.counts;
  if (!counts) return null;
  return (counts.confirmed ?? 0) + (counts.proposed ?? 0) + (counts.stale ?? 0);
}

/** The LLM model groups body while the slots load: one card per counted slot (one when the count is unknown). */
export function SlotsBodySkeleton({ env }: { env?: EvalEnvironment | null }) {
  const count = slotCount(env);
  if (count === 0) return <div className={styles.empty}>No LLM settings detected in this schema.</div>;
  return (
    <>
      {env?.model_slots?.needs_confirmation ? <SlotsNeedGroupingNotice /> : null}
      <SkeletonFrame label="Loading LLM groups" className={slotStyles.cards}>
        {Array.from({ length: count ?? 1 }, (_, i) => (
          <SlotCardSkeleton key={i} seed={i} />
        ))}
      </SkeletonFrame>
    </>
  );
}

/** One version row of the default preset history (the closed Disclosure with its summary line). */
export function VersionRowSkeleton({ seed = 0 }: { seed?: number }) {
  return (
    <div {...INERT}>
      <Disclosure
        className={styles.version}
        title={
          <span className={styles.versionSummary}>
            <Tag kind="version">
              <Bone w="2ch" />
            </Tag>
            <Bone w={`${8 + (seed % 3) * 2}ch`} />
            <Bone w="6ch" />
          </span>
        }
      />
    </div>
  );
}

/** The version history rows while they load: one per published version (the version number counts them). */
export function VersionRowsSkeleton({ count }: { count: number }) {
  return (
    <SkeletonFrame label="Loading the version history" className={styles.history}>
      {Array.from({ length: Math.max(1, count) }, (_, i) => (
        <VersionRowSkeleton key={i} seed={i} />
      ))}
    </SkeletonFrame>
  );
}

const DEFAULT_PRESET_DESC =
  'The default base of every launch on this environment. Each publish adds a version; earlier versions never change.';
const SAVED_PRESETS_DESC =
  'Named starting points saved on this environment. Open one in the launch form to start from it.';

/**
 * The Default preset and Saved presets sections while the presets load. With the environment record the current
 * version is known (`official_preset_version`), so the body is the empty line or the current-version block with one
 * history row per version; without it, the current-version block with one row.
 */
export function PresetsSkeleton({ env, canEdit }: { env?: EvalEnvironment | null; canEdit: boolean }) {
  const version = env ? env.official_preset_version : 1;
  return (
    <>
      <Section
        id="env-default-preset"
        title="Default preset"
        description={DEFAULT_PRESET_DESC}
        actions={
          canEdit && env?.is_active !== false ? (
            <div {...INERT}>
              <Button variant="accent">{version == null ? 'Publish v1' : 'Edit and publish'}</Button>
            </div>
          ) : null
        }
      >
        <SkeletonFrame label="Loading presets" className={styles.body}>
          {canEdit ? null : (
            <p className={styles.muted}>
              Only project managers publish the default preset. You can view every version.
            </p>
          )}
          {version == null ? (
            <div className={styles.empty}>
              No default preset yet. Launches on this environment start from Blank.
            </div>
          ) : (
            <>
              <dl className={styles.kv}>
                <dt>Current</dt>
                <dd>
                  <Tag kind="version">
                    <Bone w="2ch" />
                  </Tag>
                </dd>
                <dt>Published</dt>
                <dd>
                  <Bone w="18ch" />
                </dd>
                <dt>Release notes</dt>
                <dd>
                  <Bone w="30ch" />
                </dd>
              </dl>
              <div className={styles.history}>
                <div className={styles.subtitle}>
                  Version history{' '}
                  <Tag kind="count">
                    <Bone w="1ch" />
                  </Tag>
                </div>
                {Array.from({ length: Math.max(1, version) }, (_, i) => (
                  <VersionRowSkeleton key={i} seed={i} />
                ))}
              </div>
            </>
          )}
        </SkeletonFrame>
      </Section>
      <Section id="env-saved-presets" title="Saved presets" description={SAVED_PRESETS_DESC}>
        <div className={styles.empty} aria-hidden="true">
          <Bone w="20ch" />
        </div>
      </Section>
    </>
  );
}

/** A form field of the settings sections: the real field, empty and disabled (its value is data). */
function FieldSkeleton({ label, help }: { label: string; help?: string }) {
  return <TextField label={label} value="" isDisabled help={help} />;
}

/**
 * The whole environment body before the environment record has arrived (a reload on the page). With the record in
 * the list cache the page draws the real sections instead (EnvironmentPanelBody), so this frame shows on a cold load
 * only.
 */
export function EnvironmentBodySkeleton({ canEdit }: { canEdit: boolean }) {
  const button = (label: string) =>
    canEdit ? (
      <div {...INERT}>
        <Button variant="neutral">{label}</Button>
      </div>
    ) : null;
  return (
    <SkeletonFrame label="Loading environment" className={styles.body}>
      <Section id="env-status" title="Status" actions={button('Test connection')}>
        <KeyValueGrid
          aria-label="Status"
          columns={4}
          items={[
            { key: 'state', label: 'State', value: <Bone w="6ch" /> },
            {
              key: 'health',
              label: 'Health',
              value: (
                <div className={tableStyles.healthCell}>
                  <StateTag tone="neutral">
                    <Bone w="6ch" />
                  </StateTag>
                  <span className={tableStyles.meta}>
                    <Bone w="6ch" />
                  </span>
                </div>
              ),
            },
            { key: 'key', label: 'API key', value: <Bone w="8ch" /> },
            {
              key: 'preset',
              label: 'Default preset',
              value: (
                <Tag kind="version">
                  <Bone w="2ch" />
                </Tag>
              ),
            },
            { key: 'created', label: 'Created', value: <Bone w="16ch" /> },
          ]}
        />
      </Section>
      <Section
        id="env-schema"
        title="Schema"
        description="The launch form is generated from the service's env-overrides schema."
        actions={button('Refresh schema')}
      >
        <KeyValueGrid
          aria-label="Schema"
          columns={4}
          items={[
            { key: 'hash', label: 'Hash', value: <Bone w="12ch" /> },
            { key: 'fetched', label: 'Fetched', value: <Bone w="6ch" /> },
            { key: 'settings', label: 'Settings', value: <Bone w="3ch" /> },
          ]}
        />
      </Section>
      <Section id="env-tasks" title="Tasks" description="What this service offers for an experiment's task.">
        <div className={styles.taskLine}>
          <span className={styles.help}>
            <Bone w="36ch" />
          </span>
        </div>
      </Section>
      <Section
        id="env-slots"
        title="LLM model groups"
        description="Each group is one LLM picked at launch, and the sets of keys its model fills."
      >
        <div className={slotStyles.cards}>
          <SlotCardSkeleton />
        </div>
      </Section>
      <PresetsSkeleton canEdit={canEdit} />
      <Section id="env-ranking" title="Ranking" description="How best runs on this environment are ranked.">
        <div className={styles.formGrid} {...INERT}>
          <FieldSkeleton label="Ranking metric" />
          <FieldSkeleton label="k" />
        </div>
      </Section>
      <Section
        id="env-policies"
        title="Policies"
        description="Limits applied to experiments launched on this environment."
      >
        <div className={styles.formGrid} {...INERT}>
          <FieldSkeleton label="Max priority" />
          <FieldSkeleton label="Default priority" />
          <FieldSkeleton label={LATENCY_ROLE_LABEL} help={LATENCY_ROLE_HELP} />
        </div>
      </Section>
    </SkeletonFrame>
  );
}

/** The notice of the LLM model groups section while a group still needs confirmation (loaded and loading). */
export function SlotsNeedGroupingNotice() {
  return (
    <InlineNotice tone="warning">
      Group LLM settings to pick project models. Until then the launch form shows LLM fields as raw inputs.
    </InlineNotice>
  );
}

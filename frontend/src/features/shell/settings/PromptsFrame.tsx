/**
 * The AI prompts tab's frame while its prompts load. The tab and the route skeleton draw the same frame, so nothing
 * moves when the route hands over to the tab or when the prompts arrive. Keep this module light: the route skeleton
 * is in the main chunk.
 */
import { Bone, Button, Icon, SkeletonFrame, Text, Textarea, type IconName } from '@/ui';
import { INERT } from '../skeletons/parts';
import { PROMPTS_DESCRIPTION } from './copy';
import styles from './settings.module.css';
import { SaveFooter, SettingsCard } from './SettingsCard';

/** Each prompt type: its name, one line on what it does, and an icon (the old settings page's list, round 10). */
export const PROMPT_TYPES: Record<string, { label: string; description: string; icon: IconName }> = {
  llm_analyzer: {
    label: 'LLM analyzer',
    description: 'Diagnoses why an item got its result for a metric.',
    icon: 'sparkles',
  },
  aggregator: {
    label: 'Aggregator',
    description: 'Merges root-cause labels that name the same diagnosis.',
    icon: 'chain',
  },
  rules_writer: {
    label: 'Rules writer',
    description: 'Writes reusable diagnostic rules from documents and approved examples.',
    icon: 'book',
  },
};
export const labelOf = (k: string) => PROMPT_TYPES[k]?.label ?? k;

/** The editor grows with the prompt, so most prompts show in full with no inner scroll (round 11: "expand"). */
export const PROMPT_EDITOR_MAX_ROWS = 48;
export function editorRows(text: string): number {
  const lines = text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 110)), 0);
  return Math.min(PROMPT_EDITOR_MAX_ROWS, Math.max(16, lines + 1));
}

/** Bone lines in the editor, in paragraphs like a prompt's (0 = a blank line). */
const LINES = [
  '96%',
  '70%',
  0,
  '94%',
  '58%',
  0,
  '97%',
  '92%',
  '95%',
  '90%',
  '64%',
  0,
  '93%',
  '96%',
  '88%',
  '52%',
];

const noop = () => undefined;

/**
 * The tab as it loads: the card, the rail of the three shipped prompt types, and the first type's editor at its
 * loaded size. The shipped LLM analyzer prompt is long enough to fill the editor's row cap, so the editor is drawn at
 * that cap.
 */
export function PromptsLoadingFrame({ readOnly = false }: { readOnly?: boolean }) {
  const keys = Object.keys(PROMPT_TYPES);
  const first = PROMPT_TYPES[keys[0]!]!;
  return (
    <div {...INERT}>
      <SkeletonFrame label="Loading prompts">
        <SettingsCard title="AI prompts" description={PROMPTS_DESCRIPTION}>
          <div className={styles.promptLayout}>
            <div
              className={styles.promptRail}
              role="tablist"
              aria-label="Prompts"
              aria-orientation="vertical"
            >
              {keys.map((k, i) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={i === 0}
                  tabIndex={-1}
                  className={styles.promptTab}
                >
                  <span className={styles.promptIcon} aria-hidden="true">
                    <Icon name={PROMPT_TYPES[k]!.icon} />
                  </span>
                  <span className={styles.promptLabel}>{PROMPT_TYPES[k]!.label}</span>
                  <span className={styles.promptState} />
                  <small className={styles.promptDesc}>{PROMPT_TYPES[k]!.description}</small>
                </button>
              ))}
            </div>
            <div className={styles.promptPanel}>
              <div className={styles.cardHeader}>
                <div>
                  <Text variant="md">{first.label}</Text>
                  <Text variant="sm">{first.description}</Text>
                </div>
                {!readOnly ? (
                  <div className={styles.cardAction}>
                    <Button variant="neutral" icon={<Icon name="diff" size={12} />} isDisabled>
                      View diff
                    </Button>
                    <Button
                      variant="danger"
                      icon={<Icon name="retry" size={12} />}
                      isDisabled
                      disabledReason="Already the default"
                    >
                      Restore default
                    </Button>
                  </div>
                ) : null}
              </div>
              <div style={EDITOR_WRAP}>
                <Textarea
                  label="Prompt"
                  value=""
                  rows={PROMPT_EDITOR_MAX_ROWS}
                  mono
                  className={styles.promptEditor}
                  isReadOnly
                />
                {/* The prompt text is data: bone lines inside the editor box, below its label. */}
                <div aria-hidden="true" style={EDITOR_BONES}>
                  {LINES.map((w, i) => (
                    <div key={i}>{w ? <Bone w={w} /> : ' '}</div>
                  ))}
                </div>
              </div>
              <SaveFooter
                dirty={false}
                onSave={noop}
                hideSave={readOnly}
                meta={
                  <>
                    <span>
                      <Bone w="5ch" /> characters
                    </span>
                    <span>
                      edited <Bone w="9ch" />
                    </span>
                  </>
                }
                secondary={
                  <Button variant="neutral" isDisabled disabledReason="No changes to discard">
                    Discard
                  </Button>
                }
              />
            </div>
          </div>
        </SettingsCard>
      </SkeletonFrame>
    </div>
  );
}

const EDITOR_WRAP = { position: 'relative' } as const;
/* The editor's label line (--font-sm at the body's 1.4), the field gap, the 1px edge and the editor's padding. */
const EDITOR_BONES = {
  position: 'absolute',
  insetInline: 'calc(1px + var(--space-md))',
  top: 'calc(var(--font-sm) * 1.4 + var(--space-xs) + 1px + var(--space-sm))',
  fontSize: 'var(--font-base)',
  lineHeight: 1.5,
  pointerEvents: 'none',
} as const;

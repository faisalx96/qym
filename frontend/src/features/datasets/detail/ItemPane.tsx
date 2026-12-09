/** Docked (non-modal) item editor beside the items table: Text/JSON fields, sticky footer, Prev/Next. */
import { useLayoutEffect, useRef, useState } from 'react';
import { useDatasetItem, type Dataset, type DatasetItem, type DatasetVersion } from '@/api/datasets';
import { actionErrorMessage } from '@/lib/http';
import { copyText } from '@/lib/copy';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  IconButton,
  Bone,
  LinkButton,
  SkeletonFrame,
  Text,
  useToast,
  Flag,
} from '@/ui';
import { DisableItemDialog } from '../components/dialogs';
import { ConflictNotice } from '../components/ConflictNotice';
import { FieldEditor } from '../components/FieldEditor';
import { DisabledBanner, EnableButton, useItemStateActions } from '../components/ItemStateUi';
import { useItemEditor } from '../item/useItemEditor';
import { useCachedListItem } from '../lib/cachedItem';
import { formatJson } from '../lib/itemValue';
import fieldStyles from '../components/FieldEditor.module.css';
import { datasetPath } from '../lib/route';
import { SaveFooter } from '@/features/shell/settings/SettingsCard';
import { INERT } from '@/features/shell/skeletons/parts';
import styles from './ItemPane.module.css';
import { APP_LOCALE } from '@/lib/dates';

/** The pane never gets shorter than this, on a short window it scrolls inside. */
const PANE_MIN_HEIGHT = 360;
/** Room between the pane and the bottom of the viewport. */
const PANE_BOTTOM_GAP = 16;

export interface ItemPaneProps {
  slug: string;
  dataset: Dataset;
  version: DatasetVersion;
  itemId: string;
  editable: boolean;
  /** the reader cannot change this dataset (viewer or archived project): no state actions at all */
  readOnly: boolean;
  /** Published version: opens the create-draft flow, then this item opens in the draft. */
  onCreateDraft?: (itemId: string) => void;
  position: { index: number; total: number };
  query: string;
  onClose: () => void;
  onNavigate: (delta: -1 | 1) => void;
  /** Reports dirtiness so the workspace can guard Esc / row changes. */
  onDirtyChange: (dirty: boolean, save: () => Promise<boolean>, reset: () => void) => void;
  onTypeChangeConfirm?: (names: string[]) => Promise<boolean>;
}

export function ItemPane({
  slug,
  dataset,
  version,
  itemId,
  editable,
  readOnly,
  onCreateDraft,
  position,
  query,
  onClose,
  onNavigate,
  onDirtyChange,
  onTypeChangeConfirm,
}: ItemPaneProps) {
  const toast = useToast();
  const q = useDatasetItem(slug, dataset.slug, version.version, itemId);
  // The row the user opened is in the items list: draw it from there while the item request runs (no skeleton).
  const listItem = useCachedListItem(slug, dataset.slug, version.version, itemId);
  const item: DatasetItem | undefined = q.data ?? (q.isPending ? listItem : undefined);
  const editor = useItemEditor(slug, dataset.slug, version.version, item);
  const state = useItemStateActions(slug, dataset.slug, version);
  const [disableOpen, setDisableOpen] = useState(false);
  const disabled = item?.state === 'disabled';
  const published = version.status !== 'draft';
  // Saving a field as a different type (string -> number ...) asks first (UX must-fix 7).
  const [typeConfirm, setTypeConfirm] = useState<{ names: string[]; resolve: (ok: boolean) => void } | null>(
    null,
  );
  const askTypeChange = (names: string[]) =>
    new Promise<boolean>((resolve) => setTypeConfirm({ names, resolve }));
  const answerTypeChange = (ok: boolean) => {
    typeConfirm?.resolve(ok);
    setTypeConfirm(null);
  };

  // Publish dirtiness + imperative save/reset to the workspace on every render.
  const saveAll = async (): Promise<boolean> => {
    if (!editor.valid) return false;
    if (editor.typeChanges.length && !(await (onTypeChangeConfirm ?? askTypeChange)(editor.typeChanges)))
      return false;
    try {
      const saved = await editor.save();
      if (saved) toast.show(`Item ${saved.item_id} saved`, { tone: 'success' });
      // null: someone saved first, and the conflict notice asks what to keep
      return Boolean(saved);
    } catch (e) {
      toast.show(actionErrorMessage('save the item', e), { tone: 'error' });
      return false;
    }
  };
  onDirtyChange(editor.dirty, saveAll, editor.reset);

  // The whole item as JSON, as saved (feedback 17 Nov D2: the table rows no longer carry this action).
  const copyItem = (it: DatasetItem) =>
    void copyText(
      formatJson({
        item_id: it.item_id,
        input: it.input,
        expected_output: it.expected_output,
        metadata: it.metadata,
        labels: it.labels,
      }),
    ).then((ok) =>
      ok
        ? toast.show('Copied item as JSON', { tone: 'success' })
        : toast.show('Copy failed', { tone: 'error' }),
    );

  // cv4 E7: the pane reaches down to the bottom of the viewport, and the field editors grow into the free height.
  const paneRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = paneRef.current;
    if (!el) return undefined;
    let frame = 0;
    let last = -1;
    const fit = () => {
      frame = 0;
      const top = Math.max(0, el.getBoundingClientRect().top);
      const height = Math.max(PANE_MIN_HEIGHT, Math.floor(window.innerHeight - top - PANE_BOTTOM_GAP));
      if (height === last) return;
      last = height;
      el.style.setProperty('--pane-height', `${height}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    fit();
    window.addEventListener('resize', schedule);
    // the page scrolls in a layout element, not the window: listen in the capture phase
    document.addEventListener('scroll', schedule, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, { capture: true });
    };
  }, []);

  return (
    <aside ref={paneRef} className={styles.pane} aria-label={`Item ${itemId}`} data-item-pane={itemId}>
      <header className={styles.head}>
        <div className={styles.headMain}>
          <Text as="span" variant="md" weight={650} mono>
            {itemId}
          </Text>
          <span className={styles.pos}>
            {position.index + 1} / {position.total.toLocaleString(APP_LOCALE)}
          </span>
          {disabled ? (
            <Flag icon="ban" data-status="disabled">
              Disabled
            </Flag>
          ) : null}
          {editable && item && !disabled ? (
            <Button variant="danger" onPress={() => setDisableOpen(true)} data-testid="item-state-action">
              Disable item
            </Button>
          ) : null}
        </div>
        <div className={styles.headActions}>
          {item ? (
            <IconButton
              label="Copy as JSON"
              icon="copy"
              onPress={() => copyItem(item)}
              data-testid="pane-copy-json"
            />
          ) : null}
          <IconButton label="Previous item" icon="chevron-up" onPress={() => onNavigate(-1)} />
          <IconButton label="Next item" icon="chevron-down" onPress={() => onNavigate(1)} />
          <LinkButton
            to={`${datasetPath(slug, dataset.slug)}?${query}`}
            variant="neutral"
            size="sm"
            data-testid="pane-open-page"
          >
            Open page
          </LinkButton>
          <IconButton label="Close editor" icon="close" onPress={onClose} data-testid="pane-close" />
        </div>
      </header>
      <div className={styles.scroll}>
        {q.isPending && !item ? <ItemFieldsSkeleton /> : null}
        {q.isError ? (
          <ErrorState
            compact
            error={q.error}
            title="Couldn’t load this item"
            onRetry={() => void q.refetch()}
          />
        ) : null}
        {item && disabled ? (
          <div className={styles.banner}>
            <DisabledBanner item={item} published={published} />
            {editable ? (
              <div className={styles.bannerAction}>
                <EnableButton loading={state.enabling} onPress={() => void state.enableItem(item.item_id)} />
              </div>
            ) : null}
          </div>
        ) : null}
        {editor.conflict ? (
          <ConflictNotice
            conflict={editor.conflict}
            busy={editor.saving}
            onReview={editor.reviewTheirs}
            onKeep={() =>
              void editor
                .keepMine()
                .then((saved) => saved && toast.show(`Item ${saved.item_id} saved`, { tone: 'success' }))
                .catch((e: unknown) => toast.show(actionErrorMessage('save the item', e), { tone: 'error' }))
            }
          />
        ) : null}
        {item && editor.state ? (
          <div className={styles.fields} data-disabled={disabled ? '' : undefined}>
            <FieldEditor
              compact
              fill
              label="Input"
              value={item.input}
              editable={editable}
              state={editor.state.input}
              onChange={(s) => editor.set('input', s)}
            />
            <FieldEditor
              compact
              fill
              label="Expected output"
              value={item.expected_output}
              editable={editable}
              state={editor.state.expected}
              onChange={(s) => editor.set('expected', s)}
            />
            <FieldEditor
              compact
              fill
              label="Metadata"
              value={item.metadata}
              editable={editable}
              jsonOnly
              state={editor.state.metadata}
              onChange={(s) => editor.set('metadata', s)}
            />
          </div>
        ) : null}
      </div>
      {editable ? (
        <footer className={styles.foot}>
          <SaveFooter
            dirty={editor.dirty}
            saving={editor.saving}
            // cv4 E12: no state text while nothing changed; the disabled Save already says so
            onSave={() => void saveAll()}
            isDisabled={!editor.valid}
            disabledReason={editor.dirty && !editor.valid ? 'Fix the invalid field to save' : undefined}
            secondary={
              <Button
                variant="neutral"
                isDisabled={!editor.dirty || editor.saving}
                disabledReason="No changes to discard"
                onPress={editor.reset}
              >
                Discard
              </Button>
            }
          />
        </footer>
      ) : null}
      {!readOnly && published && item && onCreateDraft ? (
        <footer className={styles.foot}>
          {/* one action to change a published item, the same as on the item page (C142) */}
          <Button
            variant="accent"
            onPress={() => onCreateDraft(item.item_id)}
            data-testid="pane-edit-in-draft"
          >
            Edit in a new draft
          </Button>
        </footer>
      ) : null}
      {item ? (
        <DisableItemDialog
          open={disableOpen}
          onOpenChange={setDisableOpen}
          itemId={item.item_id}
          onConfirm={(reason) => state.disableItem(item.item_id, reason)}
        />
      ) : null}
      <ConfirmDialog
        open={typeConfirm !== null}
        onOpenChange={(o) => {
          if (!o) answerTypeChange(false);
        }}
        title="Change the stored type?"
        description={`These fields will be saved as a different type: ${(typeConfirm?.names ?? []).join(', ')}.`}
        confirmLabel="Save with new type"
        tone="accent"
        onConfirm={() => answerTypeChange(true)}
      />
    </aside>
  );
}

/** The pane's field list while the item loads: the three field cards (label, type, actions) with bones for values. */
function ItemFieldsSkeleton() {
  return (
    <SkeletonFrame label="Loading item" className={styles.fields}>
      {(
        [
          ['Input', [42, 30]],
          ['Expected output', [24]],
          ['Metadata', [4, 20, 16, 4]],
        ] as const
      ).map(([label, lines]) => (
        <section key={label} className={fieldStyles.panel} data-compact="" data-fill="">
          <header className={fieldStyles.head}>
            <div className={fieldStyles.headLeft}>
              <span className={fieldStyles.label}>{label}</span>
              <Bone w="6ch" />
            </div>
            <div className={fieldStyles.headActions} {...INERT}>
              <IconButton label={`Expand ${label}`} icon="expand" />
              <IconButton label={`Copy ${label}`} icon="copy" />
            </div>
          </header>
          <div className={fieldStyles.pre}>
            {lines.map((w, i) => (
              <div key={i}>
                <Bone w={`${w}ch`} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </SkeletonFrame>
  );
}

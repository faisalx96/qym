import { useMemo, useState } from 'react';
import { keepInPlace } from '@/lib/keepInPlace';
import type { SaveState, useDraftRules } from '../useDraftRules';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  CountTile,
  EmptyState,
  Icon,
  IconButton,
  Pagination,
  SearchField,
  Tag,
  Text,
  Textarea,
  TextField,
} from '@/ui';
import s from './rules.module.css';

const PAGE = 10;

const SAVE_TEXT: Record<SaveState, string> = {
  idle: '',
  dirty: 'Unsaved changes…',
  saving: 'Saving draft…',
  saved: 'Draft saved',
  error: 'Save failed',
  invalid: 'Saves when every rule has a title and an instruction',
};

export function RuleEditor({
  draft,
  editable,
}: {
  draft: ReturnType<typeof useDraftRules>;
  editable: boolean;
}) {
  const { rules, state, error, update, add, remove } = draft;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  /** Rule keys waiting for delete confirmation. */
  const [deleting, setDeleting] = useState<string[] | null>(null);
  /** C229: a field shows its error only after the user leaves it ("<key>:title", "<key>:instruction"). */
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const touch = (id: string) => setTouched((cur) => (cur.has(id) ? cur : new Set(cur).add(id)));

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? rules.filter((r) => `${r.title} ${r.instruction}`.toLocaleLowerCase().includes(q)) : rules;
  }, [rules, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const current = Math.min(page, pages);
  const shown = filtered.slice((current - 1) * PAGE, current * PAGE);
  const allChecked = filtered.length > 0 && filtered.every((r) => checked.has(r.key));

  return (
    <div className={s.editor}>
      <div className={s.ruleTools}>
        <SearchField
          label="Search rules"
          placeholder="Search rules"
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
          onClear={() => setQuery('')}
          width="var(--search-width)"
        />
        {editable ? (
          <>
            {/* cv5 Y3: the bulk controls have a function only after a rule is checked, so they show only then */}
            {checked.size ? (
              <>
                <Checkbox
                  isSelected={allChecked}
                  onChange={(v) => setChecked(v ? new Set(filtered.map((r) => r.key)) : new Set())}
                  isDisabled={filtered.length === 0}
                >
                  Select all filtered
                </Checkbox>
                <Button size="sm" variant="danger" onPress={() => setDeleting([...checked])}>
                  Delete selected<CountTile>{checked.size}</CountTile>
                </Button>
              </>
            ) : null}
            <span className={s.spacer} />
            {/* cv5 L3: the rule list creates its entity from one primary button (design language "Create action") */}
            <Button
              size="sm"
              variant="primary"
              icon={<Icon name="plus" size={12} />}
              onPress={() => {
                const key = add();
                setQuery('');
                setPage(1);
                setOpen(key);
              }}
            >
              Add rule
            </Button>
          </>
        ) : null}
      </div>
      <span role="status" aria-live="polite" className={s.saveState} data-state={state}>
        {editable ? SAVE_TEXT[state] : ''}
        {state === 'error' && error ? `: ${error}` : ''}
      </span>

      {shown.length ? (
        <ul className={s.ruleList} aria-label="Rules">
          {shown.map((r) => {
            const isOpen = open === r.key;
            const titleError = editable && touched.has(`${r.key}:title`) && !r.title.trim();
            const instructionError = editable && touched.has(`${r.key}:instruction`) && !r.instruction.trim();
            const incomplete = editable && (!r.title.trim() || !r.instruction.trim());
            const invalid = titleError || instructionError;
            return (
              <li key={r.key} className={s.rule} data-open={isOpen ? '' : undefined}>
                <div className={s.ruleHead}>
                  {editable ? (
                    <Checkbox
                      hideLabel
                      aria-label={`Select ${r.title || 'untitled rule'}`}
                      isSelected={checked.has(r.key)}
                      onChange={(v) =>
                        setChecked((cur) => {
                          const next = new Set(cur);
                          if (v) next.add(r.key);
                          else next.delete(r.key);
                          return next;
                        })
                      }
                    />
                  ) : null}
                  <button
                    type="button"
                    className={s.ruleToggle}
                    aria-expanded={isOpen}
                    // one rule is open at a time: opening this one closes one above it, so hold this row in place
                    onClick={(e) => keepInPlace(e.currentTarget, () => setOpen(isOpen ? null : r.key))}
                  >
                    <Icon name={isOpen ? 'collapse' : 'expand'} size={12} />
                    <span dir="auto">{r.title || 'Untitled rule'}</span>
                  </button>
                  {invalid ? (
                    <Tag kind="data" tone="warning">
                      incomplete
                    </Tag>
                  ) : null}
                  {r.inferred_from ? <Tag kind="data">{r.inferred_from}</Tag> : null}
                  {editable ? (
                    <IconButton
                      tile
                      tone="danger"
                      icon="trash"
                      label={`Delete rule ${r.title || 'untitled'}`}
                      onPress={() => setDeleting([r.key])}
                    />
                  ) : null}
                </div>
                {isOpen && !editable ? (
                  // C213: a read-only rule reads as text, not as inputs that refuse typing
                  <div className={s.ruleBody} data-testid="rule-readonly">
                    <Text variant="base" as="p" dir="auto" className={s.ruleText}>
                      {r.instruction || '—'}
                    </Text>
                    {r.explanation ? (
                      <Text variant="sm" tone="muted" as="p">
                        {`Why this rule helps: ${r.explanation}`}
                      </Text>
                    ) : null}
                  </div>
                ) : isOpen ? (
                  <div className={s.ruleBody}>
                    <TextField
                      label="Title"
                      value={r.title}
                      isReadOnly={!editable}
                      onChange={(v) => update(r.key, { title: v })}
                      onBlur={() => touch(`${r.key}:title`)}
                      errorMessage={titleError ? 'Title is required.' : undefined}
                      isInvalid={titleError}
                      autoFocus={editable && !r.title}
                    />
                    <Textarea
                      label="Instruction"
                      rows={4}
                      value={r.instruction}
                      isReadOnly={!editable}
                      onChange={(v) => update(r.key, { instruction: v })}
                      onBlur={() => touch(`${r.key}:instruction`)}
                      errorMessage={instructionError ? 'Instruction is required.' : undefined}
                      isInvalid={instructionError}
                    />
                    {incomplete && !invalid ? (
                      <Text variant="sm" tone="muted" as="p" data-testid="rule-save-hint">
                        Saves when it has a title and an instruction.
                      </Text>
                    ) : null}
                    {r.explanation ? (
                      <Text variant="sm" tone="muted" as="p">
                        {`Why this rule helps: ${r.explanation}`}
                      </Text>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          compact
          title={rules.length ? 'No rules match' : 'No rules yet'}
          body={
            rules.length
              ? 'Try a different search.'
              : editable
                ? 'Add a rule by hand, or generate rules from the sources below.'
                : 'This version has no rules.'
          }
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={deleting && deleting.length > 1 ? `Delete ${deleting.length} rules?` : 'Delete this rule?'}
        description="The rules are removed from this draft and the draft is saved."
        cancelLabel="Keep"
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          if (deleting) remove(deleting);
          setChecked(new Set());
          setDeleting(null);
        }}
      />
      {filtered.length > PAGE ? (
        <Pagination
          total={filtered.length}
          page={current}
          pageSize={PAGE}
          noun="rules"
          onPageChange={setPage}
        />
      ) : null}
    </div>
  );
}

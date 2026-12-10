import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Button as AriaButton,
  Dialog,
  DialogTrigger,
  Popover,
  type ButtonProps as AriaButtonProps,
  type Key,
} from 'react-aria-components';
import { Checkbox } from '../Checkbox';
import { Icon } from '../Icon';
import styles from './MultiSelect.module.css';

export interface MultiSelectItem {
  key: Key;
  label: string;
  count?: number;
  searchText?: string;
}

export interface MultiSelectProps<T extends MultiSelectItem> {
  label: string;
  items: T[];
  value: Set<Key>;
  onChange: (keys: Set<Key>) => void;
  searchable?: boolean;
  /** Per-option "Only" action (clears the others). */
  onlyAction?: boolean;
  selectAll?: boolean;
  renderItem?: (item: T) => ReactNode;
  emptyOption?: { key: Key; label: string };
  /** Trigger text when nothing is selected. */
  placeholder?: string;
  className?: string;
  isDisabled?: boolean;
  /**
   * Expand the list in place (a disclosure) instead of in a popover. For use inside another popover,
   * where a nested popover would be dismissed with its parent. Escape folds the list.
   */
  inline?: boolean;
  /** 'bar' = compact filter-bar trigger: the label, then `· value` once something is selected. */
  triggerVariant?: 'field' | 'bar';
  /** Selected bar trigger surface. Existing filters use the accent by default. */
  selectionStyle?: 'accent' | 'neutral';
  /** Text after the label on a 'bar' trigger (default: the single label, or the count). */
  summary?: (selected: Set<Key>) => string;
  /** `data-testid` of the popover panel (e2e hook). */
  panelTestId?: string;
  /**
   * Filter semantics: an empty `value` means "every value" and shows every box ticked; ticking them all again goes
   * back to the empty set, and unticking the last one (or None) gives `new Set([noneKey])`.
   */
  emptyMeansAll?: boolean;
  /** The "match nothing" key for `emptyMeansAll` (shown with no box ticked). */
  noneKey?: Key;
  /**
   * Appended to the visible trigger text in the accessible name ("Versions · 2 of support-tickets"): it names what
   * the list belongs to and keeps the visible text inside the name. Replaces the 'bar' trigger's "<label> filter" name.
   */
  nameSuffix?: string;
  /**
   * The value is the page's default (cv4 Y12), for a choice whose default is a selection (all metrics): the trigger
   * stays neutral, as an unfiltered Runs filter, and takes the accent only when the choice differs from it.
   */
  isDefault?: (selected: Set<Key>) => boolean;
}

/**
 * .qym-dropdown: trigger → search → Select all / None → 32px checkbox rows
 * with "Only". Arrow keys move through options; Escape returns to the trigger.
 */
export function MultiSelect<T extends MultiSelectItem>({
  label,
  items,
  value,
  onChange,
  searchable = true,
  onlyAction = true,
  selectAll = true,
  renderItem,
  emptyOption,
  placeholder = 'All',
  className,
  isDisabled,
  inline,
  triggerVariant = 'field',
  selectionStyle,
  summary: summaryOf,
  panelTestId,
  nameSuffix,
  emptyMeansAll = false,
  noneKey,
  isDefault,
}: MultiSelectProps<T>) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const all = useMemo(() => (emptyOption ? [emptyOption as T, ...items] : items), [items, emptyOption]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((i) => (i.searchText ?? i.label).toLowerCase().includes(q));
  }, [all, query]);
  const isNone = noneKey !== undefined && value.has(noneKey);
  const selectedCount = value.size;
  const accent = selectedCount > 0 && !isDefault?.(value);
  /** Ticked on screen: with `emptyMeansAll` the empty set ticks every box and the none key ticks none. */
  const isTicked = (key: Key) =>
    emptyMeansAll ? !isNone && (value.size === 0 || value.has(key)) : value.has(key);
  /** Back to the stored form: every value ticked is the empty set, nothing ticked is the none key. */
  function emit(ticked: Set<Key>) {
    if (!emptyMeansAll) return onChange(ticked);
    if (ticked.size === 0) return onChange(noneKey === undefined ? new Set() : new Set([noneKey]));
    if (all.every((i) => ticked.has(i.key))) return onChange(new Set());
    onChange(ticked);
  }
  const summary =
    selectedCount === 0
      ? placeholder
      : selectedCount === 1
        ? (all.find((i) => value.has(i.key))?.label ?? '1 selected')
        : `${selectedCount} selected`;

  function toggle(key: Key) {
    if (emptyMeansAll) {
      const ticked = new Set(all.filter((i) => isTicked(i.key)).map((i) => i.key));
      if (ticked.has(key)) ticked.delete(key);
      else ticked.add(key);
      return emit(ticked);
    }
    const next = new Set(value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onChange(next);
  }
  function moveFocus(delta: number) {
    const nodes = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-option]') ?? []);
    if (!nodes.length) return;
    const idx = nodes.findIndex((n) => n === document.activeElement || n.contains(document.activeElement));
    const nextIdx =
      idx === -1 ? (delta > 0 ? 0 : nodes.length - 1) : (idx + delta + nodes.length) % nodes.length;
    // The checkbox inside the row takes focus, so Space toggles it.
    const target = nodes[nextIdx];
    // no browser scroll on focus (Chrome centres the node): the row only comes into view at the nearest edge
    const node = target?.querySelector<HTMLElement>('input[type=checkbox]') ?? target;
    node?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  const renderPanel = (close: () => void) => (
    <div
      className={styles.panel}
      role="presentation"
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          moveFocus(1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          moveFocus(-1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          // Inline: fold the list only; the surrounding popover stays open for a second Escape.
          if (inline) e.stopPropagation();
          close();
          if (inline) triggerRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      {searchable ? (
        <div className={styles.searchWrap}>
          <Icon name="search" size={12} />
          <input
            className={styles.search}
            placeholder="Search"
            aria-label={`Search ${label}`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>
      ) : null}
      {selectAll ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.action}
            onClick={() =>
              emptyMeansAll
                ? emit(
                    new Set([
                      ...all.filter((i) => isTicked(i.key)).map((i) => i.key),
                      ...visible.map((i) => i.key),
                    ]),
                  )
                : onChange(new Set(visible.map((i) => i.key)))
            }
          >
            Select all
          </button>
          <button
            type="button"
            className={styles.action}
            onClick={() => (emptyMeansAll ? emit(new Set()) : onChange(new Set()))}
          >
            None
          </button>
        </div>
      ) : null}
      <div className={styles.list} ref={listRef}>
        {visible.length === 0 ? <div className={styles.empty}>No matches</div> : null}
        {visible.map((item) => (
          <div
            key={String(item.key)}
            className={styles.option}
            data-option=""
            tabIndex={-1}
            role="presentation"
          >
            <Checkbox
              isSelected={isTicked(item.key)}
              onChange={() => toggle(item.key)}
              className={styles.checkbox}
            >
              <span className={styles.optionLabel}>{renderItem ? renderItem(item) : item.label}</span>
              {typeof item.count === 'number' ? <span className={styles.count}>{item.count}</span> : null}
            </Checkbox>
            {onlyAction ? (
              <button
                type="button"
                className={styles.only}
                aria-label={`Only ${item.label}`}
                onClick={() => emit(new Set([item.key]))}
              >
                Only
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );

  if (inline) {
    return (
      <div className={styles.inline}>
        <button
          ref={triggerRef}
          type="button"
          className={[styles.trigger, styles.inlineTrigger, className].filter(Boolean).join(' ')}
          disabled={isDisabled}
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          data-active={accent ? '' : undefined}
          onClick={() => setOpen(!open)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && open) {
              e.preventDefault();
              moveFocus(1);
            }
          }}
        >
          <span className={styles.triggerLabel}>{label}</span>
          <span className={styles.triggerValue}>{summary}</span>
          <Icon name="chevron-down" size={12} />
        </button>
        {open ? (
          <div id={listId} className={styles.inlinePanel} role="group" aria-label={`${label} options`}>
            {renderPanel(() => setOpen(false))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <DialogTrigger isOpen={open} onOpenChange={setOpen}>
      {triggerVariant === 'bar' ? (
        <BarTrigger
          label={label}
          selectionStyle={selectionStyle}
          value={
            selectedCount
              ? summaryOf
                ? summaryOf(value)
                : selectedCount === 1
                  ? summary
                  : String(selectedCount)
              : undefined
          }
          active={accent}
          className={className}
          isDisabled={isDisabled}
          aria-haspopup="dialog"
          aria-controls={open ? listId : undefined}
          aria-label={
            nameSuffix
              ? `${label}${selectedCount ? ` · ${summaryOf ? summaryOf(value) : selectedCount}` : ''} ${nameSuffix}`
              : `${label} filter${selectedCount ? `, ${selectedCount} selected` : ''}`
          }
        />
      ) : (
        <AriaButton
          className={[styles.trigger, className].filter(Boolean).join(' ')}
          isDisabled={isDisabled}
          aria-haspopup="dialog"
          aria-controls={open ? listId : undefined}
          aria-label={nameSuffix ? `${label} ${nameSuffix}` : undefined}
          data-variant={triggerVariant}
          data-active={accent ? '' : undefined}
        >
          <span className={styles.triggerLabel}>{label}</span>
          <span className={styles.triggerValue}>{summary}</span>
          <Icon name="chevron-down" size={12} />
        </AriaButton>
      )}
      <Popover className={styles.popover} placement="bottom start" offset={4}>
        <Dialog
          className={styles.dialog}
          aria-label={`${label} options`}
          id={listId}
          data-testid={panelTestId}
        >
          {({ close }) => renderPanel(close)}
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}

export type BarTriggerProps = {
  label: string;
  /** The set value, shown after the label as `· value`. */
  value?: string;
  /** A set filter: accent tint. */
  active?: boolean;
  /** Neutral pressed styling when the selection is already expressed by the label/value. */
  selectionStyle?: 'accent' | 'neutral';
  className?: string;
} & Omit<AriaButtonProps, 'children' | 'className'> & { [key: `data-${string}`]: string | undefined };

/**
 * The 24px filter-bar trigger (D-16): the label inside the button, then `· value` when set, accent tint when active.
 * The trigger of a 'bar' MultiSelect or Select, or of a filter Popover with its own fields.
 */
export function BarTrigger({ label, value, active, selectionStyle, className, ...rest }: BarTriggerProps) {
  return (
    <AriaButton
      {...rest}
      className={[styles.trigger, className].filter(Boolean).join(' ')}
      data-variant="bar"
      data-active={active ? '' : undefined}
      data-selection={selectionStyle}
    >
      <span className={styles.triggerLabel}>{label}</span>
      {/* cv5 Y13: the dot is its own flex item, so the same gap sits on both sides of it */}
      {value ? <span className={styles.triggerSep}>·</span> : null}
      {value ? <span className={styles.triggerValue}>{value}</span> : null}
      <Icon name="chevron-down" size={12} />
    </AriaButton>
  );
}

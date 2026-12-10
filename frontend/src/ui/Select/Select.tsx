import { useMemo, useRef, useState, type ReactNode } from 'react';
import { keepInPlace } from '@/lib/keepInPlace';
import {
  Button as AriaButton,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  Select as AriaSelect,
  SelectValue,
  Text as AriaText,
  FieldError,
  Input,
  Autocomplete,
  SearchField as AriaSearchField,
  useFilter,
  type Key,
} from 'react-aria-components';
import { fieldStyles } from '../Field';
import { Icon } from '../Icon';
import { BarTrigger } from '../MultiSelect';
import styles from './Select.module.css';

export interface SelectItem {
  key: Key;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface SelectProps<T extends SelectItem> {
  label: string;
  hideLabel?: boolean;
  items: T[];
  value: Key | null;
  onChange: (key: Key | null) => void;
  /** 'auto' = searchable when more than 8 items. */
  searchable?: boolean | 'auto';
  placement?: 'bottom' | 'top';
  placeholder?: string;
  renderItem?: (item: T) => ReactNode;
  /** The closed control's text when it should differ from the option's (default: the option as rendered). */
  renderValue?: (item: T) => ReactNode;
  isDisabled?: boolean;
  isRequired?: boolean;
  help?: ReactNode;
  errorMessage?: string;
  className?: string;
  width?: string | number;
  name?: string;
  /** Allow entity names to wrap instead of truncating the selected value. */
  wrapValue?: boolean;
  /** Opens at mount (an inline edit that starts open, C186). */
  defaultOpen?: boolean;
  autoFocus?: boolean;
  /** Told when the popover opens or closes, e.g. to end an inline edit on Escape. */
  onOpenChange?: (open: boolean) => void;
  /** 'bar' = the filter-bar trigger (BarTrigger of ui/MultiSelect): the label inside the button, then ' · <value label>'
   * when the value is not the first (default) item; accent tint when set. */
  triggerVariant?: 'field' | 'bar';
  /**
   * Bar trigger only (cv4 Y6): 'always' shows ' · <value label>' for every value, for a choice that always has one
   * (a sort order, a view). 'set' (default) shows it only when the value is not the first item, for a filter whose
   * first item means "all". The accent tint is the same in both: only a value that is not the first item.
   */
  showValue?: 'set' | 'always';
  /** Marks the field invalid without an error message (a form that shows its errors elsewhere). */
  isInvalid?: boolean;
  'aria-describedby'?: string;
}

/** Single select on the 24px control, listbox popover, optional search. */
export function Select<T extends SelectItem>({
  label,
  hideLabel,
  items,
  value,
  onChange,
  searchable = 'auto',
  placement = 'bottom',
  placeholder = 'Select…',
  renderItem,
  renderValue,
  isDisabled,
  isRequired,
  help,
  errorMessage,
  className,
  width,
  name,
  wrapValue,
  defaultOpen = false,
  autoFocus,
  onOpenChange,
  triggerVariant = 'field',
  showValue = 'set',
  isInvalid,
  'aria-describedby': ariaDescribedBy,
}: SelectProps<T>) {
  const bar = triggerVariant === 'bar';
  const selected = items.find((i) => i.key === value);
  const isSet = selected !== undefined && selected.key !== items[0]?.key;
  const search = searchable === 'auto' ? items.length > 8 : Boolean(searchable);
  const { contains } = useFilter({ sensitivity: 'base' });
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpenState] = useState(defaultOpen);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const disabledKeys = useMemo(() => items.filter((i) => i.disabled).map((i) => i.key), [items]);
  const list = (
    <ListBox
      className={styles.list}
      items={items}
      renderEmptyState={() => <div className={styles.empty}>No matches</div>}
    >
      {(item) => (
        <ListBoxItem id={item.key} textValue={item.label} className={styles.option}>
          {({ isSelected }) => (
            <>
              <span className={styles.optionText}>
                {renderItem ? renderItem(item) : item.label}
                {item.description ? <span className={styles.optionDesc}>{item.description}</span> : null}
              </span>
              {isSelected ? <Icon name="check" size={12} /> : null}
            </>
          )}
        </ListBoxItem>
      )}
    </ListBox>
  );
  return (
    <AriaSelect
      ref={rootRef}
      className={[fieldStyles.field, className].filter(Boolean).join(' ')}
      selectedKey={value}
      disabledKeys={disabledKeys}
      // the field stays where it is while the content the choice filters changes around it
      onSelectionChange={(k) => keepInPlace(rootRef.current, () => onChange(k))}
      isDisabled={isDisabled}
      isRequired={isRequired}
      isInvalid={isInvalid ?? (errorMessage ? true : undefined)}
      aria-describedby={ariaDescribedBy}
      placeholder={placeholder}
      name={name}
      isOpen={open}
      onOpenChange={setOpen}
      autoFocus={autoFocus}
      style={bar ? undefined : { width, maxWidth: '100%' }}
    >
      <Label className={fieldStyles.label} data-hidden={hideLabel || bar ? '' : undefined}>
        {label}
      </Label>
      {bar ? (
        <BarTrigger
          label={label}
          value={isSet || (showValue === 'always' && selected) ? selected?.label : undefined}
          active={isSet}
          // cv5 Z2: a trigger that always shows its value ("Sort · Index", "Analyzer model · gpt-4o-mini") takes the
          // wider label-and-value cap, so the pair stays on one line without a cut
          data-show-value={showValue === 'always' ? '' : undefined}
        />
      ) : (
        <AriaButton className={styles.trigger} data-wrap={wrapValue ? '' : undefined}>
          {renderValue ? (
            <SelectValue<T> className={styles.value}>
              {({ selectedItem, isPlaceholder }) =>
                isPlaceholder || !selectedItem ? placeholder : renderValue(selectedItem)
              }
            </SelectValue>
          ) : (
            <SelectValue className={styles.value} />
          )}
          <Icon name="chevron-down" size={12} />
        </AriaButton>
      )}
      {help ? (
        <AriaText slot="description" className={fieldStyles.help}>
          {help}
        </AriaText>
      ) : null}
      <FieldError className={fieldStyles.error}>{errorMessage}</FieldError>
      <Popover className={styles.popover} placement={placement} offset={4}>
        {search ? (
          <Autocomplete filter={contains}>
            <AriaSearchField aria-label={`Search ${label}`} className={styles.searchWrap} autoFocus>
              <Icon name="search" size={12} />
              <Input className={styles.search} placeholder="Search" />
            </AriaSearchField>
            {list}
          </Autocomplete>
        ) : (
          list
        )}
      </Popover>
    </AriaSelect>
  );
}

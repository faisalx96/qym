/**
 * Dataset → Access tab (E4, QA5-17 to QA5-78): who can open and change this dataset. Two cards (Access mode, People with
 * access), a save footer in the card, read-only summary for everyone who cannot manage access.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Key } from 'react-aria-components';
import {
  useDatasetAccess,
  useSaveDatasetAccess,
  type AccessGrant,
  type AccessPerson,
  type Dataset,
  type DatasetAccess,
  type DatasetAccessMode,
  type GrantLevel,
} from '@/api/datasets';
import { ApiError } from '@/lib/http';
import {
  Bone,
  Button,
  Card,
  DataTable,
  ErrorState,
  IconButton,
  InlineNotice,
  RadioGroup,
  Select,
  SkeletonFrame,
  Tag,
  Text,
  UserName,
  useToast,
  type Column,
  Flag,
} from '@/ui';
import { Note } from '../components/Note';
import { UserPill } from '../components/UserPill';
import { SaveFooter } from '@/features/shell/settings/SettingsCard';
import { INERT } from '@/features/shell/skeletons/parts';
import { CardHead } from './SettingsTab';
import styles from './AccessTab.module.css';
import { formatDay, toDate } from '@/lib/dates';

interface Row {
  person: AccessPerson;
  level: GrantLevel;
  grantedBy: AccessPerson | null;
  /** ISO date the grant was created; null for a row added in this session and not saved yet */
  createdAt: string | null;
}

const LEVEL_OPTIONS = [
  { value: 'view' as const, label: 'View' },
  { value: 'modify' as const, label: 'Modify' },
];

function toRows(grants: AccessGrant[]): Row[] {
  return grants.map((g) => ({
    person: g.user,
    level: g.level,
    grantedBy: g.granted_by,
    createdAt: g.created_at,
  }));
}

function asUser(person: AccessPerson) {
  return { id: person.id, email: person.email, display_name: person.name };
}

/** `Oct 14, 2026`, in the reader's time zone but always English month names (QA5-41; lib/dates, C048). */
export function grantDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return toDate(iso) ? formatDay(iso) : String(iso);
}

/** The signature of mode and `{user_id: level}`; equal signatures mean no unsaved change (QA5-47). */
export function accessSignature(mode: DatasetAccessMode, rows: Pick<Row, 'person' | 'level'>[]): string {
  return `${mode}|${[...rows]
    .map((r) => `${r.person.id}:${r.level}`)
    .sort()
    .join(',')}`;
}

const SENTENCE_MANAGE = 'Choose who in this project can open and change this dataset.';

export function AccessTab({
  slug,
  dataset,
  archived,
  onDirtyChange,
}: {
  slug: string;
  dataset: Dataset;
  archived: boolean;
  /** the page keeps the unsaved flag to guard the tab strip (QA5-62) */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const access = useDatasetAccess(slug, dataset.slug);
  const idPrefix = 'ds-access';
  return (
    <div className={styles.accessTab} data-testid="access-tab">
      {access.isError ? (
        <Card
          as="section"
          aria-labelledby={`${idPrefix}-mode`}
          data-testid="access-mode-card"
          header={<CardHead id={`${idPrefix}-mode`} title="Access mode" description={SENTENCE_MANAGE} />}
        >
          <ErrorState
            compact
            error={access.error}
            title="Couldn’t load access"
            onRetry={() => void access.refetch()}
          />
        </Card>
      ) : !access.data ? (
        // While access loads, the body itself is drawn from what the dataset already says (skeleton polish): its mode,
        // the reader's rights and the number of grants, so the cards keep their loaded size.
        <AccessBody
          key="loading"
          slug={slug}
          dataset={dataset}
          data={{
            access_mode: dataset.access_mode ?? 'project',
            grants: [],
            // a dataset from an older cache entry can lack its permissions: draw the read-only frame then
            can_manage_access: dataset.permissions?.can_manage_access ?? false,
            candidates: [],
            your_level: dataset.permissions?.access_level === 'view' ? 'view' : 'modify',
          }}
          archived={archived}
          loadingGrants={dataset.grant_count ?? 0}
        />
      ) : (
        // A save (or a refetch with new data) remounts the body, so the draft starts from the server's state.
        <AccessBody
          key={accessSignature(access.data.access_mode, toRows(access.data.grants))}
          slug={slug}
          dataset={dataset}
          data={access.data}
          archived={archived}
          onDirtyChange={onDirtyChange}
        />
      )}
    </div>
  );
}

function AccessBody({
  slug,
  dataset,
  data,
  archived,
  onDirtyChange,
  loadingGrants,
}: {
  slug: string;
  dataset: Dataset;
  data: DatasetAccess;
  archived: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  /** Set while access loads: the body is an inert skeleton with this many grant rows. */
  loadingGrants?: number;
}) {
  const loading = loadingGrants !== undefined;
  const save = useSaveDatasetAccess(slug, dataset.slug);
  const toast = useToast();
  const editable = data.can_manage_access && !archived;
  const savedRows = useMemo(() => toRows(data.grants), [data.grants]);
  const [mode, setMode] = useState<DatasetAccessMode>(data.access_mode);
  const [rows, setRows] = useState<Row[]>(savedRows);
  const [who, setWho] = useState<Key | null>(null);
  const [newLevel, setNewLevel] = useState<GrantLevel>('view');
  const [editingLevel, setEditingLevel] = useState<string | null>(null);
  const addRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  const dirty = accessSignature(mode, rows) !== accessSignature(data.access_mode, savedRows);
  const restricted = mode === 'restricted';

  // The page guards the tab strip while there are unsaved edits (QA5-62).
  useEffect(() => {
    onDirtyChange?.(editable && dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, editable, onDirtyChange]);

  const pool = useMemo(() => {
    const byId = new Map<string, AccessPerson>();
    for (const p of data.candidates) byId.set(p.id, p);
    for (const g of data.grants) byId.set(g.user.id, g.user);
    const taken = new Set(rows.map((r) => r.person.id));
    return [...byId.values()].filter((p) => !taken.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [data.candidates, data.grants, rows]);

  async function onSave() {
    try {
      await save.mutateAsync({
        access_mode: mode,
        grants: rows.map((r) => ({ user_id: r.person.id, level: r.level })),
      });
      toast.show('Access saved', { tone: 'success' });
    } catch (e) {
      toast.show(e instanceof ApiError ? e.detail || e.message : 'Couldn’t save access', { tone: 'error' });
    }
  }

  function discard() {
    setMode(data.access_mode);
    setRows(savedRows);
    setWho(null);
  }

  function addPerson() {
    const person = pool.find((p) => p.id === who);
    if (!person) return;
    // a person removed in this session and added back is the same saved grant again
    const saved = savedRows.find((r) => r.person.id === person.id);
    setRows([
      ...rows,
      saved ? { ...saved, level: newLevel } : { person, level: newLevel, grantedBy: null, createdAt: null },
    ]);
    setWho(null);
  }

  // After a removal focus moves to the next row's Remove, or to the Add person select when none remains.
  const focusAfterRemove = useRef<number | null>(null);
  useEffect(() => {
    const index = focusAfterRemove.current;
    if (index === null) return;
    focusAfterRemove.current = null;
    const frame = requestAnimationFrame(() => {
      const buttons = tableRef.current?.querySelectorAll<HTMLElement>('button[aria-label^="Remove "]');
      const next = buttons?.[index];
      if (next) next.focus({ preventScroll: true });
      else addRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [rows]);

  function removeRow(index: number) {
    focusAfterRemove.current = index;
    setRows(rows.filter((_, i) => i !== index));
  }

  const sentence = archived
    ? 'This project is archived.'
    : editable
      ? SENTENCE_MANAGE
      : 'Only project managers and admins can change who has access.';

  const columns: Column<Row>[] = [
    {
      id: 'person',
      header: 'Person',
      flex: true,
      minWidth: 200,
      priority: 1,
      cardTitle: true,
      cell: (r) => <UserName id={r.person.id} name={r.person.name} email={r.person.email} showEmail />,
    },
    {
      id: 'level',
      header: 'Level',
      width: 160,
      priority: 1,
      cell: (r) =>
        editable && editingLevel === r.person.id ? (
          <Select
            label={`Level for ${r.person.name}`}
            hideLabel
            items={LEVEL_OPTIONS.map((o) => ({ key: o.value, label: o.label }))}
            value={r.level}
            defaultOpen
            autoFocus
            width={110}
            searchable={false}
            onOpenChange={(open) => {
              if (!open) setEditingLevel(null);
            }}
            onChange={(k) => {
              if (!k) return;
              setRows(rows.map((x) => (x.person.id === r.person.id ? { ...x, level: k as GrantLevel } : x)));
              setEditingLevel(null);
            }}
          />
        ) : (
          <Tag kind="role" tone={r.level === 'modify' ? 'accent' : undefined}>
            {r.level === 'modify' ? 'Modify' : 'View'}
          </Tag>
        ),
    },
    {
      id: 'by',
      header: 'Added by',
      width: 180,
      priority: 2,
      // a saved grant whose granter was deleted reads Unknown user; a row not saved yet was added by you (QA5-40)
      cell: (r) =>
        r.grantedBy ? (
          <UserPill user={asUser(r.grantedBy)} />
        ) : (
          <span className={styles.personEmail}>{r.createdAt ? 'Unknown user' : 'You'}</span>
        ),
    },
    {
      id: 'at',
      header: 'Added',
      width: 130,
      priority: 2,
      cell: (r) =>
        r.createdAt ? (
          <span className={styles.when} data-testid="grant-added-at">
            {grantDate(r.createdAt)}
          </span>
        ) : (
          <Tag tone="warning">Not saved</Tag>
        ),
    },
    ...(editable
      ? [
          {
            id: 'remove',
            header: 'Actions',
            hideLabel: true,
            width: 72,
            priority: 1,
            cell: (r: Row) => (
              <span className={styles.rowActions}>
                <IconButton
                  tile
                  icon="edit"
                  label={`Change the level of ${r.person.name}`}
                  onPress={() => setEditingLevel(r.person.id)}
                />
                <IconButton
                  tile
                  tone="danger"
                  icon="ban"
                  label={`Remove ${r.person.name}`}
                  onPress={() => removeRow(rows.findIndex((x) => x.person.id === r.person.id))}
                />
              </span>
            ),
          } satisfies Column<Row>,
        ]
      : []),
  ];

  const table = (
    <div ref={tableRef} data-testid="access-grants-table">
      <DataTable<Row>
        aria-label="People with access"
        variant="embedded"
        density="regular"
        densityLocked
        rows={rows}
        rowKey={(r) => r.person.id}
        columns={columns}
        loading={loading}
        skeletonRows={loadingGrants || undefined}
      />
    </div>
  );

  const savedCount = savedRows.length;
  const savedNote =
    mode === 'project' && savedCount
      ? savedCount === 1
        ? ' 1 saved grant is kept and applies again if you switch back.'
        : ` ${savedCount} saved grants are kept and apply again if you switch back.`
      : '';
  const peopleCount = rows.length === 1 ? '1 person' : `${rows.length} people`;
  const shownRestricted = editable ? restricted : data.access_mode === 'restricted';
  const saveFooter = editable ? (
    <SaveFooter
      dirty={dirty}
      saving={save.isPending}
      onSave={() => void onSave()}
      secondary={
        <Button
          variant="neutral"
          isDisabled={!dirty || save.isPending}
          disabledReason="No changes to discard"
          onPress={discard}
        >
          Discard
        </Button>
      }
    />
  ) : undefined;

  const body = (
    <>
      <Card
        as="section"
        aria-labelledby="ds-access-mode"
        data-testid="access-mode-card"
        header={
          <CardHead
            id="ds-access-mode"
            title="Access mode"
            description={sentence}
            aside={
              editable ? null : (
                <Flag icon={shownRestricted ? 'lock' : undefined}>
                  {shownRestricted ? 'Restricted' : 'Project-wide'}
                </Flag>
              )
            }
          />
        }
      >
        <div className={styles.modeBody}>
          {editable ? (
            <RadioGroup<DatasetAccessMode>
              label="Who can access this dataset"
              testId="access-mode"
              className={styles.modeGrid}
              value={mode}
              onChange={(next) => {
                setMode(next);
              }}
              options={[
                {
                  value: 'project',
                  title: 'Everyone in the project',
                  help: 'Every member can view and modify this dataset. This is the default.',
                  testId: 'access-mode-project',
                },
                {
                  value: 'restricted',
                  title: 'Only people listed below',
                  help: `Everyone else in the project cannot open this dataset. Its runs stay listed with item contents hidden.${savedNote}`,
                  testId: 'access-mode-restricted',
                },
              ]}
            />
          ) : (
            <dl className={styles.summary} data-testid={loading ? undefined : 'access-summary'}>
              <dt>Who has access</dt>
              <dd>{shownRestricted ? 'Only people listed below' : 'Everyone in the project'}</dd>
              <dt>Your access</dt>
              <dd>{data.your_level === 'view' ? 'View' : 'Modify'}</dd>
            </dl>
          )}
          <InlineNotice tone="neutral" icon="lock" data-testid="access-always">
            Project managers, admins and the creator always have full access.
          </InlineNotice>
          {/* cv4 Y5 (A4 rule): the save row ends the card body, with no divider above it */}
          {shownRestricted ? null : saveFooter}
        </div>
      </Card>

      {shownRestricted ? (
        <Card
          as="section"
          aria-labelledby="ds-access-people"
          data-testid="access-people"
          header={
            <CardHead
              id="ds-access-people"
              title="People with access"
              count={
                <Tag kind="count" data-testid="access-count">
                  {loading ? <Bone w="7ch" /> : peopleCount}
                </Tag>
              }
            />
          }
        >
          <div className={styles.peopleBody}>
            {editable ? (
              pool.length || loading ? (
                <div className={styles.addPerson} data-testid="access-add" ref={addRef}>
                  <div className={styles.addSelect}>
                    {/* cv4 E11: each member (and the chosen one) shows as the shared user view: avatar, name, email */}
                    <Select
                      label="Add person"
                      items={pool.map((p) => ({ key: p.id, label: p.name, email: p.email }))}
                      value={who}
                      onChange={setWho}
                      placeholder="Choose a project member"
                      width="100%"
                      renderItem={(p) => (
                        <UserName id={String(p.key)} name={p.label} email={p.email} showEmail />
                      )}
                      renderValue={(p) => <UserName id={String(p.key)} name={p.label} email={p.email} />}
                    />
                  </div>
                  <Select
                    label="Level"
                    items={LEVEL_OPTIONS.map((o) => ({ key: o.value, label: o.label }))}
                    value={newLevel}
                    onChange={(k) => {
                      if (k) setNewLevel(k as GrantLevel);
                    }}
                    searchable={false}
                    width={160}
                  />
                  <Button
                    variant="neutral"
                    isDisabled={who === null}
                    disabledReason="Pick a person first"
                    onPress={addPerson}
                  >
                    Add person
                  </Button>
                </div>
              ) : (
                <Text variant="sm" tone="muted" as="p" data-testid="access-add">
                  Everyone in the project already has access.
                </Text>
              )
            ) : null}
            {rows.length || loadingGrants ? (
              table
            ) : (
              <Note tone="warning" title="No one is listed." data-testid="access-empty-note">
                <span>Only project managers, admins and the creator can open this dataset.</span>
              </Note>
            )}
            {saveFooter}
          </div>
        </Card>
      ) : null}
    </>
  );
  return loading ? (
    <SkeletonFrame label="Loading access" className={styles.loading}>
      <div {...INERT} className={styles.loading}>
        {body}
      </div>
    </SkeletonFrame>
  ) : (
    body
  );
}

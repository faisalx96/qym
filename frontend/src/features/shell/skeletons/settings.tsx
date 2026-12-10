/**
 * Route skeletons for project settings tabs. Each one draws the tab's loaded frame: its real cards, titles, help text
 * and buttons (inert), its real table headers, and bones only where the value is data. Where a tab shows its own
 * loading state (a table with bone rows, the prompts frame), the skeleton draws that same state, so nothing moves when
 * the tab takes over. The copy comes from `settings/copy.ts`, which the tabs use too.
 *
 * This module is in the main chunk: it imports only '@/ui', CSS modules and the settings tabs' light pieces.
 */
import type { ReactNode } from 'react';
import {
  Bone,
  Button,
  Card,
  Checkbox,
  Icon,
  SearchField,
  Select,
  Stack,
  Text,
  TextField,
  TextLink,
} from '@/ui';
import type { Project } from '@/api/types';
import {
  API_KEYS_DESCRIPTION,
  API_KEYS_GUIDE,
  LLM_CONNECTIONS_DESCRIPTION,
  READ_TOKENS_DESCRIPTION,
  ROLE_HELP,
  ROLE_ITEMS,
  memberSkeletonRows,
  membersDescription,
} from '../settings/copy';
import { SettingsCard } from '../settings/SettingsCard';
import settingsStyles from '../settings/settings.module.css';
import { TableSkeleton, type SkeletonColumn } from './parts';

export { PromptsLoadingFrame as SettingsPromptsSkeleton } from '../settings/PromptsFrame';

/** What the tabs read from the project context. Before the project loads: the account's role, not archived. */
export interface SettingsSkeletonRoles {
  project?: Project;
  isAdmin: boolean;
  canManage: boolean;
  readOnly: boolean;
}

const noop = () => undefined;
const plusIcon = <Icon name="plus" size={12} />;

/** The General tab: the same SettingsCards, with the project's values as bones until the project is known. */
export function SettingsGeneralSkeleton({ project, isAdmin, canManage, readOnly }: SettingsSkeletonRoles) {
  const footer = { dirty: false, saving: false, onSave: noop };
  return (
    <Stack gap="lg">
      {isAdmin && !readOnly ? (
        <SettingsCard
          title="Name"
          description="Shown in the sidebar, breadcrumbs and run pages. The slug does not change."
          save={footer}
        >
          <div className={settingsStyles.addBar}>
            <TextField
              label="Project name"
              hideLabel
              value={project?.name ?? ''}
              onChange={noop}
              width={320}
            />
          </div>
        </SettingsCard>
      ) : null}
      <SettingsCard
        title="Correction review rules"
        description={`Who may approve corrections and whether the author can review their own.${
          canManage ? '' : ' Only project managers can change these rules.'
        }`}
        save={!readOnly && canManage ? footer : undefined}
      >
        <div className={settingsStyles.formRow}>
          <Select
            label="Approvers"
            items={[
              { key: 'members', label: 'Any member' },
              { key: 'managers', label: 'Managers only' },
            ]}
            value={project?.correction_approvers ?? null}
            onChange={noop}
            placeholder="Any member"
            isDisabled={readOnly || !canManage}
            width={320}
          />
        </div>
        <Checkbox
          isSelected={project?.correction_require_different_reviewer ?? false}
          isDisabled={readOnly || !canManage}
        >
          Require a different reviewer than the author
        </Checkbox>
      </SettingsCard>
      {isAdmin ? (
        <SettingsCard
          title="Danger zone"
          description="Archive or delete this project. Only admins see this section."
        >
          {[
            project?.is_active === false
              ? ['Unarchive this project', 'Members can change the project again and active API keys work.']
              : [
                  'Archive this project',
                  'Read-only for everyone; API keys stop working; running runs are stopped. Reversible by an admin.',
                ],
            [
              'Delete this project',
              'Permanent. Only possible once the project has no runs (deleted runs included).',
            ],
          ].map(([t, d]) => (
            <div key={t} className={settingsStyles.dangerRow}>
              <div>
                <Text variant="md">{t}</Text>
                <Text variant="sm">{d}</Text>
              </div>
              {/* Delete is locked or not by the project's runs: data */}
              <Bone control w="9ch" />
            </div>
          ))}
        </SettingsCard>
      ) : null}
    </Stack>
  );
}

/** The Members tab: the add bar and role help (managers), then the members table with one bone row per member. */
export function SettingsMembersSkeleton({ project, canManage, readOnly }: SettingsSkeletonRoles) {
  return (
    <SettingsCard title="Members" description={membersDescription(canManage)}>
      {canManage && !readOnly ? (
        <>
          <div className={settingsStyles.addBar}>
            <div className={settingsStyles.combo}>
              <SearchField label="Add member" hideLabel={false} placeholder="Search by name or email" />
            </div>
            <Select label="Role" items={ROLE_ITEMS} value="MEMBER" onChange={noop} width={130} />
            <Button variant="primary" icon={plusIcon} isDisabled disabledReason="Pick a user first">
              Add member
            </Button>
          </div>
          <p className={settingsStyles.roleHelp}>{ROLE_HELP}</p>
        </>
      ) : null}
      <TableSkeleton
        label="Members"
        columns={[
          { header: 'Member', flex: true, priority: 1 },
          { header: 'Status', type: 'status', width: 110, priority: 1 },
          { header: 'Email', type: 'id', width: 220, priority: 2 },
          { header: 'Added', type: 'date', width: 130, priority: 3 },
          { header: 'Role', width: 110, priority: 1 },
        ]}
        rows={memberSkeletonRows(project?.member_count)}
        density="regular"
      />
    </SettingsCard>
  );
}

const KEY_COLUMNS: SkeletonColumn[] = [
  { header: 'Name', flex: true, priority: 1 },
  { header: 'Status', type: 'status', width: 110, priority: 1 },
  { header: 'Prefix', type: 'id', width: 140, priority: 3 },
  { header: 'Created by', width: 180, priority: 2 },
  { header: 'Created', type: 'date', width: 130, priority: 2 },
];

/** One credentials card of the API keys tab: title, help, the create bar, the table with its two loading rows. */
function CredentialsCard({
  title,
  description,
  field,
  placeholder,
  create,
  readOnly,
}: {
  title: string;
  description: ReactNode;
  field: string;
  placeholder: string;
  create: string;
  readOnly: boolean;
}) {
  return (
    <Card
      as="section"
      header={
        <div className={settingsStyles.cardHeader}>
          <div>
            <Text variant="md">{title}</Text>
            <Text variant="sm">{description}</Text>
          </div>
        </div>
      }
    >
      <div className={settingsStyles.cardBody}>
        {!readOnly ? (
          <div className={settingsStyles.addBar}>
            <TextField label={field} placeholder={placeholder} value="" onChange={noop} width={260} />
            <Button variant="primary">{create}</Button>
          </div>
        ) : null}
        <TableSkeleton label={title} columns={KEY_COLUMNS} rows={2} density="regular" />
      </div>
    </Card>
  );
}

/** The API keys tab: the API keys card, and the dataset read tokens card for admins. */
export function SettingsApiKeysSkeleton({ isAdmin, readOnly }: SettingsSkeletonRoles) {
  return (
    <Stack gap="xl">
      <CredentialsCard
        title="API keys"
        description={
          <>
            {API_KEYS_DESCRIPTION} <TextLink to={API_KEYS_GUIDE}>Read the guide</TextLink>
          </>
        }
        field="Key name"
        placeholder="CI pipeline"
        create="Create key"
        readOnly={readOnly}
      />
      {isAdmin ? (
        <CredentialsCard
          title="Dataset read tokens"
          description={READ_TOKENS_DESCRIPTION}
          field="Token name"
          placeholder="Eval service"
          create="Create token"
          readOnly={readOnly}
        />
      ) : null}
    </Stack>
  );
}

/** The LLM connections tab: the card with Add connection (managers) and the table with its two loading rows. */
export function SettingsLlmSkeleton({ canManage, readOnly }: SettingsSkeletonRoles) {
  return (
    <Stack gap="lg">
      <SettingsCard
        title="LLM connections"
        description={LLM_CONNECTIONS_DESCRIPTION}
        action={
          canManage && !readOnly ? (
            <div>
              <Button variant="primary" icon={plusIcon}>
                Add connection
              </Button>
            </div>
          ) : undefined
        }
      >
        <TableSkeleton
          label="LLM connections"
          columns={[
            { header: 'Name', flex: true, priority: 1 },
            { header: 'Model', type: 'id', width: 160, priority: 1 },
            { header: 'Endpoint', type: 'id', width: 240, priority: 2 },
            { header: 'Key', type: 'id', width: 110, priority: 3 },
          ]}
          rows={2}
          density="regular"
        />
      </SettingsCard>
    </Stack>
  );
}

/** The Environments tab (features/environments/EnvironmentsPanel): the card around the environments table skeleton. */
export function SettingsEnvironmentsSkeleton({
  canManage,
  readOnly,
  table,
}: SettingsSkeletonRoles & { table: ReactNode }) {
  return (
    <SettingsCard
      title="Environments"
      description={
        canManage
          ? 'Evaluation Service deployments that experiments launch jobs on.'
          : 'Evaluation Service deployments that experiments launch jobs on. Only project managers and admins can add or change them.'
      }
      action={
        canManage && !readOnly ? (
          <Button variant="primary" icon={plusIcon}>
            Add environment
          </Button>
        ) : undefined
      }
    >
      {table}
    </SettingsCard>
  );
}

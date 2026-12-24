import { useState } from 'react';
import {
  performanceError,
  useSavePerformanceTarget,
  type PerformanceTarget,
  type SaveTargetError,
} from '@/api/performance';
import {
  checkTargetForm,
  DEFAULT_CHAT_PATH,
  DEFAULT_REFRESH_COOKIE_NAME,
  DEFAULT_TOKEN_PATH,
  type TargetForm,
} from '@/features/performance/components/new/TargetDialog';
import { saveTargetErrorWords } from '@/features/performance/components/new/errors';
import styles from '@/features/performance/components/new/newRun.module.css';
import { span } from '@/features/performance/lib/format';
import { Button, Dialog, Disclosure, InlineNotice, NumberField, Stack, Switch, TextField } from '@/ui';
import { environmentWords } from './words';

const fieldNames: Record<string, keyof TargetForm> = {
  name: 'name',
  base_url: 'address',
  chat_path: 'chatPath',
  token_refresh_path: 'tokenPath',
  'settings.auth_server': 'authServer',
  'settings.refresh_cookie_name': 'cookieName',
  max_users: 'maxUsers',
  max_duration_s: 'maxDurationMinutes',
};

// The Performance dialog fixes its terminology. Share its defaults, checks and write
// while keeping the environment editor's copy local to Viz.
export function EnvironmentDialog({
  slug,
  target,
  targets,
  maxUsersLimit,
  onClose,
  onSaved,
}: {
  slug: string;
  target: PerformanceTarget | null;
  targets: PerformanceTarget[];
  maxUsersLimit?: number;
  onClose: () => void;
  onSaved: (saved: PerformanceTarget) => void;
}) {
  const [form, setForm] = useState<TargetForm>(() => ({
    name: target?.name ?? '',
    address: target?.base_url ?? '',
    chatPath: target?.chat_path ?? DEFAULT_CHAT_PATH,
    tokenPath: target?.token_refresh_path ?? DEFAULT_TOKEN_PATH,
    production: target?.is_production ?? false,
    authServer: target?.settings.auth_server ?? '',
    cookieName: target?.settings.refresh_cookie_name ?? '',
    maxUsers: target?.max_users ?? Number.NaN,
    maxDurationMinutes: target?.max_duration_s == null ? Number.NaN : Math.ceil(target.max_duration_s / 60),
  }));
  const [durationEdited, setDurationEdited] = useState(false);
  const [advanced, setAdvanced] = useState(
    Boolean(form.authServer || form.cookieName || form.maxDurationMinutes),
  );
  const [errors, setErrors] = useState<Partial<Record<keyof TargetForm, string>>>({});
  const save = useSavePerformanceTarget(slug);
  const check = checkTargetForm(form, { target, targets, maxUsersLimit });
  const chat = form.chatPath.trim();
  const token = form.tokenPath.trim();
  const set = <K extends keyof TargetForm>(key: K, value: TargetForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    if (key === 'maxDurationMinutes') setDurationEdited(true);
    save.reset();
  };
  function submit() {
    if (!check.ok || !check.baseUrl || save.isPending) return;
    save.mutate(
      {
        id: target?.id,
        body: {
          name: form.name.trim(),
          is_production: form.production,
          base_url: check.baseUrl,
          chat_path: chat,
          token_refresh_path: token,
          max_users: Number.isNaN(form.maxUsers) ? null : form.maxUsers,
          max_duration_s:
            target && !durationEdited
              ? target.max_duration_s
              : Number.isNaN(form.maxDurationMinutes)
                ? null
                : form.maxDurationMinutes * 60,
          settings: {
            auth_server: form.authServer.trim() || null,
            refresh_cookie_name: form.cookieName.trim() || DEFAULT_REFRESH_COOKIE_NAME,
          },
        },
      },
      {
        onSuccess: onSaved,
        onError(error) {
          const failure = performanceError<SaveTargetError>(error);
          const fields: typeof errors = {};
          if (failure?.code === 'validation' && Array.isArray(failure.details)) {
            for (const detail of failure.details) {
              const field = fieldNames[detail.loc.filter((part) => part !== 'body').join('.')];
              if (field) fields[field] = environmentWords(detail.msg);
            }
          } else if (failure?.code === 'over_platform_limit') {
            fields[fieldNames[failure.details.field]!] = environmentWords(failure.message);
          } else if (failure?.code === 'target_address_taken') {
            fields.address = environmentWords(failure.message);
          }
          if (fields.authServer || fields.cookieName || fields.maxDurationMinutes) setAdvanced(true);
          setErrors(fields);
        },
      },
    );
  }

  const text = (
    key: 'name' | 'address' | 'chatPath' | 'tokenPath' | 'authServer' | 'cookieName',
    label: string,
    help?: string,
    placeholder?: string,
  ) => (
    <TextField
      label={label}
      autoFocus={key === 'name'}
      mono={key !== 'name'}
      isRequired={key === 'name' || key === 'address'}
      isDisabled={save.isPending}
      autoComplete="off"
      value={form[key]}
      onChange={(value) => set(key, value)}
      errorMessage={
        errors[key] ?? (key === 'name' && check.nameError ? environmentWords(check.nameError) : undefined)
      }
      help={help}
      placeholder={placeholder}
    />
  );
  return (
    <Dialog
      open
      title={target ? 'Edit environment' : 'Add environment'}
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
      footer={
        <>
          <Button size="md" isDisabled={save.isPending} onPress={onClose}>
            Cancel
          </Button>
          <Button
            size="md"
            variant="primary"
            onPress={submit}
            loading={save.isPending}
            isDisabled={!check.ok}
            disabledReason={
              !form.name.trim()
                ? 'Type a name first'
                : !form.address.trim()
                  ? 'Type the address first'
                  : 'Fix what is marked first'
            }
          >
            {target ? 'Save changes' : 'Save environment'}
          </Button>
        </>
      }
    >
      <Stack>
        {text('name', 'Name', 'What this environment is called in lists and reports.', 'Playground 31')}
        {text(
          'address',
          'Address',
          'The address Insightor opens in the browser on this environment.',
          'https://insightor.playground31.example.org',
        )}
        <div className={styles.formPair}>
          {text(
            'chatPath',
            'Chat path',
            'Use the path from the browser’s chat request without the request ID, for example /api/chat or /change/api/chat.',
          )}
          {text('tokenPath', 'Sign-in renewal path')}
        </div>
        {check.pathError && <InlineNotice tone="danger">{check.pathError}</InlineNotice>}
        <NumberField
          label="Highest number of users allowed"
          value={form.maxUsers}
          onChange={(value) => set('maxUsers', value)}
          minValue={1}
          maxValue={maxUsersLimit}
          isDisabled={save.isPending}
          help="Leave empty for no limit of its own. A plan that goes higher cannot start on this environment."
          isInvalid={Boolean(errors.maxUsers ?? check.limitError)}
          errorMessage={errors.maxUsers ?? check.limitError ?? undefined}
        />
        <Stack gap="xs">
          <Switch
            isSelected={form.production}
            isDisabled={save.isPending}
            onChange={(value) => set('production', value)}
          >
            This is production
          </Switch>
          <p className={styles.note}>A manager must type the environment name to confirm a production run.</p>
        </Stack>
        <Disclosure title="Advanced" open={advanced} onOpenChange={setAdvanced}>
          <Stack>
            {text(
              'authServer',
              'Sign-in server',
              'Only when sign-in is on another address than the chat. Leave empty to use the address above.',
            )}
            {text(
              'cookieName',
              'Sign-in cookie name',
              'The cookie that carries the refresh token. Leave empty for the default.',
              DEFAULT_REFRESH_COOKIE_NAME,
            )}
            <NumberField
              label="Longest run, minutes"
              value={form.maxDurationMinutes}
              onChange={(value) => set('maxDurationMinutes', value)}
              minValue={1}
              step={1}
              isDisabled={save.isPending}
              help={
                <>
                  Use whole minutes or leave empty for no duration limit on this environment.
                  {target?.max_duration_s && target.max_duration_s % 60 && !durationEdited
                    ? ` The saved limit of ${span(target.max_duration_s)} stays until you change this field.`
                    : null}
                </>
              }
              isInvalid={Boolean(errors.maxDurationMinutes ?? check.durationError)}
              errorMessage={errors.maxDurationMinutes ?? check.durationError ?? undefined}
            />
          </Stack>
        </Disclosure>
        {check.warnings.map((warning) => (
          <InlineNotice tone="warning" key={warning}>
            {environmentWords(warning)}
          </InlineNotice>
        ))}
        {check.baseUrl && !check.pathError ? (
          <dl className={`${styles.facts} ${styles.rule}`}>
            <dt>Questions go to</dt>
            <dd className={styles.host} dir="ltr">
              {check.baseUrl}
              {chat}
            </dd>
            <dt>Sign-in is renewed at</dt>
            <dd className={styles.host} dir="ltr">
              {form.authServer.trim() || check.baseUrl}
              {token}
            </dd>
          </dl>
        ) : (
          <p className={styles.note}>Type a name and the address to see where the questions will go.</p>
        )}
        <p className={styles.note}>
          {target
            ? 'Runs that already finished keep the address they ran against.'
            : 'After saving, paste the sign-in tokens for this environment to use it for runs.'}
        </p>
        {save.isError && !Object.values(errors).some(Boolean) && (
          <InlineNotice tone="danger" lead="Not saved.">
            {environmentWords(saveTargetErrorWords(save.error))}
          </InlineNotice>
        )}
      </Stack>
    </Dialog>
  );
}

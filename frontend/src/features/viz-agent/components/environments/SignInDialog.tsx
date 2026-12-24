import type { PerformanceTarget } from '@/api/performance';
import { Name } from '@/features/performance/components/shared/Name';
import styles from '@/features/performance/components/targets/targets.module.css';
import { Button, Dialog, InlineNotice, Stack, TextField } from '@/ui';
import { useSignIn } from './useSignIn';

export function SignInDialog({
  slug,
  target,
  onClose,
  onSaved,
}: {
  slug: string;
  target: PerformanceTarget;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { refresh, setRefresh, access, setAccess, busy, error, saved, disabled, save } = useSignIn(
    slug,
    target,
  );

  async function submit() {
    if (await save()) onSaved();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title="Sign in to the environment"
      footer={
        <>
          <Button size="md" onPress={onClose} isDisabled={busy}>
            Cancel
          </Button>
          <Button
            size="md"
            variant="primary"
            onPress={() => void submit()}
            loading={busy}
            isDisabled={disabled}
            disabledReason={
              saved === 'refresh_token' ? 'Paste the access token.' : 'Paste the refresh token.'
            }
          >
            Save sign-in
          </Button>
        </>
      }
    >
      <Stack>
        <strong>
          <Name text={target.name} />
        </strong>
        <span className={styles.host} dir="ltr">
          {target.base_url}
        </span>
        <TextField
          autoFocus
          label="Refresh token"
          isRequired
          type="password"
          autoComplete="off"
          isDisabled={busy || saved === 'refresh_token'}
          value={refresh}
          onChange={setRefresh}
          placeholder="Paste the refresh token"
          help={`Copy the ${target.settings.refresh_cookie_name} cookie. The saved value stays hidden.`}
        />
        <TextField
          label="Access token"
          type="password"
          autoComplete="off"
          isDisabled={busy || saved === 'access_token'}
          isRequired={saved === 'refresh_token'}
          value={access}
          onChange={setAccess}
          placeholder="Paste the access token"
          help="Leave out the word Bearer. The saved value stays hidden."
        />
        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      </Stack>
    </Dialog>
  );
}

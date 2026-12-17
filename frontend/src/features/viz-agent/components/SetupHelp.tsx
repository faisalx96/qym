import type { ReactNode } from 'react';
import styles from '@/features/performance/components/targets/targets.module.css';
import { Card, CardTitle, Stack } from '@/ui';
import local from './environments/environments.module.css';
import settings from './settings/settings.module.css';

export function TokenHelp({ cookieName }: { cookieName: ReactNode }) {
  return (
    <Card as="aside" header={<CardTitle title="How to get the tokens" />}>
      <Stack>
        <ol className={local.instructions}>
          <li>Open the environment in your browser and sign in.</li>
          <li>
            In developer tools, open Application, then Cookies. Copy the refresh cookie. Its usual name is{' '}
            <code>{cookieName}</code>.
          </li>
          <li>
            In Network, copy the access token from the Authorization header of a signed-in request. Leave out
            the word Bearer.
          </li>
          <li>Choose Sign in or Replace tokens, paste the tokens and select Save sign-in.</li>
        </ol>
        <span className={styles.muted}>
          Signing in again can end the previous sign-in. Paste the new tokens if that happens. A waiting run
          keeps its results.
        </span>
      </Stack>
    </Card>
  );
}

export function WorkerHelp() {
  return (
    <Card as="aside" header={<CardTitle title="What is not set here" />}>
      <Stack gap="sm">
        <span>These four values are set where the worker starts.</span>
        {[
          ['qym address', 'Where the worker finds the settings.'],
          ['Project ID', 'Which project to read.'],
          ['API key', 'How the worker signs in.'],
          ['Worker name', 'How the worker appears here.'],
        ].map(([title, help]) => (
          <Stack gap="xs" key={title}>
            <strong>{title}</strong>
            <span className={settings.help}>{help}</span>
          </Stack>
        ))}
        <span>A new chart drawing package needs a new worker image.</span>
      </Stack>
    </Card>
  );
}

/**
 * Route skeleton of /login (nav polish), in the main chunk: the page's own card and header, and the password form's
 * fields inert while the sign-in options or the page's chunk load. The page renders the same shell and, while the
 * options load, the same form frame, so nothing moves when the options arrive.
 */
import type { ReactNode } from 'react';
import { Button, Card, SkeletonFrame, Text, TextField } from '@/ui';
import { INERT } from '../skeletons/parts';
import brandIcon from '@/assets/brand/qym-icon.png';
import brandText from '@/assets/brand/qym-text.png';
import styles from './LoginPage.module.css';

/** The login page's ground, card and header; the body goes below the header. */
export function LoginShell({ children }: { children: ReactNode }) {
  return (
    <main className={styles.page} data-login-page>
      <div className={styles.backdrop} aria-hidden="true" />
      <Card as="section" className={styles.panel} aria-labelledby="login-title">
        <div className={styles.panelBody}>
          <header className={styles.header}>
            <img src={brandIcon} alt="" className={styles.logo} width={64} height={64} />
            <img src={brandText} alt="qym" className={styles.wordmark} width={57} height={36} />
            <Text variant="xl" as="h1" id="login-title">
              Sign in to qym
            </Text>
            <Text variant="sm">Runs, datasets and reviews for your projects.</Text>
          </header>
          {children}
        </div>
      </Card>
    </main>
  );
}

/** The password form at its loaded size, inert (most deployments sign in with a password). */
export function LoginFormSkeleton() {
  return (
    <SkeletonFrame label="Loading sign-in options">
      <div className={styles.form} {...INERT}>
        <TextField
          label="Email"
          type="email"
          size="auth"
          value=""
          placeholder="name@company.com"
          isDisabled
        />
        <TextField
          label="Password"
          type="password"
          size="auth"
          value=""
          placeholder="Enter your password"
          help="Forgot your password? Ask an admin to reset it."
          isDisabled
        />
        <p className={styles.status} aria-hidden="true" />
        <Button variant="primary" size="md" className={styles.submit} isDisabled>
          Sign in
        </Button>
      </div>
    </SkeletonFrame>
  );
}

export function LoginSkeleton() {
  return (
    <LoginShell>
      <LoginFormSkeleton />
    </LoginShell>
  );
}

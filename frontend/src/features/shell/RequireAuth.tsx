import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { useMe } from '@/api/me';
import { ApiError, redirectToLogin } from '@/lib/http';
import { bootstrap } from '@/lib/runtime';
import { KEYS, writeJson, writeLocal } from '@/lib/storage';
import { ErrorState, EmptyState, Button } from '@/ui';
import { ShellSkeleton } from './AppShell';
import { RouteSkeleton } from './skeletons/RouteSkeleton';
import { AuthContext } from './AuthContext';
import type { LastShape } from './skeletons/lastShape';
import styles from './RequireAuth.module.css';

/**
 * Gate: until ['me'] resolves it draws the app shell and the current page's skeleton (skeleton redesign), so a reload
 * shows the loaded layout from the first frame. 401 → full navigation to
 * /login?next=… when a login exists; otherwise (proxy_headers / none) a
 * static "identity missing" panel so the app never loops (brief 01 §8.4).
 */
export function RequireAuth() {
  const me = useMe();
  const unauthorized = me.error instanceof ApiError && me.error.status === 401;
  const { sessionAuth, authMode } = bootstrap();

  useEffect(() => {
    if (unauthorized && sessionAuth) redirectToLogin();
  }, [unauthorized, sessionAuth]);
  // The next reload's skeleton reads this user's saved table layouts before /me answers.
  const userId = me.data?.id;
  const projectCount = me.data?.projects.length;
  const admin = me.data ? me.data.role === 'ADMIN' : undefined;
  useEffect(() => {
    if (userId) writeLocal(KEYS.lastUserId, String(userId));
  }, [userId]);
  useEffect(() => {
    if (projectCount !== undefined)
      writeJson(KEYS.lastShape, { projects: projectCount, admin } satisfies LastShape);
  }, [projectCount, admin]);

  if (me.isPending) {
    return (
      <ShellSkeleton>
        <RouteSkeleton />
      </ShellSkeleton>
    );
  }
  if (unauthorized) {
    if (sessionAuth) return null; // redirecting
    return (
      <div className={styles.frame} data-auth-missing>
        <EmptyState
          title="No user identity"
          body={
            authMode === 'proxy_headers'
              ? 'The identity headers (X-User-Email) did not reach the platform, or came without the proxy secret (X-Qym-Proxy-Secret). Check the proxy in front of qym.'
              : 'The platform rejected this session and no sign-in method is configured.'
          }
          action={
            <Button variant="accent" onPress={() => me.refetch()}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }
  // A failed background refetch keeps the cached user: never tear the app down for it.
  if (!me.data) {
    return (
      <div className={styles.frame}>
        <ErrorState error={me.error} title="Couldn’t load your account" onRetry={() => me.refetch()} />
      </div>
    );
  }
  return (
    <AuthContext.Provider
      value={{ me: me.data, isAdmin: me.data.role === 'ADMIN', refetch: () => void me.refetch() }}
    >
      <Outlet />
    </AuthContext.Provider>
  );
}

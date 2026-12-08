import { useNavigate } from 'react-router-dom';
import { Button as AriaButton } from 'react-aria-components';
import { useLogout } from '@/api/me';
import { bootstrap } from '@/lib/runtime';
import { ActionTile, Bone, DropdownMenu, Tag, Text, userInitials, userSeries } from '@/ui';
import { useAuth } from '../AuthContext';
import { PLATFORM_NAV } from './nav';
import styles from './UserMenu.module.css';

export interface UserMenuProps {
  /** Avatar only (collapsed sidebar / compact topbar). */
  compact?: boolean;
  placement?: 'top start' | 'bottom end';
  className?: string;
}

/** Avatar + name; menu with role, Profile and Sign out. */
export function UserMenu({ compact, placement = 'bottom end', className }: UserMenuProps) {
  const { me, isAdmin } = useAuth();
  const navigate = useNavigate();
  const logout = useLogout();
  const { sessionAuth } = bootstrap();
  return (
    <DropdownMenu
      label="Account"
      placement={placement}
      header={
        <div className={styles.header}>
          <Text variant="sm" tone="primary" weight={600} as="div" truncate>
            {me.display_name || me.email}
          </Text>
          <Text variant="sm" as="div" mono truncate>
            {me.email}
          </Text>
          <Tag kind="role">{me.role}</Tag>
        </div>
      }
      items={[
        { id: 'profile', label: 'Profile', icon: <ActionTile icon="user" /> },
        // Admins: the Platform pages (Admin, Deleted runs) under a quiet "Platform" label; a menu section
        // draws its own line, so Sign out needs no separator after it.
        ...(isAdmin
          ? PLATFORM_NAV.map((item) => ({
              id: item.id,
              label: item.label,
              icon: <ActionTile icon={item.icon} />,
              group: 'Platform',
            }))
          : []),
        ...(sessionAuth
          ? [
              {
                id: 'logout',
                label: 'Sign out',
                icon: <ActionTile icon="logout" />,
                separatorBefore: !isAdmin,
              },
            ]
          : []),
      ]}
      onAction={(id) => {
        if (id === 'profile') navigate('/profile');
        const platform = PLATFORM_NAV.find((i) => i.id === id);
        if (platform) navigate(platform.to);
        if (id === 'logout') logout.mutate();
      }}
      trigger={
        <AriaButton
          className={[styles.trigger, className].filter(Boolean).join(' ')}
          data-user-menu
          data-compact={compact ? '' : undefined}
        >
          <span className={styles.avatar} data-series={userSeries(me.id)} aria-hidden="true">
            {userInitials(me.display_name || me.email)}
          </span>
          {!compact ? (
            <span className={styles.text}>
              <span className={styles.name}>{me.display_name || me.email}</span>
              <span className={styles.email}>{me.email}</span>
            </span>
          ) : (
            // Name from content (not aria-label): the visible initials must be part of the name (WCAG 2.5.3).
            <span className={styles.srOnly}>{`${me.display_name || me.email} — account menu`}</span>
          )}
        </AriaButton>
      }
    />
  );
}

/** The account button while the user loads: the same box (avatar, name, email lines), with bones for the text. */
export function UserMenuSkeleton({ compact }: { compact?: boolean }) {
  return (
    <div className={styles.trigger} data-compact={compact ? '' : undefined} aria-hidden="true">
      <Bone w={28} h={28} block round />
      {!compact ? (
        <span className={styles.text}>
          <span className={styles.name}>
            <Bone w="9ch" />
          </span>
          <span className={styles.email}>
            <Bone w="14ch" />
          </span>
        </span>
      ) : null}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button as AriaButton, Dialog, DialogTrigger, Popover } from 'react-aria-components';
import type { Project } from '@/api/types';
import { canCreateProject } from '@/api/me';
import { projectPath } from '@/app/routes';
import { KEYS, readLocal, writeLocal } from '@/lib/storage';
import { Bone, Flag, Icon, Identicon, SearchField, Text } from '@/ui';
import { useAuth } from '../AuthContext';
import { CreateProjectDialog } from '../dialogs';
import styles from './ProjectSwitcher.module.css';

/**
 * sidebar: the main switcher, a box at the top of the sidebar (identicon, name, chevron).
 * rail: the same, collapsed to the identicon.
 * crumb: the breadcrumb shortcut, quiet text and a chevron (no box, no identicon).
 */
export type ProjectSwitcherVariant = 'sidebar' | 'rail' | 'crumb';

export interface ProjectSwitcherProps {
  /** The project shown in the trigger (may be archived, hence not in me.projects). */
  current: Project | null;
  variant?: ProjectSwitcherVariant;
  className?: string;
}

/** Which data attribute marks each trigger: the breadcrumb keeps the old one, the sidebar ones are new. */
function markerProps(variant: ProjectSwitcherVariant) {
  return variant === 'crumb' ? { 'data-project-switcher': '' } : { 'data-sidebar-project-switcher': variant };
}

/**
 * Project switcher: popover with search (focused on open), identicons, archived tag,
 * check mark, "New project" footer. The sidebar and the breadcrumb open the same popover.
 * Selecting navigates in-app and remembers the slug.
 */
export function ProjectSwitcher({ current, variant = 'crumb', className }: ProjectSwitcherProps) {
  const { me } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const list = useMemo(() => {
    const all =
      current && !me.projects.some((p) => p.id === current.id) ? [current, ...me.projects] : me.projects;
    const q = query.trim().toLowerCase();
    return q ? all.filter((p) => p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q)) : all;
  }, [me.projects, current, query]);

  function choose(p: Project) {
    setOpen(false);
    setQuery('');
    if (p.is_active) writeLocal(KEYS.lastProjectSlug, p.slug);
    navigate(projectPath(p.slug));
  }

  return (
    <>
      <DialogTrigger
        isOpen={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setQuery('');
        }}
      >
        <AriaButton
          className={[styles.trigger, className].filter(Boolean).join(' ')}
          data-variant={variant}
          aria-label={variant === 'rail' ? `Switch project, current: ${current?.name ?? 'none'}` : undefined}
          data-tooltip={variant === 'rail' ? current?.name : undefined}
          {...markerProps(variant)}
        >
          {variant !== 'crumb' ? (
            current ? (
              <Identicon seed={current.slug} cell={variant === 'rail' ? 4 : 3} gap={1} chip />
            ) : (
              <Icon name="folder" size={14} />
            )
          ) : null}
          {variant !== 'rail' ? (
            <span className={styles.triggerName}>{current ? current.name : 'Projects'}</span>
          ) : null}
          {variant !== 'rail' && current && !current.is_active ? (
            <Flag icon="archive" data-status="archived">
              Archived
            </Flag>
          ) : null}
          {variant !== 'rail' ? <Icon name="chevron-down" size={12} className={styles.chevron} /> : null}
        </AriaButton>
        <Popover
          placement={variant === 'rail' ? 'end top' : 'bottom start'}
          offset={6}
          className={styles.popover}
        >
          <Dialog aria-label="Switch project" className={styles.dialog}>
            <div
              className={styles.search}
              onKeyDownCapture={(e) => {
                // One Escape closes the switcher; SearchField would otherwise clear the text first.
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setOpen(false);
                }
              }}
            >
              <SearchField
                label="Search projects"
                placeholder="Search projects"
                value={query}
                onChange={setQuery}
                autoFocus
              />
            </div>
            <ul className={styles.list} role="listbox" aria-label="Projects">
              {list.length === 0 ? <li className={styles.empty}>No matching projects</li> : null}
              {list.map((p) => (
                <li key={p.id} role="none">
                  <button
                    type="button"
                    role="option"
                    aria-selected={current?.id === p.id}
                    className={styles.option}
                    onClick={() => choose(p)}
                    data-switch-to={p.slug}
                  >
                    <Identicon seed={p.slug} cell={5} gap={2} chip />
                    <span className={styles.optionText}>
                      <Text variant="sm" as="span" tone="primary" weight={600} truncate>
                        {p.name}
                      </Text>
                      <Text variant="sm" as="span" mono truncate>
                        {p.slug}
                      </Text>
                    </span>
                    {!p.is_active ? (
                      <Flag icon="archive" data-status="archived">
                        Archived
                      </Flag>
                    ) : null}
                    {current?.id === p.id ? <Icon name="check" size={12} /> : null}
                  </button>
                </li>
              ))}
            </ul>
            {canCreateProject(me) ? (
              <div className={styles.footer}>
                <button
                  type="button"
                  className={styles.create}
                  onClick={() => {
                    setOpen(false);
                    setCreating(true);
                  }}
                  data-create-project
                >
                  <Icon name="plus" size={12} />
                  <span>New project</span>
                </button>
              </div>
            ) : null}
          </Dialog>
        </Popover>
      </DialogTrigger>
      <CreateProjectDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/**
 * The switcher while the URL's project loads (skeleton redesign): the same trigger box with the project's identicon (it
 * comes from the slug) and a bone for the name, so the sidebar and the breadcrumb do not move when the project arrives.
 */
export function ProjectSwitcherSkeleton({
  slug,
  variant = 'crumb',
}: {
  slug: string;
  variant?: ProjectSwitcherVariant;
}) {
  // A reload knows the name from the last visit, so the name does not blink in when the project arrives.
  const [name] = useState(() => readLocal(KEYS.projectName(slug)));
  return (
    <span
      className={styles.trigger}
      data-variant={variant}
      data-project-switcher-pending=""
      aria-hidden="true"
      style={{ cursor: 'default' }}
    >
      {variant !== 'crumb' ? <Identicon seed={slug} cell={variant === 'rail' ? 4 : 3} gap={1} chip /> : null}
      {variant !== 'rail' ? <span className={styles.triggerName}>{name ?? <Bone w="11ch" />}</span> : null}
      {variant !== 'rail' ? <Icon name="chevron-down" size={12} className={styles.chevron} /> : null}
    </span>
  );
}

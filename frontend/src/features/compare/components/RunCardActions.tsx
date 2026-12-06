/**
 * The review action of a compared run (K1, C034, owner note Nov 1): one menu whose items carry their action tile
 * (Submit, Resubmit, Approve, Reject, Unapprove, Unreject for the viewer's role). The baseline card has none (owner,
 * Nov 1). The dialogs are the runs list's own (RunDialogs).
 *
 * r23 NAV (owner: "the actions button should be removed or made more subtle"): the trigger is the platform's quiet
 * icon action (`IconButton`, the `more` glyph, 24px, no border or label at rest, the accent glyph on hover), named and
 * titled "Actions for <run>" with a tooltip, as the version menu of the analyzer rules. It sits beside the remove X,
 * which is the same 24px IconButton, so the two read as one pair.
 *
 * Round 25: the first entry is "Open run" (the run page), so the menu is there for every viewer, review rights or not.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { runPath } from '@/app/routes';
import { compareKeys } from '@/api/compare';
import type { RunRow } from '@/api/dashboardTypes';
import { useProject } from '@/api/projects';
import { useAuth } from '@/features/shell';
import { RunDialogs, type DialogState } from '@/features/runs-list/RunDialogs';
import { runActionItems, type RunActionId } from '@/features/run-detail/lib/runActions';
import type { Run } from '@/features/run-detail/types';
import { ActionTile, DropdownMenu, IconButton, Tooltip, type MenuItemSpec } from '@/ui';

const REVIEW: ReadonlySet<RunActionId> = new Set([
  'resubmit',
  'submit',
  'approve',
  'reject',
  'unapprove',
  'unreject',
]);

export function RunCardActions({ run, name }: { run: Run; name: string }) {
  const { me, isAdmin } = useAuth();
  const slug = run.project?.slug ?? undefined;
  const project = useProject(slug, me).data;
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<DialogState>(null);
  const navigate = useNavigate();
  if (!slug || !project) return null;
  const items = runActionItems(run.status, {
    isOwner: !!run.owner?.id && run.owner.id === me.id,
    canManage: isAdmin || project.role === 'MANAGER',
    isAdmin,
    readOnly: !project.is_active || !!run.project?.archived,
  }).filter((it) => REVIEW.has(it.id));
  const row = {
    run_id: run.run_id,
    run_name: run.run_name || run.run_id,
    external_run_id: run.external_run_id ?? null,
    owner: run.owner ?? null,
    status: run.status,
  } as unknown as RunRow;
  // round 25: "Open run" first (the experiment matrix's entry), then the review actions
  const menu: MenuItemSpec[] = [
    { id: 'open', label: 'Open run', icon: <ActionTile icon="file" /> },
    ...items.map((it, i) => ({
      id: it.id,
      label: it.label,
      tone: it.tone,
      icon: <ActionTile icon={it.icon} tone={it.tone === 'danger' ? 'danger' : 'default'} />,
      separatorBefore: i === 0,
    })),
  ];
  const onAction = (id: string) => {
    if (id === 'open') return navigate(runPath(slug, run.run_id));
    const action = id as RunActionId;
    if (action === 'submit' || action === 'resubmit') setDialog({ kind: 'submit', rows: [row] });
    else if (action === 'approve' || action === 'reject' || action === 'unapprove' || action === 'unreject')
      setDialog({ kind: 'workflow', action, row });
  };
  const refresh = () => void queryClient.invalidateQueries({ queryKey: compareKeys.all });
  return (
    <>
      <DropdownMenu
        label={`Actions for ${name}`}
        trigger={
          <Tooltip content={`Actions for ${name}`}>
            <IconButton
              label={`Actions for ${name}`}
              icon="more"
              data-testid="compare-run-actions"
              data-part="run-actions"
            />
          </Tooltip>
        }
        items={menu}
        onAction={onAction}
      />
      <RunDialogs
        slug={slug}
        projectId={project.id}
        state={dialog}
        onClose={() => {
          setDialog(null);
          refresh();
        }}
        onDeleted={refresh}
        onSubmitted={refresh}
      />
    </>
  );
}

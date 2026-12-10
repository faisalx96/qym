/**
 * /projects/:slug/experiments/new. Two views of one form (brief 06 + the redesign brief):
 * the home view (`LaunchHome`: environments, dataset, starting point, a name, "Launch as is" or
 * "Customize") and Customize (`LaunchWizard`, `?step=where|start|models|settings|evaluation|review`:
 * one step at a time over a progress rail, the live review beside it). The step is only a view of the
 * form: the provider is keyed on the form-defining params, never on `step`.
 *
 * URL (read once on mount): `?env=` (repeatable), `?clone=<xid>[&job=<jid>]`,
 * `?base=default|saved|best_run|scratch&preset=<id>`, and the view param `?step=`.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useBlocker, useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { useEvalEnvironments } from '@/api/evalCommon';
import { useDocumentTitle, useMediaQuery, useProjectContext } from '@/features/shell';
import { fullWidth } from '@/features/shell/layout';
import { Button, ConfirmDialog, ErrorState, Icon, LinkButton, PageHeader, Tag } from '@/ui';
import { LaunchCardsSkeleton } from '@/features/shell/skeletons/pages';
import { experimentPath, experimentsPath, launchPath } from '../paths';
import { ConnectFirst } from '../components/ConnectFirst';
import { LaunchHome } from './home/LaunchHome';
import { useLaunch } from './LaunchContext';
import { LaunchProvider } from './LaunchProvider';
import { driftLines } from './model';
import { entryKey, locationKey, useStep } from './state/useStep';
import { LaunchWizard } from './wizard/LaunchWizard';
import type { RevealStep } from './wizard/steps';
import styles from './LaunchPage.module.css';
import { scrollShellToTop } from '@/lib/keepInPlace';

function LaunchBody({
  projectName,
  slug,
  onCancel,
}: {
  projectName: string;
  slug: string;
  onCancel: () => void;
}) {
  const { flags, baseState, doc } = useLaunch();
  const { step, goToStep } = useStep();
  // Phones drop the header link (the breadcrumb has Experiments) so the title is not pushed down.
  const narrow = useMediaQuery('(max-width: 760px)');

  // The start view and the steps are two pages on one path: going from one to the other (Customize, Start, Back on
  // the first step) opens the other at its top. The shell keeps the scroll on a query-only navigation, which would
  // open it part-way down. A step change inside the wizard keeps the scroll (the wizard handles it), and browser
  // Back and Forward keep the offset the shell restores.
  const navigationType = useNavigationType();
  const lastStep = useRef(step);
  useLayoutEffect(() => {
    const was = lastStep.current;
    lastStep.current = step;
    if (Boolean(was) !== Boolean(step) && navigationType !== 'POP') {
      scrollShellToTop();
    }
  }, [step, navigationType]);

  // Unsaved-changes guard: closing the tab and leaving through the router. Moving between the home
  // view and the steps (`?step=`) is not leaving.
  useEffect(() => {
    if (!flags.hasChanges) return;
    const handler = (event: BeforeUnloadEvent) => {
      if (!flags.unsavedGuard()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [flags]);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      flags.unsavedGuard() && locationKey(currentLocation) !== locationKey(nextLocation),
  );

  const drifted = driftLines(doc.base.drift).length > 0;
  const header = step ? (
    <PageHeader
      title="Customize experiment"
      meta={[
        `${projectName} · Starting point: ${doc.environmentIds.length ? baseState.label : 'none yet'}`,
        ...(drifted
          ? [
              <Tag key="drift" tone="warning">
                Versions changed since this run
              </Tag>,
            ]
          : []),
      ]}
      actions={
        <>
          <Button
            variant="neutral"
            icon={<Icon name="chevron-left" size={12} />}
            onPress={() => goToStep(null)}
          >
            Start
          </Button>
          {narrow ? null : (
            <LinkButton to={experimentsPath(slug)} variant="neutral" icon={<Icon name="prev" size={12} />}>
              All experiments
            </LinkButton>
          )}
        </>
      }
    />
  ) : (
    <PageHeader
      title="New experiment"
      description="Pick where it runs and what to start from. You can change anything in Customize."
      actions={
        narrow ? undefined : (
          <LinkButton to={experimentsPath(slug)} variant="neutral" icon={<Icon name="prev" size={12} />}>
            All experiments
          </LinkButton>
        )
      }
    />
  );

  return (
    <>
      {header}
      {step ? (
        <LaunchWizard
          step={step}
          onGo={(target) => goToStep(target)}
          onBack={() => goToStep(null)}
          onCancel={onCancel}
        />
      ) : (
        <LaunchHome onCustomize={(target) => goToStep(target)} />
      )}
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset();
        }}
        title="Discard unsaved changes?"
        description="Your changes to this experiment will be lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          if (blocker.state === 'blocked') blocker.proceed();
        }}
        onCancel={() => {
          if (blocker.state === 'blocked') blocker.reset();
        }}
      />
    </>
  );
}

export function LaunchPage() {
  const { project, slug, readOnly, canManage } = useProjectContext();
  useDocumentTitle(`${project.name} · New experiment`);
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const envs = useEvalEnvironments(project.id, { active: true });
  const { step, goToStep } = useStep();
  // A problem clicked in the review (or an Edit link) brings its step on screen; on the home view only
  // the fields the home view holds stay there.
  const stepRef = useRef(step);
  const goRef = useRef(goToStep);
  useEffect(() => {
    stepRef.current = step;
    goRef.current = goToStep;
  });
  const revealStep = useCallback<RevealStep>((target, opts) => {
    if (opts?.home && stepRef.current === null) return;
    if (stepRef.current === target) return;
    goRef.current(target, { replace: stepRef.current !== null });
  }, []);
  const formKey = useMemo(() => entryKey(location.search), [location.search]);
  // A new form on the same path (its search string changed) is a new page: it opens at its top.
  const navigationType = useNavigationType();
  const lastFormKey = useRef(formKey);
  useLayoutEffect(() => {
    if (lastFormKey.current === formKey) return;
    lastFormKey.current = formKey;
    if (navigationType === 'POP') return;
    scrollShellToTop();
  }, [formKey, navigationType]);
  const header = (
    <PageHeader
      title="New experiment"
      description="Pick where it runs and what to start from. You can change anything in Customize."
      actions={
        <LinkButton to={experimentsPath(slug)} variant="neutral" icon={<Icon name="prev" size={12} />}>
          All experiments
        </LinkButton>
      }
    />
  );
  let body;
  if (envs.isPending) body = <LaunchCardsSkeleton />;
  else if (envs.isError)
    body = (
      <ErrorState
        error={envs.error}
        title="Couldn’t load the environments"
        onRetry={() => void envs.refetch()}
      />
    );
  else if (!envs.data.length)
    // C121: Add environment opens in place; once it exists, the form opens on it
    body = (
      <ConnectFirst onCreated={(env) => navigate(launchPath(slug, { env: env.id }), { replace: true })} />
    );
  else
    body = (
      // A new form-defining search string (e.g. "Run again") is a new form; `?step=` is not.
      <LaunchProvider
        key={formKey}
        slug={slug}
        projectId={project.id}
        canManage={canManage}
        readOnly={readOnly}
        initialParams={new URLSearchParams(params)}
        revealStep={revealStep}
        onLaunched={(id) => navigate(experimentPath(slug, id))}
      >
        <LaunchBody projectName={project.name} slug={slug} onCancel={() => navigate(experimentsPath(slug))} />
      </LaunchProvider>
    );
  const ready = !envs.isPending && !envs.isError && envs.data.length > 0;
  return (
    <div className={`${fullWidth} ${styles.page}`}>
      {ready ? null : header}
      {body}
    </div>
  );
}

/** /projects/:slug/environments/:envId (brief 06 §2.9): the environment as a page. */
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useDocumentTitle, useProjectContext } from '@/features/shell';
import { useCrumbLabel } from '@/lib/crumb-label';
import { fullWidth } from '@/features/shell/layout';
import { projectPath } from '@/app/routes';
import { Bone, Icon, LinkButton, PageHeader, Tag } from '@/ui';
import { ExperimentsTabs } from '@/features/experiments/ExperimentsTabs';
import { environmentsPath } from '@/features/experiments/paths';
import { EnvironmentPanelBody } from './EnvironmentPanelBody';
import styles from './EnvironmentPage.module.css';
import { useEnvironmentRecord } from './useEnvironmentRecord';

export function EnvironmentPage({ environmentId }: { environmentId: string }) {
  const { project, slug } = useProjectContext();
  const navigate = useNavigate();
  // Opened from Project settings -> Environments (`?from=settings`): the back link returns there.
  const fromSettings = useSearchParams()[0].get('from') === 'settings';
  const backTo = fromSettings ? `${projectPath(slug, 'settings')}?tab=environments` : environmentsPath(slug);
  const { query, env } = useEnvironmentRecord(project.id, environmentId);
  // While nothing is known the name and the URL are bones, so the header keeps its loaded height (no failure yet).
  const loading = !env && !query.isError;
  useDocumentTitle(`${project.name} · ${env?.name ?? 'Environment'}`);
  useCrumbLabel(env?.name);
  return (
    <div className={fullWidth} data-environment-page>
      <PageHeader
        title={env?.name ?? (loading ? <Bone w="18ch" /> : 'Environment')}
        description={env ? env.base_url : loading ? <Bone w="28ch" /> : undefined}
        meta={
          env && !env.is_active
            ? [
                <Tag key="off" tone="warning">
                  Disabled
                </Tag>,
              ]
            : undefined
        }
        actions={
          <LinkButton
            to={backTo}
            variant="neutral"
            icon={<Icon name="prev" size={12} />}
            className={styles.pageBack}
          >
            {fromSettings ? 'Project settings' : 'All environments'}
          </LinkButton>
        }
        tabs={<ExperimentsTabs current="environments" />}
      />
      <EnvironmentPanelBody environmentId={environmentId} onDeleted={() => navigate(backTo)} />
    </div>
  );
}

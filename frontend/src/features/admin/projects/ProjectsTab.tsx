import { useAllProjects } from '@/api/admin';
import { CreateProjectDialog } from '@/features/shell/dialogs';
import { AdminTableSkeleton } from '@/features/shell/skeletons/pages';
import { Button, ErrorState, Icon, Section } from '@/ui';
import { useState } from 'react';
import { ProjectsTable } from './ProjectsTable';

export function ProjectsTab() {
  const projects = useAllProjects();
  const [creating, setCreating] = useState(false);
  return (
    <Section
      title="Projects"
      description={projects.data ? `${projects.data.length} projects, including archived` : undefined}
      actions={
        <Button
          variant="primary"
          icon={<Icon name="plus" size={12} />}
          onPress={() => setCreating(true)}
          data-new-project
        >
          New project
        </Button>
      }
    >
      {projects.isError ? (
        <ErrorState error={projects.error} onRetry={() => projects.refetch()} compact />
      ) : projects.isPending ? (
        <AdminTableSkeleton.Projects />
      ) : (
        <>
          <ProjectsTable projects={projects.data} />
        </>
      )}
      <CreateProjectDialog open={creating} onOpenChange={setCreating} />
    </Section>
  );
}

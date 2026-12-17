import { useParams } from 'react-router-dom';
import { useVizQuestion } from '@/api/vizAgent';
import { useDocumentTitle, useProjectContext } from '@/features/shell';
import { LoadError } from './components/LoadError';
import { QuestionView } from './components/QuestionView';
import { useVizFilters } from './filters';
import { VizRouteSkeleton } from './VizSkeleton';

export function VizQuestionPage() {
  const { slug } = useProjectContext();
  const { runId = '', key = '' } = useParams();
  const { filters } = useVizFilters();
  const query = useVizQuestion(slug, runId, key, filters);
  useDocumentTitle(`Question ${key} · Viz agent`);
  if (query.isPending) return <VizRouteSkeleton />;
  return (
    <>
      <LoadError query={query} />
      {query.data && <QuestionView key={`${runId}:${key}`} detail={query.data} />}
    </>
  );
}

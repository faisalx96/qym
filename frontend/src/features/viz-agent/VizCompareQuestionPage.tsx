import { useParams } from 'react-router-dom';
import { useVizCompareQuestion } from '@/api/vizAgent';
import { useDocumentTitle, useProjectContext } from '@/features/shell';
import { LoadError } from './components/LoadError';
import { QuestionView } from './components/QuestionView';
import { useVizFilters } from './filters';
import { VizRouteSkeleton } from './VizSkeleton';

export function VizCompareQuestionPage() {
  const { slug } = useProjectContext();
  const { key = '' } = useParams();
  const { filters, params } = useVizFilters();
  const query = useVizCompareQuestion(slug, key, {
    ...filters,
    a: params.get('a') ?? '',
    b: params.get('b') ?? '',
  });
  useDocumentTitle(`Question ${key} · Compare runs`);
  if (query.isPending) return <VizRouteSkeleton />;
  return (
    <>
      <LoadError query={query} />
      {query.data && <QuestionView key={key} detail={query.data} />}
    </>
  );
}

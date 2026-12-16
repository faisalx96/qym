/** The routes of Run an evaluation: /projects/:slug/run-evaluation and its /manage page for project managers. */
import { ManageEvaluationsPage } from './ManageEvaluationsPage';
import { RunEvaluationPage } from './RunEvaluationPage';

export function RunEvaluationRoute() {
  return <RunEvaluationPage />;
}

export function ManageEvaluationsRoute() {
  return <ManageEvaluationsPage />;
}

/** The analyzer's `scope` URL value (a leaf module: the route skeleton parses it without the route hook). */
export type AnalyzerScope = 'run' | 'categories' | 'rules' | 'documents';
const SCOPES: AnalyzerScope[] = ['run', 'categories', 'rules', 'documents'];

/** `diagnosis` -> categories, `project` -> rules, `dashboard` (kill-switched) / unknown -> run. */
export function parseScope(raw: string | null | undefined): AnalyzerScope {
  const value = String(raw ?? '').toLowerCase();
  if (value === 'diagnosis') return 'categories';
  if (value === 'project') return 'rules';
  return (SCOPES as string[]).includes(value) ? (value as AnalyzerScope) : 'run';
}

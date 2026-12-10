import type { ReactNode } from 'react';
import { useAnalysisConfig, type AnalysisScope } from '@/api/analysis';
import { PageHeader, TabPanel, Tabs } from '@/ui';
import { constrained, fullWidth } from '@/features/shell/layout';
import type { AnalyzerScope } from './useAnalyzerRoute';
import s from './analyzer.module.css';

/**
 * Page chrome shared by the run workspace and the project landing: title, one-line description
 * and ONE tab row (Analyze run, Diagnosis categories, Rules, Documents). A live
 * analysis puts a dot on "Analyze run" so it stays visible from every tab.
 */
export function AnalyzerFrame({
  scope,
  tab,
  onTab,
  description,
  meta,
  live,
  wide,
  children,
}: {
  scope: AnalysisScope;
  tab: AnalyzerScope;
  onTab: (tab: AnalyzerScope) => void;
  description: string;
  meta?: ReactNode[];
  live?: boolean;
  /** cv5 K3: the run workspace with its prompt pane is a full-width workspace page, not a centred one. */
  wide?: boolean;
  children: ReactNode;
}) {
  const config = useAnalysisConfig(scope);
  const c = config.data;
  return (
    <div className={`${wide ? fullWidth : constrained} ${s.page}`} data-wide={wide ? '' : undefined}>
      <PageHeader
        title="Auto-analysis"
        description={description}
        // C212: the project is in the breadcrumb's switcher; the header does not repeat its slug
        meta={meta}
        tabs={
          <Tabs
            label="Auto-analysis views"
            selected={tab}
            onSelect={(id) => onTab(id as AnalyzerScope)}
            items={[
              {
                id: 'run',
                label: (
                  <>
                    Analyze run
                    {live ? <span role="img" aria-label="Analysis running" className={s.liveDot} /> : null}
                  </>
                ),
              },
              {
                id: 'categories',
                label: 'Diagnosis categories',
                count: c ? (c.category_catalog?.categories ?? c.default_categories).length : undefined,
              },
              { id: 'rules', label: 'Rules' },
              { id: 'documents', label: 'Documents', count: c?.enabled_document_count },
            ]}
          >
            {/* The view itself is the panel's content; an empty panel keeps aria-controls resolvable. */}
            {(['run', 'categories', 'rules', 'documents'] as const).map((id) => (
              <TabPanel key={id} id={id} className={s.tabPanel} forceMount>
                {null}
              </TabPanel>
            ))}
          </Tabs>
        }
      />
      {children}
    </div>
  );
}

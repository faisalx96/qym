import { Name } from '@/features/performance/components/shared/Name';
import { Tag } from '@/ui';
import type { ToolRef } from '../../types';
import s from './shared.module.css';

export function ToolTag({ tool, series }: { tool: ToolRef; series?: 1 | 2 }) {
  return (
    <Tag kind="model" className={s.tool} series={series ?? (tool.key === 'new' ? 2 : 1)}>
      <Name text={tool.label} />
    </Tag>
  );
}

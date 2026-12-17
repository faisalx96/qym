import { Tag } from '@/ui';
import type { ToolRef } from '../../types';

export function ToolTag({ tool, series }: { tool: ToolRef; series?: 1 | 2 }) {
  return (
    <Tag kind="model" series={series ?? (tool.key === 'new' ? 2 : 1)}>
      <bdi>{tool.label}</bdi>
    </Tag>
  );
}

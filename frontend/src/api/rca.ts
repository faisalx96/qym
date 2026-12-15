import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/http';

export type Agent = { connection: string; prompt: string; reasoning: string };
export type Connector = { url: string; enabled: boolean };
export type Server = Connector & { name: string; tools: string[]; audience: string };
export interface AgentConfig {
  investigator: Agent;
  reviewer: Agent;
  enabled: boolean;
  native: boolean;
  require_product: boolean;
  require_probe: boolean;
  legacy_binary: boolean;
  sql_method: boolean;
  code: boolean;
  parallel: number;
  review_group: number;
  max_items: number;
  context: number;
  output: number;
  timeout: number;
  retention: number;
  turns: number;
  retrieval_stage: string;
  generation_stage: string;
  rules_field: string;
  taxonomy: string;
  method: string;
  examples: string;
  langfuse: Connector & { link: string; field: string; project: string };
  datadog: Connector & { field: string; hours: number; service: string };
  dataiku: Connector & { database: string; views: string };
  mcp: Server[];
}
export type AgentSettings = {
  version: number;
  config: AgentConfig;
  stored: string[];
  encryption: boolean;
  legacy: boolean;
  check: {
    status?: string;
    started?: number;
    tools?: Record<string, string[]>;
    results?: { name: string; ok: boolean; detail: string }[];
  };
};
export const rcaKey = (id: string) => ['project', id, 'rca'] as const;
export const rcaPath = (id: string) => '/v1/projects/' + encodeURIComponent(id) + '/rca';
export const checking = (s: AgentSettings) =>
  ['Running', 'Queued'].includes(s.check.status ?? '') && Date.now() / 1000 - (s.check.started ?? 0) < 300;
export function useAgentSettings(id: string) {
  return useQuery({
    queryKey: rcaKey(id),
    queryFn: () => api.get<AgentSettings>(rcaPath(id)),
    refetchInterval: (q) => (q.state.data && checking(q.state.data) ? 2000 : false),
    refetchOnWindowFocus: false,
  });
}

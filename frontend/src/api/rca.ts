import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/http';

export type Agent = { connection: string; prompt: string; reasoning: string };
export type Connector = { url: string; enabled: boolean };
export type Server = Connector & { name: string; tools: string[]; audience: string };
export type QymTools = {
  run_details: { enabled: boolean; audience: string; scope: string; keys: string[] };
  commit_results: { enabled: boolean; max_records: number };
};
/** Settings saved before the built-in tools existed carry no `qym` key. */
export const qymTools = (c: AgentConfig): QymTools => ({
  run_details: { enabled: false, audience: 'both', scope: 'run', keys: [], ...c.qym?.run_details },
  commit_results: { enabled: false, max_records: 20, ...c.qym?.commit_results },
});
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
  /** Absent in settings saved with the default (1). */
  retries?: number;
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
  qym?: Partial<QymTools>;
}
export type AgentSettings = {
  version: number;
  config: AgentConfig;
  stored: string[];
  encryption: boolean;
  legacy: boolean;
  /** The built-in tools a platform admin lets projects enable. */
  allowed?: { run_details: boolean; commit_results: boolean };
  /** Investigations of this project that a save would cancel. */
  running?: number;
  check: {
    status?: string;
    started?: number;
    tools?: Record<string, string[]>;
    results?: { name: string; ok: boolean; detail: string }[];
  };
};
export type AllowedTools = { run_details: boolean; commit_results: boolean };
export const allowedToolsPath = '/v1/admin/rca-tools';
export const allowedToolsKey = ['admin', 'rca-tools'] as const;
export function useAllowedTools() {
  return useQuery({ queryKey: allowedToolsKey, queryFn: () => api.get<AllowedTools>(allowedToolsPath) });
}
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

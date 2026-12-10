import type { IconName } from '@/ui';
import { toneFill } from '@/lib/toneFill';
import type { SpanKind } from '../../lib/traceTree';

export const KIND_TONE: Record<SpanKind, string> = {
  LLM: 'var(--chart-4)',
  // Indigo, not amber: amber Tool sat too close to amber LLM and orange Evaluator (round 3 L2). One source for
  // the trace and the Latency tab.
  TOOL: 'var(--chart-5)',
  AGENT: 'var(--chart-1)',
  CHAIN: 'var(--info)',
  EVALUATOR: 'var(--chart-3)',
  RETRIEVER: 'var(--chart-2)',
  EMBED: 'var(--text-muted)',
  GUARDRAIL: 'var(--score-4)',
  DEFAULT: 'var(--text-muted)',
};

/** The same hues as marks (the waterfall bar): the vivid -fill of each, so a bar is not a text-dark slab in light. */
export const KIND_FILL = Object.fromEntries(
  Object.entries(KIND_TONE).map(([k, v]) => [k, toneFill(v)]),
) as Record<SpanKind, string>;

export const KIND_LABEL: Record<SpanKind, string> = {
  LLM: 'LLM call',
  TOOL: 'Tool',
  AGENT: 'Agent',
  CHAIN: 'Chain',
  EVALUATOR: 'Evaluator',
  RETRIEVER: 'Retriever',
  EMBED: 'Embedding',
  GUARDRAIL: 'Guardrail',
  DEFAULT: 'Span',
};

export const KIND_ICON: Record<SpanKind, IconName> = {
  LLM: 'llm',
  TOOL: 'tool',
  AGENT: 'agent',
  CHAIN: 'chain',
  EVALUATOR: 'check',
  RETRIEVER: 'retriever',
  EMBED: 'embedding',
  GUARDRAIL: 'guardrail',
  DEFAULT: 'list',
};

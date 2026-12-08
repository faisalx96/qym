import { describe, expect, it } from 'vitest';
import { readableIO, spanIO, spanKind, spanModel, spanTokens } from '../traceTree';
import type { Span } from '../../types';

const span = (attributes: Record<string, unknown>, name = 'step', kind?: string): Span =>
  ({ span_id: 's', trace_id: 't', name, kind, attributes }) as unknown as Span;

describe('spanKind', () => {
  it('keeps the OpenInference kind first', () => {
    expect(spanKind(span({ 'openinference.span.kind': 'RETRIEVER', 'langfuse.observation.type': 'tool' }))).toBe(
      'RETRIEVER',
    );
  });

  it.each([
    ['generation', 'LLM'],
    ['embedding', 'EMBED'],
    ['agent', 'AGENT'],
    ['tool', 'TOOL'],
    ['chain', 'CHAIN'],
    ['retriever', 'RETRIEVER'],
    ['evaluator', 'EVALUATOR'],
    ['guardrail', 'GUARDRAIL'],
  ])('reads Langfuse observation type %s as %s', (type, kind) => {
    expect(spanKind(span({ 'langfuse.observation.type': type }))).toBe(kind);
  });

  it('reads OpenLLMetry and OTel GenAI conventions', () => {
    expect(spanKind(span({ 'traceloop.span.kind': 'tool' }))).toBe('TOOL');
    expect(spanKind(span({ 'traceloop.span.kind': 'workflow' }))).toBe('CHAIN');
    expect(spanKind(span({ 'gen_ai.operation.name': 'chat' }))).toBe('LLM');
    expect(spanKind(span({ 'gen_ai.operation.name': 'execute_tool' }))).toBe('TOOL');
  });

  it('calls a plain span that names a model an LLM call', () => {
    expect(spanKind(span({ 'langfuse.observation.type': 'span', 'gen_ai.request.model': 'agentic-model-v2' }))).toBe(
      'LLM',
    );
    expect(spanKind(span({ 'langfuse.observation.model.name': 'qwen3-8-27b' }))).toBe('LLM');
  });

  it('calls a span named "Tool: x" a tool', () => {
    expect(spanKind(span({}, 'Tool: execute_sql_query · step 1'))).toBe('TOOL');
    expect(spanKind(span({}, 'tool.search'))).toBe('TOOL');
    expect(spanKind(span({}, 'toolbox.setup'))).toBe('DEFAULT');
  });

  it('never decides from the OTel transport kind', () => {
    expect(spanKind(span({}, 'agent.request', 'INTERNAL'))).toBe('DEFAULT');
    expect(spanKind(span({ 'langfuse.observation.type': 'span' }, 'rag.merge', 'CLIENT'))).toBe('CHAIN');
    // the name rule wins over the generic-span default
    expect(spanKind(span({ 'langfuse.observation.type': 'span' }, 'Tool: execute_sql_query · step 1'))).toBe('TOOL');
  });
});

describe('Langfuse fallbacks', () => {
  it('reads model, tokens and I/O from Langfuse attributes', () => {
    const s = span({
      'langfuse.observation.model.name': 'org/qwen3-8-27b',
      'langfuse.observation.usage_details': '{"input": 120, "output": 30}',
      'langfuse.observation.input': '{"q": 1}',
      'langfuse.observation.output': 'done',
    });
    expect(spanModel(s)).toBe('qwen3-8-27b');
    expect(spanTokens(s)).toBe(150);
    expect(spanIO(s, 'input')).toBe('{"q": 1}');
    expect(spanIO(s, 'output')).toBe('done');
  });

  it('prefers OpenInference I/O', () => {
    expect(spanIO(span({ 'input.value': 'a', 'langfuse.observation.input': 'b' }), 'input')).toBe('a');
  });
});

describe('readableIO', () => {
  it('leaves whole JSON and plain text alone', () => {
    expect(readableIO('{"a": "\\u0645"}')).toEqual({ value: '{"a": "\\u0645"}', cut: false });
    expect(readableIO('hello \\u0645')).toEqual({ value: 'hello \\u0645', cut: false });
    expect(readableIO({ a: 1 })).toEqual({ value: { a: 1 }, cut: false });
  });

  it('reads a JSON string literal as the string itself', () => {
    expect(readableIO('"\\u0645\\u0627 5"')).toEqual({ value: 'ما 5', cut: false });
  });

  it('decodes escapes in JSON that was cut, and flags the SDK cut length', () => {
    const head = '{"sql": "SELECT\\n  x", "agent_response": "\\u0633\\u0624\\u0627\\u0644 \\\\u0000';
    const cut = head + ' '.repeat(16000 - head.length);
    const out = readableIO(cut);
    expect(out.cut).toBe(true);
    expect(String(out.value)).toContain('SELECT\n  x');
    expect(String(out.value)).toContain('سؤال');
    expect(String(out.value)).toContain('\\\\u0000');
  });

  it('decodes a cut value of another length without the cut flag', () => {
    expect(readableIO('{"a": "\\u0645\\u0631')).toEqual({ value: '{"a": "مر', cut: false });
  });
});

/**
 * A span input or output stored as a JSON string literal (older SDKs: `json.dumps(text)` with ASCII escapes) reads
 * as its text in the Input / Output tab, right to left when it is Arabic; the Raw tab keeps the stored value.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SpanDetail } from './SpanDetail';
import { decodeJsonString } from '../../lib/spanMessages';
import type { SpanNode } from '../../lib/traceTree';

const QUESTION = 'ما هو عدد الطلاب في الصف؟';

/** What Python's `json.dumps(text)` writes: the text in quotes, every non-ASCII character as `\uXXXX`. */
const asciiJson = (text: string) =>
  `"${[...text]
    .map((c) => (c.charCodeAt(0) > 127 ? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}` : c))
    .join('')}"`;

const span = (attributes: Record<string, unknown>): SpanNode =>
  ({
    span_id: 's1',
    name: 'eval-run-item-42-attempt-1',
    status: 'OK',
    duration_ms: 10,
    attributes: { 'openinference.span.kind': 'CHAIN', ...attributes },
    events: [],
    children: [],
  }) as unknown as SpanNode;

const input = () => screen.getByRole('region', { name: 'Input' });

describe('decodeJsonString', () => {
  it('decodes a whole JSON string literal once', () => {
    expect(decodeJsonString(asciiJson(QUESTION))).toBe(QUESTION);
    expect(decodeJsonString(`  ${asciiJson(QUESTION)}\n`)).toBe(QUESTION);
    expect(decodeJsonString('"\\"quoted\\""')).toBe('"quoted"');
  });

  it('keeps any other value as it is', () => {
    for (const v of [
      QUESTION,
      'He said "yes" and left',
      'C:\\path\\to\\file',
      '"a" and "b"',
      '"unterminated \\"',
      '"',
      '""x',
      '{"question":"\\u0645"}',
      '[1, 2]',
      '42',
      '',
    ]) {
      expect(decodeJsonString(v)).toBe(v);
    }
    const obj = { a: 1 };
    expect(decodeJsonString(obj)).toBe(obj);
    expect(decodeJsonString(null)).toBeNull();
    expect(decodeJsonString(7)).toBe(7);
  });
});

describe('SpanDetail shows a JSON string literal as its text', () => {
  it('shows an ASCII-escaped Arabic input as Arabic, right to left, with no quotes', () => {
    render(
      <SpanDetail node={span({ 'input.value': asciiJson(QUESTION), 'output.value': asciiJson('نعم') })} />,
    );
    const block = input();
    expect(block).not.toHaveTextContent('\\u');
    expect(block).not.toHaveTextContent('"');
    const text = within(block).getByText(QUESTION);
    expect(text.closest('[dir]')).toHaveAttribute('dir', 'rtl');
    expect(within(screen.getByRole('region', { name: 'Output' })).getByText('نعم')).toBeInTheDocument();
  });

  it('keeps the stored value in the Raw tab', async () => {
    const user = userEvent.setup();
    render(<SpanDetail node={span({ 'input.value': asciiJson(QUESTION) })} />);
    await user.click(screen.getByRole('tab', { name: /^Raw/ }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('\\u0645');
  });

  it('shows a plain string and a string with quotes as written', () => {
    const { unmount } = render(<SpanDetail node={span({ 'input.value': 'Where is my order?' })} />);
    expect(within(input()).getByText('Where is my order?')).toBeInTheDocument();
    unmount();
    render(<SpanDetail node={span({ 'input.value': 'He said "yes" and left' })} />);
    expect(within(input()).getByText('He said "yes" and left')).toBeInTheDocument();
  });

  it('shows a text that is not valid JSON as written, and does not throw', () => {
    render(<SpanDetail node={span({ 'input.value': '"a" and "b"' })} />);
    expect(within(input()).getByText('"a" and "b"')).toBeInTheDocument();
  });

  it('shows the escaped Arabic of a JSON object text decoded in its fields', () => {
    const stored = `{"question": ${asciiJson(QUESTION)}, "n": 1}`;
    render(<SpanDetail node={span({ 'input.value': stored })} />);
    const block = input();
    expect(block).not.toHaveTextContent('\\u');
    expect(within(block).getByText(QUESTION)).toBeInTheDocument();
  });
});

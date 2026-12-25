import { Icon } from '@/ui';
import { chartHref } from '../results';
import type { AnswerLinks as Links, CompareQuestion, QuestionDetail } from '../types';
import s from '../viz.module.css';

export function AnswerLinks({ links, compact = false }: { links: Links; compact?: boolean }) {
  const chat = chartHref(links.chat_url);
  const trace = chartHref(links.trace_url);
  if (!chat && !trace) return null;
  return (
    <span className={compact ? s.linkCell : s.row}>
      {chat && (
        <a href={chat} target="_blank" rel="noopener noreferrer" className={s.traceLink}>
          {compact ? 'Insightor' : 'Open in Insightor'} <Icon name="external" size={12} />
        </a>
      )}
      {trace && (
        <a href={trace} target="_blank" rel="noopener noreferrer" className={s.traceLink}>
          {compact ? 'Langfuse' : 'Open in Langfuse'} <Icon name="external" size={12} />
        </a>
      )}
    </span>
  );
}

export function QuestionLinks({ detail }: { detail: QuestionDetail | CompareQuestion }) {
  // Both tools normally describe the same answer. Across runs each side has its own asks.
  const separate = 'a' in detail && detail.a.run.id !== detail.b.run.id;
  const groups = separate ? detail.sides.map((side) => [side]) : [detail.sides];
  return groups.map((sides, index) => {
    const asks = new Map<number, Links>();
    for (const { charts } of sides) {
      for (const chart of charts) {
        const current = asks.get(chart.ask);
        asks.set(chart.ask, {
          chat_url: current?.chat_url ?? chartHref(chart.chat_url),
          trace_url: current?.trace_url ?? chartHref(chart.trace_url),
        });
      }
    }
    const entries = [...asks].sort(([a], [b]) => a - b);
    const first = entries[0]?.[1];
    const differ = entries.some(
      ([, links]) => links.chat_url !== first?.chat_url || links.trace_url !== first?.trace_url,
    );
    return (differ ? entries : entries.slice(0, 1)).map(([ask, links]) =>
      links.chat_url || links.trace_url ? (
        <span className={s.row} key={ask}>
          {separate && <strong>{index ? 'After' : 'Before'}</strong>}
          {differ && <span>Ask {ask}</span>}
          <AnswerLinks links={links} />
        </span>
      ) : null,
    );
  });
}

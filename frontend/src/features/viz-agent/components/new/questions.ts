import { guessFields, type UploadData, type UploadRow } from '@/features/performance/lib/upload';

export const LIMIT = 2000;
export const columns = {
  question: 'Question',
  chart_asked: 'Chart asked',
  group: 'Group',
  must_show: 'Must show',
  note: 'Note',
};
export type Mapping = Record<keyof typeof columns, string>;
export type Written = Pick<Mapping, 'question' | 'chart_asked'>;
export type QuestionItem = {
  item_id: string;
  input: string;
  expected_output: null;
  metadata: { chart_asked?: string; group?: string; must_show?: string[]; note?: string };
  labels: string[];
};

export function matchColumns(data: UploadData): Mapping {
  const find = (name: string) =>
    data.fields.find((field) => field.split('.').at(-1)?.toLowerCase().replace(/[ _-]/g, '') === name) ?? '';
  return {
    question: guessFields(data).question,
    chart_asked: find('chartasked'),
    group: find('group'),
    must_show: find('mustshow'),
    note: find('note'),
  };
}

const text = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

function mustShow(value: unknown) {
  const parts = Array.isArray(value) ? value : text(value).split(/[,;|\n؛،]/);
  return parts.map(text).filter(Boolean);
}

export function questionItems(rows: UploadRow[], map: Partial<Mapping>): QuestionItem[] {
  const items: QuestionItem[] = [];
  for (const row of rows) {
    const value = (key: keyof Mapping) => (map[key] ? row[map[key]] : undefined);
    const input = text(value('question'));
    if (!input) continue;
    const metadata: QuestionItem['metadata'] = {};
    for (const key of ['chart_asked', 'group', 'note'] as const) {
      const field = text(value(key));
      if (field) metadata[key] = field;
    }
    const list = mustShow(value('must_show'));
    if (list.length) metadata.must_show = list;
    items.push({ item_id: `q-${items.length + 1}`, input, expected_output: null, metadata, labels: [] });
  }
  return items;
}

/** A spreadsheet selection may include a second column and a final line break. */
export function pastedQuestions(value: string): Written[] {
  return value
    .split(/\r\n?|\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const [question, chart = ''] = line.split('\t');
      return { question: question!.trim(), chart_asked: chart.trim() };
    });
}

import { useTableSize } from '@/features/performance/components/shared/columns';

// DataTable uses priority for phone cards. Keep all fields there and consolidate the
// secondary columns only in table mode, allowing for the expanded sidebar at 1024.
export function useRunColumns() {
  const size = useTableSize();
  const small = size === 'small';
  const narrow = small || size === 'medium';
  return {
    select: { header: 'Compare', priority: 1 as const, width: 44, flex: false },
    run: { header: 'Run', priority: 1 as const, cardTitle: true, width: small ? 132 : 116, flex: false },
    started: narrow ? null : { header: 'Started', priority: 2 as const, width: 100 },
    environment: small ? null : { header: 'Environment', priority: 2 as const, width: 116 },
    questions: { header: 'Questions', priority: 2 as const, width: narrow ? 162 : 184 },
    charts: small ? null : { header: 'Charts', priority: 2 as const, width: narrow ? 130 : 140 },
    result: { header: 'Result', priority: 2 as const, width: narrow ? 198 : 210 },
    judge: size === 'full' ? { header: 'Judge', priority: 2 as const, width: 136 } : null,
    people: narrow ? null : { header: 'People', priority: 2 as const, width: 94 },
  };
}

export function useQuestionColumns(compare: boolean, single = false) {
  const size = useTableSize();
  const small = size === 'small';
  const narrow = small || size === 'medium';
  return {
    question: {
      header: 'Question',
      priority: 1 as const,
      cardTitle: true,
      width: small ? 156 : narrow ? 184 : 260,
      flex: false,
    },
    side: { priority: 2 as const, width: small ? 92 : 114 },
    change: compare ? { header: 'Change', priority: 2 as const, width: 88 } : null,
    result: { header: 'Result', priority: 2 as const, width: 104 },
    reason: small && !single ? null : { priority: 2 as const, width: narrow ? 148 : 236 },
    links: compare ? null : { header: 'Links', priority: 2 as const, width: 104, flex: false },
    people: compare || narrow ? null : { header: 'People', priority: 2 as const, width: 104 },
  };
}

export function useEnvironmentColumns() {
  const small = useTableSize() === 'small';
  return {
    name: { header: 'Environment', priority: 1 as const, cardTitle: true, flex: true, minWidth: 136 },
    signIn: { header: 'Sign-in', priority: 2 as const, width: small ? 190 : 234 },
    actions: { header: 'Actions', priority: 2 as const, width: 186 },
  };
}

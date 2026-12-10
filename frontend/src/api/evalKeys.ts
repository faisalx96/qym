/** The query key of the environments list, apart from its fetcher: the route skeletons read the cache with it. */
export const evalEnvironmentsKey = (projectId: string, active?: boolean) =>
  ['eval-environments', projectId, { active: active ?? null }] as const;

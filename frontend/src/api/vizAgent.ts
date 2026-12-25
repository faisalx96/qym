import { useEffect, useRef } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/http';
import { platformUrl } from '@/lib/runtime';
import type {
  Chart,
  CompareOption,
  ComparePage,
  CompareQuestion,
  Home,
  People,
  QuestionDetail,
  QuestionPage,
  RunDetail,
  RunStatus,
  RunSummary,
  SettingsPage,
  SettingsValues,
  SettingsVersion,
  Setup,
  StartRun,
  WorkerCard,
} from '@/features/viz-agent/types';

export type VizRunsFilters = { page?: number; page_size?: number; environment?: string };
export type VizFilters = {
  type?: string;
  steady?: string;
  result?: string;
  fault?: string;
  reviewed?: string;
  q?: string;
  sort?: string;
  page?: number;
  page_size?: number;
};
export type VizComparison = VizFilters & { a: string; b: string };
export type VizRunsPage = { items: RunSummary[]; total: number; environments: string[] };
export type SaveVizSettings = { values: SettingsValues; note: string; based_on: number };
export type VizReview = { agree: boolean; reason: string };

const activeMs = 5000;
const idleMs = 15000;
const enc = encodeURIComponent;
const runPath = (id: string) => `/runs/${enc(id)}`;
const questionPath = (id: string, key: string) => `${runPath(id)}/questions/${enc(key)}`;

export function vizRunActive(status: RunStatus) {
  return ['queued', 'running', 'waiting_for_token', 'stopping'].includes(status);
}

export function vizApiPath(slug: string, path: string, filters: VizRunsFilters | VizFilters = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value != null && value !== '') params.set(key, String(value));
  }
  return `/api/projects/${enc(slug)}/viz-agent${path}${params.size ? '?' + params : ''}`;
}

export const vizExportUrl = (slug: string, id: string) =>
  platformUrl(vizApiPath(slug, `${runPath(id)}/export.csv`));
export const vizReportUrl = (slug: string, id: string) =>
  platformUrl(vizApiPath(slug, `${runPath(id)}/report`));
export const vizPictureUrl = (picture: NonNullable<Chart['picture']>) => platformUrl(picture.url);

export const vizKeys = {
  all: (slug: string) => ['project', slug, 'viz-agent'] as const,
  setup: (slug: string) => [...vizKeys.all(slug), '/setup'] as const,
  settings: (slug: string) => [...vizKeys.all(slug), '/settings'] as const,
  worker: (slug: string) => [...vizKeys.all(slug), '/worker'] as const,
};

function read<T>(slug: string, path: string, filters?: VizRunsFilters | VizFilters) {
  return queryOptions({
    queryKey: [...vizKeys.all(slug), path, filters] as const,
    queryFn: ({ signal }) => api.get<T>(vizApiPath(slug, path, filters), { signal }),
    enabled: !!slug,
  });
}

export function useVizHome(slug: string) {
  return useQuery({
    ...read<Home>(slug, '/home'),
    refetchInterval: (query) => (query.state.data?.active ? activeMs : idleMs),
  });
}

export function useVizRuns(slug: string, filters: VizRunsFilters = {}, active = false) {
  return useQuery({
    ...read<VizRunsPage>(slug, '/runs', filters),
    placeholderData: (previous, query) => (query?.queryKey[1] === slug ? previous : undefined),
    refetchInterval: (query) =>
      active || query.state.data?.items.some((run) => vizRunActive(run.status)) ? activeMs : false,
  });
}

export function useVizSetup(slug: string) {
  return useQuery({ ...read<Setup>(slug, '/setup'), refetchInterval: idleMs });
}

export function useVizRun(slug: string, id: string) {
  return useQuery({
    ...read<RunDetail>(slug, runPath(id)),
    refetchInterval: (query) => {
      const run = query.state.data;
      return run && vizRunActive(run.status) ? activeMs : false;
    },
  });
}

export function useVizQuestions(slug: string, id: string, filters: VizFilters, active = false) {
  const path = `${runPath(id)}/questions`;
  const client = useQueryClient();
  const previousRun = useRef({ slug, id, active });
  // The last questions can arrive between the last list poll and the run finishing.
  useEffect(() => {
    const previous = previousRun.current;
    previousRun.current = { slug, id, active };
    if (previous.active && !active && previous.slug === slug && previous.id === id)
      void client.invalidateQueries({ queryKey: [...vizKeys.all(slug), path] });
  }, [active, client, id, path, slug]);
  return useQuery({
    ...read<QuestionPage>(slug, path, filters),
    placeholderData: (previous, query) =>
      query?.queryKey[1] === slug && query.queryKey[3] === path ? previous : undefined,
    refetchInterval: active ? activeMs : false,
  });
}

export function useVizQuestion(slug: string, id: string, key: string, filters: VizFilters) {
  return useQuery({
    ...read<QuestionDetail>(slug, questionPath(id, key), filters),
    refetchInterval: (query) => {
      const run = query.state.data?.run;
      return run && vizRunActive(run.status) ? activeMs : false;
    },
  });
}

export function useVizChartPage(slug: string, chart: Chart, live: boolean) {
  const path = `/charts/${enc(chart.id)}/page`;
  const version = chart.page_version ? `?v=${enc(chart.page_version)}` : '';
  return useQuery({
    queryKey: [...vizKeys.all(slug), path, version],
    queryFn: async ({ signal }) => {
      const html = await api.get<string>(vizApiPath(slug, path) + version, { signal });
      if (typeof html !== 'string' || !html) throw new Error('Missing chart page');
      return html;
    },
    enabled: !!slug && !!chart.has_page && live,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
}

export function useVizCompareOptions(slug: string) {
  return useQuery(read<CompareOption[]>(slug, '/compare/options'));
}

export function useVizCompare(slug: string, filters: VizComparison) {
  return useQuery({
    ...read<ComparePage>(slug, '/compare', filters),
    placeholderData: (previous, query) =>
      query?.queryKey[1] === slug && previous?.a.value === filters.a && previous.b.value === filters.b
        ? previous
        : undefined,
    enabled: !!(slug && filters.a && filters.b && filters.a !== filters.b),
  });
}

export function useVizCompareQuestion(slug: string, key: string, filters: VizComparison) {
  return useQuery(read<CompareQuestion>(slug, `/compare/questions/${enc(key)}`, filters));
}

export function useVizSettings(slug: string) {
  return useQuery(read<SettingsPage>(slug, '/settings'));
}

export function useVizSettingsVersion(slug: string, version: number | null, run?: number) {
  return useQuery({
    ...read<SettingsVersion>(slug, `/settings/versions/${version}${run ? `?run=${run}` : ''}`),
    enabled: !!slug && version != null,
  });
}

export function useVizWorker(slug: string) {
  return useQuery({ ...read<WorkerCard>(slug, '/worker'), refetchInterval: idleMs });
}

function useVizWrite<Input, Output>(slug: string, mutationFn: (input: Input) => Promise<Output>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => client.invalidateQueries({ queryKey: vizKeys.all(slug) }),
  });
}

export function useStartVizRun(slug: string) {
  return useVizWrite(slug, (body: StartRun) => api.post<RunSummary>(vizApiPath(slug, '/runs'), body));
}

export function useStopVizRun(slug: string, id: string) {
  return useVizWrite<void, RunSummary>(slug, () =>
    api.post<RunSummary>(vizApiPath(slug, `${runPath(id)}/stop`)),
  );
}

export function isQuestionChanged(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409 && error.code === 'question_changed';
}

export function useVizReview(slug: string, id: string, key: string, revision: string) {
  const client = useQueryClient();
  const question = questionPath(id, key);
  const path = vizApiPath(slug, `${question}/review`);
  return useMutation({
    mutationFn: (body: VizReview | null) =>
      body === null
        ? api.delete<People>(path, { body: { revision } })
        : api.put<People>(path, { ...body, revision }),
    onSuccess: () => client.invalidateQueries({ queryKey: vizKeys.all(slug) }),
    onError: (error) => {
      if (isQuestionChanged(error))
        return client.invalidateQueries({ queryKey: [...vizKeys.all(slug), question] });
    },
  });
}

export function useSaveVizSettings(slug: string) {
  return useVizWrite(slug, (body: SaveVizSettings) =>
    api.post<SettingsPage>(vizApiPath(slug, '/settings'), body),
  );
}

export function useSaveVizWorkerKey(slug: string) {
  return useVizWrite(slug, (body: { api_key_id: string }) =>
    api.put<WorkerCard>(vizApiPath(slug, '/worker/key'), body),
  );
}

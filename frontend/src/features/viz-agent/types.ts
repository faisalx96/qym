/** What the Viz agent page API returns. Scores are 0 to 100 here. */

export type ToolRef = { key: string; name: string; version: string | null; label: string };
export type State = 'good' | 'problems' | 'wrong' | 'not_judged';
export type Verdict = 'a_better' | 'b_better' | 'both_good' | 'both_bad' | 'not_comparable';
export type Steady = 'same' | 'changed' | 'different' | null;
export type RunStatus =
  | 'queued' | 'running' | 'waiting_for_token' | 'stopping' | 'finished' | 'stopped' | 'failed';
export type JudgeItem = 'answers' | 'type' | 'clear' | 'title';
export type ChartTheme = 'account' | 'default' | 'gold' | 'executive';
export type DrawnWith = { renderer: string; theme: string; colours: ChartTheme };
export type AnswerLinks = { chat_url: string | null; trace_url: string | null };
export type Person = { id: string; name: string };

export type PairCounts = Record<Verdict, number>;
export type SingleCounts = Record<State, number>;
export type RunResult =
  | { kind: 'pair'; a: ToolRef; b: ToolRef; counts: PairCounts; total: number }
  | { kind: 'single'; tool: ToolRef; counts: SingleCounts; total: number };

export type ModelHealth = {
  name: string; ok: boolean; sees_pictures: boolean; detail: string | null; checked_at: string | null;
};

export type WorkerCard = {
  /** none = never registered; offline = no sign of life for 30 s. */
  state: 'none' | 'connected' | 'offline';
  name: string | null;
  doing: string;
  last_contact_at: string | null;
  worker_version: string | null;
  chart_package_version: string | null;
  theme_package_version?: string | null;
  recorded_questions: number;
  settings_version: number | null;
  models: ModelHealth[];
  key: { id: string; name: string; hint: string } | null;
  /** The process runs with another API key than the chosen one, so it gets no tokens. */
  key_mismatch: boolean;
  api_keys: { id: string; name: string; hint: string }[];
  can_change_key: boolean;
};

export type Progress = {
  step: string;
  questions_done: number;
  charts_done: number;
  charts_total: number | null;
  seconds_left: number | null;
  warnings: string[];
};

export type RunSummary = {
  /** The token a waiting worker asked for, null when it does not wait. */
  token_needed: 'refresh_token' | 'access_token' | null;
  id: string;
  number: number;
  name: string;
  status: RunStatus;
  status_reason: string | null;
  error: string | null;
  environment: { kind: 'chat' | 'recorded'; id: string | null; name: string; is_production: boolean };
  dataset: {
    id: string | null; name: string; version_id: string | null; version: string;
    newer: { version_id: string; version: string } | null;
  };
  questions_total: number;
  asks: number;
  tools: ToolRef[];
  judge: { enabled: boolean; model: string | null; readings: number };
  settings_version: number;
  requested_by: Person | null;
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
  progress: Progress;
  worker_silent: boolean;
  result: RunResult | null;
  people: { reviewed: number; agree: number };
  can: { stop: boolean; review: boolean };
};

export type FaultRow = { key: string; label: string; counts: Record<string, number> };
export type SteadyCount = { tool: string; same: number; total: number };
export type TypeCount = { key: string; label: string; count: number };

export type RunDetail = RunSummary & {
  chart_theme: ChartTheme;
  drawn_with: DrawnWith[];
  faults: FaultRow[];
  steady: SteadyCount[];
  types: TypeCount[];
  not_steady: number;
  /** The finished run before this one that shares the most questions, for the Compare button. */
  compare_with: { run_id: string; number: number; a: string; b: string } | null;
};

export type Mark = {
  n: number; kind: string; text: string; severity: 'error' | 'warning';
  /** Fractions of the picture, 0 to 1. */
  box: { x: number; y: number; w: number; h: number } | null;
};

export type JudgeView = {
  model: string;
  state: State;
  unsure: boolean;
  agree: { same: number; total: number };
  items: { key: JudgeItem; score: number; reason: string }[];
  readings: ({ n: number; overall: State } & Record<JudgeItem, number>)[];
  faults: string[];
  shows: string;
  asked: string;
  error: string | null;
};

export type Chart = AnswerLinks & {
  site_shows: 'chart' | 'table' | 'map' | 'nothing' | null;
  site_note: string | null;
  drawn_with: DrawnWith | null;
  has_page: boolean;
  page: { width: number; height: number } | null;
  page_version: string | null;
  id: string;
  ask: number;
  state: State;
  score: number | null;
  delivered: boolean;
  no_chart_expected: boolean;
  failure: string | null;
  type: { key: string; label: string } | null;
  title: string | null;
  says: string;
  picture: { url: string; width: number; height: number } | null;
  marks: Mark[];
  judge: JudgeView | null;
  /** What the code checks found, for example "The numbers match the data, 9 of 9." */
  checks: { key: 'numbers' | 'drawing' | 'text' | 'type'; ok: boolean; text: string }[];
};

export type Side = {
  tool: ToolRef;
  state: State;
  score: number | null;
  asks: number;
  steady: Steady;
  types: TypeCount[];
  says: string;
};
export type SideDetail = Side & { charts: Chart[]; scores: (number | null)[] };

export type Result =
  | { kind: 'pair'; verdict: Verdict; reason: string; difference: number | null }
  | { kind: 'single'; state: State; reason: string };

export type Review = { user: Person; agree: boolean; reason: string; updated_at: string };
export type People = { agree: number; disagree: number; mine: Review | null; all: Review[] };

export type QuestionRow = AnswerLinks & {
  key: string; seq: number; question: string; group: string | null; group_label: string | null;
  asked_type: { key: string; label: string } | null;
  sides: Side[];
  result: Result;
  people: { agree: number; disagree: number; mine: boolean | null };
};
export type QuestionPage = {
  items: QuestionRow[]; total: number; total_all: number; types: TypeCount[]; not_steady: number;
  /** Counts over the filtered questions, so the totals follow the filter. */
  result: RunResult | null; faults: FaultRow[];
};
export type Neighbours = { position: number; total: number; previous: string | null; next: string | null };
export type QuestionDetail = {
  /** Changes when a chart of this question changes. A review must carry it. */
  revision: string;
  run: RunSummary;
  complete: boolean;
  key: string; question: string; group_label: string | null;
  asked_type: { key: string; label: string } | null;
  sides: SideDetail[]; result: Result; people: People; neighbours: Neighbours;
};

export type CompareOption = {
  value: string; run_id: string; number: number; tool: ToolRef; environment: string;
  questions: number; finished_at: string | null;
};
export type CompareSide = { value: string; run: RunSummary; tool: ToolRef };
export type CompareRow = {
  key: string; question: string; a: Side; b: Side; result: Extract<Result, { kind: 'pair' }>;
  data_changed: boolean;
};
export type ComparePage = {
  a: CompareSide; b: CompareSide; in_both: number; only_a: number; only_b: number;
  counts: PairCounts; faults: FaultRow[]; steady: SteadyCount[];
  types: TypeCount[]; not_steady: number; items: CompareRow[]; total: number;
  /** Settings that differ between the two runs and change scores, in plain words. Empty = same. */
  settings_differ: string[];
};
export type CompareQuestion = {
  a: CompareSide; b: CompareSide; key: string; question: string; group_label: string | null;
  sides: [SideDetail, SideDetail]; result: Extract<Result, { kind: 'pair' }>;
  data_changed: boolean; neighbours: Neighbours;
};

export type Home = { worker: WorkerCard; active: RunSummary | null; can: { start: boolean; manage: boolean } };

export type Setup = {
  worker: WorkerCard;
  environments: {
    kind: 'chat' | 'recorded'; id: string | null; name: string; address: string | null;
    is_production: boolean; sign_in: 'ok' | 'missing' | 'rejected' | 'not_needed'; busy: string | null;
  }[];
  datasets: {
    id: string; name: string;
    versions: {
      id: string; version: string; status: 'draft' | 'published'; questions: number;
      updated_at: string; updated_by: string | null; note: string;
    }[];
  }[];
  settings: {
    version: number; judge_ready: boolean; models: string[]; readings: number; asks: number;
    judge_parallel: number; ask_parallel: number; ask_pause_s: number;
  };
  /** Measured on earlier runs when there are any. */
  speed: { seconds_per_ask: number; seconds_per_reading: number; measured: boolean };
  active_run: { id: string; number: number } | null;
  /** True while any run is active, also one this person may not open. */
  busy: boolean;
  can: { start: boolean; start_production: boolean };
};
export type StartRun = {
  name?: string; environment_kind: 'chat' | 'recorded'; target_id: string | null;
  dataset_version_id: string; asks: 1 | 3 | 5; judge: boolean; readings: 1 | 3 | 5;
  confirm_production?: boolean;
};

export type SettingsValues = {
  judge: {
    connection_id: string | null; models: string[]; readings: 1 | 3 | 5; parallel: number; timeout_s: number;
    max_tokens: number; retries: number; sample_rows: number; uncertain_spread: number;
  };
  instructions: { text: string | null };
  scoring: {
    weights: Record<'answers' | 'type' | 'numbers' | 'clear' | 'title', number>;
    code_weights: Record<'type' | 'numbers' | 'drawing' | 'text', number>;
    good_min: number; better_by: number; serious_drawing_below: number; clear_cap: number;
  };
  drawing: {
    width: number; mode: 'dark' | 'light'; theme: ChartTheme; scale: number;
    tiny_text_px: number; map_min_area_px2: number;
    map_name_limit: number; shortened_weight: number; shortened_cap: number;
  };
  chart_types: {
    same: [string, string][]; names: { tool: string; raw: string; key: string }[]; use_lists: boolean;
    list_scores: Record<'best' | 'acceptable' | 'unlisted' | 'never', number>;
  };
  answers: { contract: Record<string, unknown> | null };
  links?: { langfuse_url: string | null };
  asking: { asks: 1 | 3 | 5; parallel: number; timeout_s: number; pause_s: number };
};
export type SettingsVersion = {
  version: number; note: string | null; created_at: string; created_by: string | null;
  changed_sections: (keyof SettingsValues)[]; values?: SettingsValues;
};
export type SettingsPage = {
  /** Version 0 with the built-in values until someone saves. */
  current: SettingsVersion & { values: SettingsValues };
  versions: SettingsVersion[];
  running_version: number | null;
  worker: WorkerCard;
  /** The worker's built-in texts; null until a worker has registered. */
  defaults: {
    instructions: string; contract: Record<string, unknown>;
    chart_types: { key: string; label: string; old: string[]; new: string[] }[];
  } | null;
  connections: { id: string; name: string; base_url: string; has_key: boolean }[];
  can: { save: boolean };
};

import type { PerformanceQuestionsPage, PerformanceRunRead } from '@/api/performance';

/** An HTTP response is more specific than the runner's broad error class. */
export function failureLabel(status: number | null, fallback = 'Failed'): string {
  if (status === 404) return 'Not found (404)';
  if (status != null && status >= 400 && status < 500) return `Rejected (${status})`;
  if (status != null && status >= 500 && status < 600) return `Server error (${status})`;
  return fallback;
}

type AnswerCounts = {
  finished?: number | null;
  ok?: number | null;
  errors?: number | null;
  error_pct?: number | null;
};

/** An explicit OK count takes precedence. Keep reported timings when success is unknown. */
export function noAnswersSucceeded({ finished, ok, errors, error_pct }: AnswerCounts): boolean {
  if (typeof ok === 'number') return ok === 0;
  if (finished === 0 || error_pct === 100) return true;
  return typeof finished === 'number' && typeof errors === 'number' && errors >= finished;
}

type Totals = { answers_total: number | null; errors_total: number | null; error_rate_pct: number | null };
export function noSuccess(totals: Totals) {
  return noAnswersSucceeded({
    finished: totals.answers_total,
    errors: totals.errors_total,
    error_pct: totals.error_rate_pct,
  });
}

export type RunAnswerData = Pick<PerformanceRunRead, 'progress' | 'summary'>;

export function noSuccessfulAnswers(read: RunAnswerData) {
  return read.summary ? noSuccess(read.summary.headline) : noAnswersSucceeded(read.progress?.answers ?? {});
}

/** Check all stored errors independent of UI filters. Cache only a cursor and count between live reports. */
export class ChatPathCheck {
  private checked = 0;
  private after = 0;
  private mixed = false;

  async allNotFound(
    expected: number,
    pageAfter: (seq: number) => Promise<Pick<PerformanceQuestionsPage, 'facets' | 'rows'>>,
  ): Promise<boolean> {
    if (!expected || this.mixed) return false;
    while (this.checked < expected) {
      const { facets, rows } = await pageAfter(this.after);
      const { ok, error, interrupted } = facets.statuses;
      if (ok || !error || error + interrupted !== expected) return false;
      if (this.checked === error) return true;
      if (!rows.length || rows.at(-1)!.seq <= this.after) return false;
      if (!rows.every((row) => row.status === 'error' && row.http_status === 404)) {
        this.mixed = true;
        return false;
      }
      this.after = rows.at(-1)!.seq;
      this.checked += rows.length;
      if (this.checked >= error) return this.checked === error;
    }
    return this.checked === expected;
  }
}

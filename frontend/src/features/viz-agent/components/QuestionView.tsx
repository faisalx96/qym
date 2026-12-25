import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { isQuestionChanged, useVizReview } from '@/api/vizAgent';
import { Name, Person } from '@/features/performance/components/shared/Name';
import { fullWidth, useProjectContext } from '@/features/shell';
import { useCrumbLabel } from '@/lib/crumb-label';
import { formatTableDate } from '@/lib/dates';
import { applyQueryUpdates } from '@/lib/url-state';
import {
  Button,
  Card,
  Icon,
  InlineNotice,
  LinkButton,
  PageHeader,
  SectionHeader,
  StateTag,
  Switch,
  Textarea,
  TextLink,
} from '@/ui';
import { pageSize } from '../filters';
import { stateTone, verdictTone } from '../results';
import type { CompareQuestion, QuestionDetail } from '../types';
import { QuestionLinks } from './AnswerLinks';
import { ChartPanel } from './ChartPanel';
import { Change, ResultTag } from './QuestionResults';
import s from '../viz.module.css';
import c from './chart.module.css';

function Review({ detail }: { detail: QuestionDetail }) {
  const { slug, readOnly } = useProjectContext();
  const { people, run } = detail;
  const review = useVizReview(slug, run.id, detail.key, detail.revision);
  const [agree, setAgree] = useState(people.mine?.agree ?? null);
  const [reason, setReason] = useState(people.mine?.reason ?? '');
  const canReview = run.can.review && !readOnly;
  const waitReason = detail.complete === false ? 'You can review when all charts are in.' : undefined;
  const changed = agree !== people.mine?.agree || reason.trim() !== people.mine?.reason;
  const question = run.judge.enabled ? 'Do you agree with the judge?' : 'Do you agree with the result?';
  return (
    <Card>
      <div className={s.stack}>
        <SectionHeader title={canReview ? question : 'Reviews'} wrap />
        {canReview && (
          <>
            <div className={s.row} role="group" aria-label={question}>
              {[true, false].map((choice) => (
                <Button
                  key={String(choice)}
                  aria-pressed={agree === choice}
                  variant={agree === choice ? 'accent' : 'neutral'}
                  icon={<Icon name={choice ? 'check' : 'close'} size={12} />}
                  isDisabled={!!waitReason}
                  disabledReason={waitReason}
                  onPress={() => setAgree(choice)}
                >
                  {choice ? 'Agree' : 'Disagree'}
                </Button>
              ))}
              {waitReason && <span>{waitReason}</span>}
            </div>
            <Textarea
              label="Reason"
              isDisabled={!!waitReason}
              value={reason}
              onChange={setReason}
              rows={4}
              maxLength={2000}
              placeholder="Why do you agree or disagree?"
            />
            <div className={s.row}>
              <Button
                variant="primary"
                loading={review.isPending}
                isDisabled={!!waitReason || agree == null || !changed}
                disabledReason={
                  waitReason ?? (agree == null ? 'Choose Agree or Disagree.' : 'No changes to save.')
                }
                onPress={() => {
                  if (agree != null) review.mutate({ agree, reason: reason.trim() });
                }}
              >
                Save
              </Button>
              {people.mine && (
                <Button
                  variant="danger"
                  isDisabled={!!waitReason || review.isPending}
                  disabledReason={waitReason}
                  onPress={() =>
                    review.mutate(null, {
                      onSuccess: () => {
                        setAgree(null);
                        setReason('');
                      },
                    })
                  }
                >
                  Remove my answer
                </Button>
              )}
              <span className={s.muted}>
                {people.mine && !changed ? 'Saved.' : 'Your name and answer are visible to the project.'}
              </span>
            </div>
            {isQuestionChanged(review.error) ? (
              <InlineNotice tone="warning">{review.error.detail}</InlineNotice>
            ) : review.isError ? (
              <InlineNotice tone="danger">Could not update your answer. Try again.</InlineNotice>
            ) : null}
          </>
        )}
        {people.all.map((answer) => (
          <div key={answer.user.id} className={s.review}>
            <div className={s.row}>
              <Person {...answer.user} />
              <StateTag tone={answer.agree ? 'success' : 'danger'}>
                {answer.agree ? 'Agree' : 'Disagree'}
              </StateTag>
              <span className={s.muted}>{formatTableDate(answer.updated_at)}</span>
            </div>
            {answer.reason && <div dir="auto">{answer.reason}</div>}
          </div>
        ))}
        {!canReview && !people.all.length && <span>No reviews yet.</span>}
      </div>
    </Card>
  );
}

export function QuestionView({ detail }: { detail: QuestionDetail | CompareQuestion }) {
  const { pathname, search } = useLocation();
  const [marks, setMarks] = useState(true);
  const { result, neighbours, sides } = detail;
  const compare = 'a' in detail;
  const hasJudgedChart = sides.some((side) => side.state !== 'not_judged');
  const parent = pathname.slice(0, pathname.lastIndexOf('/questions/'));
  const runLabel = compare ? null : `Run ${detail.run.number}`;
  useCrumbLabel(runLabel);
  const go = (key: string | null, position: number) => {
    const page = Math.ceil(position / pageSize);
    const params = applyQueryUpdates(new URLSearchParams(search), { page: page > 1 ? page : null });
    return parent + (key ? `/questions/${encodeURIComponent(key)}` : '') + (params.size ? `?${params}` : '');
  };
  const tone = result.kind === 'single' ? stateTone[result.state] : verdictTone[result.verdict];
  return (
    <div className={`${fullWidth} ${s.page}`}>
      <PageHeader
        wrap
        title={
          <span className={s.fullQuestion} dir="auto">
            {detail.question}
          </span>
        }
        meta={[
          <span className={s.meta}>
            <ResultTag result={result} tools={sides.map((side) => side.tool)} compare={compare} />
            {detail.group_label && <Name text={detail.group_label} />}
            {compare && detail.result.difference != null && (
              <span>
                {detail.result.difference !== 0 && 'Change '}
                <Change value={detail.result.difference} />
              </span>
            )}
            <QuestionLinks detail={detail} />
            <TextLink arrow={false} to={go(null, neighbours.position)}>
              {runLabel ?? 'Back to the comparison'}
            </TextLink>
          </span>,
        ]}
        actions={
          <>
            <span>
              {neighbours.position} of {neighbours.total}
            </span>
            <LinkButton
              to={go(neighbours.previous, neighbours.position - 1)}
              isDisabled={!neighbours.previous}
              icon={<Icon name="prev" size={12} />}
            >
              Previous
            </LinkButton>
            <LinkButton
              to={go(neighbours.next, neighbours.position + 1)}
              isDisabled={!neighbours.next}
              iconEnd={<Icon name="next" size={12} />}
            >
              Next
            </LinkButton>
          </>
        }
      />
      <div className={s.stack}>
        <div className={s.verdict} data-tone={tone}>
          <div dir="auto">{result.reason.replace(/^Not (?:compared|judged)\.\s+/, '')}</div>
        </div>
        {compare && detail.data_changed && (
          <InlineNotice tone="warning">The data behind these charts changed.</InlineNotice>
        )}
        <div className={s.between}>
          <SectionHeader
            level="lg"
            title={compare ? 'Before and after' : sides.length === 2 ? 'Both charts' : 'The chart'}
          />
          {hasJudgedChart && (
            <Switch isSelected={marks} onChange={setMarks}>
              Show marks on the charts
            </Switch>
          )}
        </div>
        <div className={c.panels}>
          {sides.map((side, i) => {
            const run = compare ? (i ? detail.b : detail.a).run : detail.run;
            return (
              <ChartPanel
                key={`${run.id}:${side.tool.key}`}
                side={side}
                showMarks={marks}
                judged={run.judge.enabled}
                prefix={compare ? `${i ? 'After' : 'Before'} · Run ${run.number}` : undefined}
                series={sides.length === 2 ? (i ? 2 : 1) : undefined}
              />
            );
          })}
        </div>
        {!compare && hasJudgedChart && <Review detail={detail} />}
      </div>
    </div>
  );
}

import { CountField, ModelStatus } from './JudgeFields';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { projectPath } from '@/app/routes';
import { OptionBox, OptionGroup } from '@/features/performance/components/new/parts';
import { Name } from '@/features/performance/components/shared/Name';
import styles from '@/features/performance/components/new/newRun.module.css';
import { formatTableDate } from '@/lib/dates';
import { textDirAttrs } from '@/lib/text';
import { Icon, InlineNotice, KeyValueGrid, Stack, StateTag, StatusMark, TextLink } from '@/ui';
import type { Setup } from '../../types';
import { QuestionDialog } from './QuestionDialog';
import local from './new.module.css';
import {
  duration,
  envKey,
  estimate,
  questionCount,
  versionLabel,
  versionsOf,
  type Draft,
  type Environment,
} from './run';

export function SignInStatus({ value }: { value: Environment['sign_in'] }) {
  switch (value) {
    case 'ok':
      return <StateTag tone="success">Sign-in saved</StateTag>;
    case 'rejected':
      return <StateTag tone="warning">Sign-in ran out</StateTag>;
    case 'missing':
      return <StateTag tone="warning">No sign-in saved</StateTag>;
    case 'not_needed':
      return <span className={styles.muted}>Not needed</span>;
  }
}

export function EnvironmentStep({
  setup,
  value,
  onSelect,
  environmentsPath,
}: {
  setup: Setup;
  value: string | null;
  onSelect: (id: string) => void;
  environmentsPath: string;
}) {
  return (
    <OptionGroup label="Environment" value={value} onChange={onSelect}>
      {setup.environments.map((env) => (
        <OptionBox key={envKey(env)} value={envKey(env)!}>
          <span className={styles.optionTitle}>
            <Name text={env.name} />
            {env.is_production ? <StateTag tone="danger">Production</StateTag> : null}
          </span>
          {env.kind === 'recorded' ? (
            <span>Saved answers. Nothing is sent.</span>
          ) : (
            <>
              <span className={styles.host} dir="ltr">
                {env.address || '—'}
              </span>
              <span>
                <SignInStatus value={env.sign_in} />
              </span>
              {env.busy ? <span>A load test is running here.</span> : null}
            </>
          )}
        </OptionBox>
      ))}
      <Link to={environmentsPath} className={styles.option} data-add="">
        <span className={styles.optionTitle}>
          <Icon name="plus" size={14} />
          Add environment
        </span>
        <span>Set the name and address, then paste the sign-in tokens.</span>
      </Link>
    </OptionGroup>
  );
}

export function QuestionsStep({
  slug,
  setup,
  value,
  onSelect,
}: {
  slug: string;
  setup: Setup;
  value: string | null;
  onSelect: (id: string) => void;
}) {
  const [mode, setMode] = useState<'upload' | 'write' | null>(null);
  const path = projectPath(slug, 'datasets');
  const versions = versionsOf(setup);
  return (
    <Stack>
      <div className={`${styles.options} ${local.choices}`}>
        <button
          type="button"
          className={styles.option}
          aria-pressed={!mode}
          data-selected={!mode ? '' : undefined}
          onClick={() => setMode(null)}
        >
          <span className={styles.optionTitle}>
            <Icon name="database" size={14} />
            Use a saved dataset
          </span>
          <span>Questions already in Datasets.</span>
        </button>
        <button
          type="button"
          disabled={!setup.can.start}
          className={styles.option}
          onClick={() => setMode('upload')}
        >
          <span className={styles.optionTitle}>
            <Icon name="upload" size={14} />
            Upload a file
          </span>
          <span>CSV, TSV, JSON or JSONL. Then match the columns.</span>
        </button>
        <button
          type="button"
          disabled={!setup.can.start}
          className={styles.option}
          onClick={() => setMode('write')}
        >
          <span className={styles.optionTitle}>
            <Icon name="edit" size={14} />
            Write questions
          </span>
          <span>Type in a table or paste many lines at once.</span>
        </button>
      </div>
      <div className={styles.rule}>
        <InlineNotice tone="info">
          A run keeps the version it used. Edit and publish questions in <Link to={path}>Datasets</Link> for a
          future run.
        </InlineNotice>
      </div>
      {versions.length ? (
        <OptionGroup label="Dataset version" value={value} onChange={onSelect}>
          {versions.map((v) => {
            const draft = v.status === 'draft';
            return (
              <OptionBox key={v.id} value={v.id} isDisabled={draft}>
                <span className={styles.optionTitle}>
                  <Name text={versionLabel(v)} />
                  <StatusMark
                    tone={draft ? 'warning' : 'success'}
                    shape={draft ? 'pause' : 'check'}
                    label={draft ? 'Draft' : 'Published'}
                  />
                </span>
                <span>
                  {questionCount(v.questions)} · updated {formatTableDate(v.updated_at)}
                  {v.updated_by && (
                    <>
                      {' '}
                      by <Name text={v.updated_by} />
                    </>
                  )}
                </span>
                {draft ? (
                  <span>A draft cannot be used. Publish it in Datasets first.</span>
                ) : v.note ? (
                  <span {...textDirAttrs(v.note)}>{v.note}</span>
                ) : null}
              </OptionBox>
            );
          })}
        </OptionGroup>
      ) : (
        <span>No versions yet. Upload a file or write questions to publish one.</span>
      )}
      <div>
        <TextLink to={path}>Open Datasets</TextLink>
      </div>
      {mode ? (
        <QuestionDialog
          slug={slug}
          mode={mode}
          datasets={setup.datasets}
          onClose={() => setMode(null)}
          onSaved={(id) => {
            onSelect(id);
            setMode(null);
          }}
        />
      ) : null}
    </Stack>
  );
}

export function JudgeStep({
  setup,
  draft,
  questions,
  recorded,
  onChange,
  settingsPath,
}: {
  setup: Setup;
  draft: Draft;
  questions: number;
  recorded: boolean;
  onChange: (patch: Partial<Draft>) => void;
  settingsPath: string;
}) {
  const time = estimate(setup, draft, questions, recorded);
  return (
    <Stack>
      <CountField
        label="Ask each question"
        value={draft.asks}
        recorded={recorded}
        onChange={(asks) => onChange({ asks })}
        help={
          recorded
            ? 'Recorded answers hold one answer per question.'
            : 'Asking again shows whether the chart type changes.'
        }
      />
      <div aria-live="polite">
        <KeyValueGrid
          variant="tiles"
          items={[
            {
              key: 'Charts',
              value: (
                <Stack gap="xs">
                  <strong>Up to {time.charts}</strong>
                  <span className={styles.muted}>
                    {questionCount(questions)} × {draft.asks} {draft.asks === 1 ? 'ask' : 'asks'} × up to 2
                    tools
                  </span>
                </Stack>
              ),
            },
            {
              key: 'Estimated time',
              value: (
                <Stack gap="xs">
                  <strong>{questions ? duration(time.total) : 'Choose questions first'}</strong>
                  <span className={styles.muted}>
                    Asking {recorded ? 'skipped' : duration(time.asking)} · Judging{' '}
                    {draft.judge ? duration(time.judging) : 'off'}.
                    {setup.speed.measured ? ' Based on earlier runs.' : ' Based on typical times.'}
                  </span>
                </Stack>
              ),
            },
          ]}
        />
      </div>
      <OptionGroup
        label="Judge"
        value={draft.judge ? 'judge' : 'off'}
        onChange={(next) => onChange({ judge: next === 'judge' })}
      >
        <OptionBox value="judge">
          <span className={styles.optionTitle}>Use the judge</span>
          <span>The judge uses the first available model.</span>
          {setup.settings.models.map((name, index) => (
            <span key={index} className={styles.row}>
              <span>
                {index + 1}. <Name text={name} />
              </span>
              <ModelStatus model={setup.worker.models.find((m) => m.name === name)} />
            </span>
          ))}
        </OptionBox>
        <OptionBox value="off">
          <span className={styles.optionTitle}>No judge</span>
          <span>Only check chart types, numbers, drawing and text. No model reads the pictures.</span>
        </OptionBox>
      </OptionGroup>
      {draft.judge ? (
        <>
          {!setup.settings.models.length ? (
            <InlineNotice tone="warning">
              Add a judge model name in Settings or turn off the judge.
            </InlineNotice>
          ) : !setup.settings.judge_ready ? (
            <InlineNotice tone="warning">
              Choose a working connection in Settings or turn off the judge.
            </InlineNotice>
          ) : null}
          <CountField
            label="The judge reads each chart"
            value={draft.readings}
            onChange={(readings) => onChange({ readings })}
            help="The judge answers separately each time. The middle answer counts."
          />
        </>
      ) : null}
      <div>
        <TextLink to={settingsPath}>
          {setup.settings.models.length ? 'Change the models in Settings' : 'Add a model name in Settings'}
        </TextLink>
      </div>
    </Stack>
  );
}

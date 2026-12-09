import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  type CreateDraftBody,
  type FeedbackSubject,
  type TargetKind,
  useCreateFeedback,
  useFeedbackStatus,
  useFeedbackTargets,
} from '@/api/feedback';
import { ApiError } from '@/lib/http';
import { useAuth } from '@/features/shell/AuthContext';
import { useDocumentTitle } from '@/features/shell/hooks';
import { constrained } from '@/features/shell/layout';
import { useSearchParamsState } from '@/lib/url-state';
import { useSubmitLock } from '@/lib/pending';
import {
  Button,
  Card,
  Icon,
  PageHeader,
  RadioGroup,
  SegmentedControl,
  Select,
  Textarea,
  useToast,
} from '@/ui';
import { NotConfigured } from './NotConfigured';
import {
  HowItWorks,
  NEW_FEEDBACK_DESCRIPTION,
  SUBJECT_OPTIONS,
  TARGET_KIND_OPTIONS,
  TEXT_HELP,
  TEXT_PLACEHOLDER,
} from './NewFeedbackSkeleton';
import styles from './feedback.module.css';

const MAX = 4000;
const SHOW_COUNTER = 3600;
const STORE = 'qym:feedback-new-text';

function readDraft(): string {
  try {
    return sessionStorage.getItem(STORE) ?? '';
  } catch {
    return '';
  }
}
function writeDraft(v: string | null) {
  try {
    if (v) sessionStorage.setItem(STORE, v);
    else sessionStorage.removeItem(STORE);
  } catch {
    /* storage can be unavailable */
  }
}

/** /feedback/new: the subject step; the first message creates the draft and opens /feedback/<uuid> (QE-D2). */
export function NewFeedbackPage() {
  useDocumentTitle('New feedback');
  const navigate = useNavigate();
  const toast = useToast();
  const { me } = useAuth();
  const status = useFeedbackStatus();
  const { get } = useSearchParamsState();
  const create = useCreateFeedback();
  const lock = useSubmitLock();
  const projects = me.projects.filter((p) => p.is_active !== false);
  const [subject, setSubject] = useState<FeedbackSubject>(
    get('subject') === 'product' ? 'product' : 'platform',
  );
  const [project, setProject] = useState<string>(() => {
    const wanted = get('project');
    return projects.find((p) => p.slug === wanted)?.slug ?? '';
  });
  const [kind, setKind] = useState<TargetKind | 'none'>(() => {
    const k = get('kind');
    return k === 'run' || k === 'experiment' || k === 'dataset' ? k : 'none';
  });
  const [target, setTarget] = useState<string>(get('target'));
  const [text, setText] = useState(readDraft);
  const [error, setError] = useState('');
  const targets = useFeedbackTargets(subject === 'product' ? project : '', kind);

  if (status.data && !status.data.configured) return <NotConfigured />;
  const ready = text.trim().length > 0 && (subject === 'platform' || Boolean(project));
  const change = (v: string) => {
    setText(v);
    writeDraft(v);
  };
  const start = () =>
    lock(async () => {
      setError('');
      const body: CreateDraftBody = { subject, message: text.trim() };
      if (subject === 'product') {
        body.project_id = project;
        if (kind !== 'none' && target) body.target = { kind, id: target };
      }
      try {
        const res = await create.mutateAsync(body);
        writeDraft(null);
        navigate(`/feedback/${res.id}`, { replace: true });
      } catch (e) {
        const msg =
          e instanceof ApiError && e.detail
            ? e.detail
            : 'Couldn’t start the conversation. Your text is kept.';
        setError(msg);
        toast.show(msg, { tone: 'error' });
      }
    });

  return (
    <div className={`${constrained} ${styles.page}`} data-testid="feedback-new-page">
      <PageHeader title="New feedback" description={NEW_FEEDBACK_DESCRIPTION} />
      <div className={styles.split}>
        <Card
          as="section"
          aria-label="New feedback"
          data-testid="new-form"
          footer={
            <div className={styles.formFoot}>
              <span className={styles.visibility}>
                <Icon name="eye" size={14} /> Visible to everyone signed in
              </span>
              <span className={styles.footActions}>
                <Button
                  variant="neutral"
                  onPress={() => {
                    writeDraft(null);
                    navigate('/feedback');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  isDisabled={!ready}
                  disabledReason={text.trim() ? 'Pick a project first' : 'Describe your request first'}
                  loading={create.isPending}
                  onPress={() => void start()}
                >
                  Start conversation
                </Button>
              </span>
            </div>
          }
        >
          <div className={styles.formBody}>
            <RadioGroup
              label="What is this about?"
              value={subject}
              onChange={(v) => setSubject(v as FeedbackSubject)}
              options={SUBJECT_OPTIONS}
            />
            {subject === 'product' ? (
              <div className={styles.target} data-testid="product-fields">
                <Select
                  label="Project"
                  isRequired
                  items={projects.map((p) => ({ key: p.slug, label: p.name }))}
                  value={project || null}
                  onChange={(k) => {
                    setProject(k ? String(k) : '');
                    setTarget('');
                  }}
                />
                <div className={styles.targetPick}>
                  <SegmentedControl
                    label="Point at"
                    value={kind}
                    onChange={(k) => {
                      setKind(k);
                      setTarget('');
                    }}
                    options={[...TARGET_KIND_OPTIONS]}
                  />
                  {kind !== 'none' ? (
                    <Select
                      label={kind.charAt(0).toUpperCase() + kind.slice(1)}
                      items={(targets.data?.items ?? []).map((t) => ({ key: t.id, label: t.label }))}
                      value={target || null}
                      onChange={(k) => setTarget(k ? String(k) : '')}
                      searchable="auto"
                      placeholder={targets.isPending ? 'Loading…' : 'Choose one'}
                    />
                  ) : null}
                </div>
              </div>
            ) : null}
            <Textarea
              label="What do you need?"
              rows={5}
              value={text}
              onChange={change}
              maxLength={MAX}
              placeholder={TEXT_PLACEHOLDER}
              help={
                <>
                  {TEXT_HELP}
                  {text.length >= SHOW_COUNTER ? (
                    <>
                      {' '}
                      <span className={styles.counter} data-over={text.length >= MAX ? '' : undefined}>
                        {text.length.toLocaleString('en-US')} / {MAX.toLocaleString('en-US')}
                      </span>
                    </>
                  ) : null}
                </>
              }
              errorMessage={error || undefined}
            />
          </div>
        </Card>
        <HowItWorks />
      </div>
    </div>
  );
}

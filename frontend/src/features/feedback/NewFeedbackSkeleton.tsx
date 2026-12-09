/**
 * Route skeleton of /feedback/new (nav polish), in the main chunk: the page's own header, form card and "How it works"
 * aside, the form inert while the page's chunk loads. The page renders the same aside (imported from here).
 */
import { useSearchParams } from 'react-router-dom';
import { constrained } from '@/features/shell/layout';
import { INERT } from '@/features/shell/skeletons/parts';
import {
  Button,
  Card,
  Icon,
  PageHeader,
  RadioGroup,
  SegmentedControl,
  Select,
  SkeletonFrame,
  Text,
  Textarea,
} from '@/ui';
import styles from './feedback.module.css';

export const NEW_FEEDBACK_DESCRIPTION =
  'Tell the assistant what you need. It proposes a request for you to confirm.';

export const SUBJECT_OPTIONS = [
  {
    value: 'platform',
    title: 'qym itself',
    help: 'A need or a change for qym: its pages, API, SDK or CLI. The assistant knows the qym documentation.',
  },
  {
    value: 'product',
    title: 'A product I evaluate with qym',
    help: 'About one of your projects: its runs, experiments or datasets. The assistant knows that project’s setup.',
  },
];

export const TARGET_KIND_OPTIONS = [
  { value: 'none', label: 'Nothing' },
  { value: 'run', label: 'Run' },
  { value: 'experiment', label: 'Experiment' },
  { value: 'dataset', label: 'Dataset' },
] as const;

export const TEXT_PLACEHOLDER =
  'Describe it in your own words. One or two sentences are enough, the assistant asks the rest.';
export const TEXT_HELP = 'English and Arabic both work. Do not paste secrets or customer data.';

export function HowItWorks() {
  return (
    <Card as="aside" aria-label="How it works" header={<Text variant="md">How it works</Text>}>
      <ol className={styles.steps}>
        <li>
          <span className={styles.stepNo}>1</span>
          <span>You describe the need in your own words.</span>
        </li>
        <li>
          <span className={styles.stepNo}>2</span>
          <span>The assistant asks the questions the team will ask later, usually four to eight.</span>
        </li>
        <li>
          <span className={styles.stepNo}>3</span>
          <span>
            You confirm a description, a priority and a complexity. Nothing is submitted before you do.
          </span>
        </li>
      </ol>
      <p className={styles.note}>
        Everyone signed in can read a submitted request. Administrators decide its status.
      </p>
    </Card>
  );
}

const noop = () => undefined;

export function NewFeedbackSkeleton() {
  const [params] = useSearchParams();
  const product = params.get('subject') === 'product';
  return (
    <SkeletonFrame label="Loading new feedback" className={`${constrained} ${styles.page}`}>
      <PageHeader title="New feedback" description={NEW_FEEDBACK_DESCRIPTION} />
      <div className={styles.split} {...INERT}>
        <Card
          as="section"
          aria-label="New feedback"
          footer={
            <div className={styles.formFoot}>
              <span className={styles.visibility}>
                <Icon name="eye" size={14} /> Visible to everyone signed in
              </span>
              <span className={styles.footActions}>
                <Button variant="neutral" isDisabled>
                  Cancel
                </Button>
                <Button variant="primary" isDisabled>
                  Start conversation
                </Button>
              </span>
            </div>
          }
        >
          <div className={styles.formBody}>
            <RadioGroup
              label="What is this about?"
              value={product ? 'product' : 'platform'}
              onChange={noop}
              options={SUBJECT_OPTIONS}
            />
            {product ? (
              <div className={styles.target}>
                <Select label="Project" isRequired items={[]} value={null} onChange={noop} />
                <div className={styles.targetPick}>
                  <SegmentedControl
                    label="Point at"
                    value="none"
                    onChange={noop}
                    options={[...TARGET_KIND_OPTIONS]}
                  />
                </div>
              </div>
            ) : null}
            <Textarea
              label="What do you need?"
              rows={5}
              value=""
              placeholder={TEXT_PLACEHOLDER}
              help={TEXT_HELP}
            />
          </div>
        </Card>
        <HowItWorks />
      </div>
    </SkeletonFrame>
  );
}

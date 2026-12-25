import type { ReactNode } from 'react';
import { BarButton, LaunchBar } from '@/features/experiments/launch/review/LaunchBar';
import bar from '@/features/experiments/launch/review/launchBar.module.css';
import styles from '@/features/performance/components/new/newRun.module.css';
import { Card, CardTitle, Stepper } from '@/ui';

export const steps = [
  {
    id: 'environment',
    label: 'Environment',
    about: 'Where the questions are asked. Save sign-in tokens on the Environments page.',
  },
  {
    id: 'questions',
    label: 'Questions',
    about:
      'Pick a saved dataset, upload a file or write questions here. New questions are saved as a dataset.',
  },
  {
    id: 'judge',
    label: 'Judge',
    about:
      'The judge looks at each chart picture and answers four questions about it. Choose the model order in Settings.',
  },
  { id: 'review', label: 'Review and start', about: 'Check the plan before starting the run.' },
];

export function WizardFrame({
  step,
  go,
  onCancel,
  onStart,
  blocked,
  busy,
  facts,
  children,
}: {
  step: number;
  go: (step: number) => void;
  onCancel: () => void;
  onStart: () => void;
  blocked?: string;
  busy?: boolean;
  facts: ReactNode;
  children: ReactNode;
}) {
  const current = steps[step]!;
  const review = step === 3;
  return (
    <>
      <Stepper
        aria-label="New run steps"
        steps={steps}
        current={current.id}
        onSelect={(id) => go(steps.findIndex((s) => s.id === id))}
      />
      <div className={styles.wizard} data-wide={review ? '' : undefined}>
        <Card
          as="section"
          aria-label={current.label}
          header={
            <CardTitle title={step === 2 ? 'Asks and judge' : current.label} description={current.about} />
          }
        >
          {children}
        </Card>
        {review ? null : (
          <Card as="aside" header={<CardTitle title="Your run so far" />}>
            {facts}
          </Card>
        )}
      </div>
      <LaunchBar>
        <div className={bar.start}>
          {!review && (
            <BarButton part="bar-skip" aria-label="Skip to review" onPress={() => go(3)}>
              Skip<span className={bar.long}> to review</span>
            </BarButton>
          )}
          <BarButton part="bar-cancel" isDisabled={busy} onPress={onCancel}>
            Cancel
          </BarButton>
        </div>
        <div className={bar.status}>Step {step + 1} of 4</div>
        <div className={bar.end}>
          <BarButton part="bar-back" isDisabled={!step || busy} onPress={() => go(step - 1)}>
            Back
          </BarButton>
          {review ? (
            <BarButton
              part="bar-continue"
              className={bar.primary}
              variant="primary"
              isDisabled={!!blocked}
              disabledReason={blocked}
              loading={busy}
              onPress={onStart}
            >
              Start run
            </BarButton>
          ) : (
            <BarButton
              part="bar-continue"
              variant="primary"
              className={bar.primary}
              onPress={() => go(step + 1)}
            >
              Continue
            </BarButton>
          )}
        </div>
      </LaunchBar>
    </>
  );
}

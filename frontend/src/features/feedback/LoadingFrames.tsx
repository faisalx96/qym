import { useContext, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChecklistItem, FeedbackList, FeedbackRow } from '@/api/feedback';
import { Callout } from '@/features/experiments/launch/components/Callout';
import { AuthContext } from '@/features/shell/AuthContext';
import { constrained } from '@/features/shell/layout';
import { readLastShape } from '@/features/shell/skeletons/lastShape';
import { INERT } from '@/features/shell/skeletons/parts';
import {
  Bone,
  Button,
  Card,
  Eyebrow,
  PageHeader,
  Skeleton,
  SkeletonFrame,
  TabPanel,
  Tabs,
  Tag,
  Text,
  Timeline,
  UserName,
} from '@/ui';
import { COMPLEXITY_LEVEL, LevelTag, PRIORITY_LEVEL, StatusBadge, cap } from './badges';
import { ChecklistRail } from './ChecklistRail';
import { headerDate } from './format';
import { TriageSkeleton } from './TriageSkeleton';
import styles from './feedback.module.css';

/** The six rows of the loaded rail with nothing known yet: the same markup, so the same height at every width. */
const RAIL: ChecklistItem[] = (
  [
    ['business_need', 'Business need'],
    ['affected', 'Who is affected, how often'],
    ['workaround', 'Current workaround'],
    ['outcome', 'Expected outcome'],
    ['urgency', 'Deadline or urgency'],
    ['scope', 'Scope boundaries'],
  ] as const
).map(([key, label]) => ({ key, label, state: 'open', value: '' }));

/**
 * Loading frames at the loaded layout (QE-125, DESIGN_LANGUAGE section 7): the same header lines, the same
 * chat card (its height is CSS, not content) and the same sections as the loaded page, so nothing moves
 * when the data arrives.
 */
export function ChatLoadingFrame() {
  return (
    <div className={`${constrained} ${styles.page}`} aria-busy="true" data-testid="chat-loading">
      <PageHeader
        title="New feedback"
        description="Answer the assistant’s questions. Nothing is submitted until you confirm a proposal."
        meta={[
          <Tag key="s" kind="data">
            Platform
          </Tag>,
          'Draft, only you can see it',
          'Deleted after 30 days without a submit',
        ]}
        actions={
          <Button variant="danger" size="md" isDisabled>
            Discard draft
          </Button>
        }
      />
      <div className={styles.split} data-chat-split>
        <div className={styles.stackCol}>
          <Card as="section" flush fill aria-label="Loading conversation" className={styles.chatCard}>
            <div className={styles.chatHead}>
              <Text variant="md">Conversation</Text>
            </div>
            <Skeleton kind="rows" rows={3} rowHeight={56} label="Loading conversation" />
          </Card>
        </div>
        <ChecklistRail items={RAIL} />
      </div>
    </div>
  );
}

/** The request's row from a cached list page (the list links here), so the header can draw its real lines. */
function useCachedRow(ref: string): FeedbackRow | undefined {
  const qc = useQueryClient();
  const want = ref.toUpperCase();
  for (const [, list] of qc.getQueriesData<FeedbackList>({ queryKey: ['feedback', 'list'] })) {
    if (!list) continue;
    for (const row of [...list.items, ...Object.values(list.children).flat()])
      if (row.ref.toUpperCase() === want) return row;
  }
  return undefined;
}

/** One request section (Eyebrow and text) with bone lines. */
function SectionBones({ label, lines = 1 }: { label: ReactNode; lines?: number }) {
  return (
    <section>
      <Eyebrow>{label}</Eyebrow>
      <p className={styles.boneText}>
        {Array.from({ length: lines }, (_, i) => (
          <span key={i}>
            <Bone w={i === lines - 1 && lines > 1 ? '60%' : '90%'} />
          </span>
        ))}
      </p>
    </section>
  );
}

export function RequestLoadingFrame({ refId }: { refId: string }) {
  const row = useCachedRow(refId);
  const auth = useContext(AuthContext);
  const isAdmin = auth?.isAdmin ?? readLastShape()?.admin ?? false;
  const priority = row?.priority ? cap(row.priority) : null;
  return (
    <div
      className={`${constrained} ${styles.page}`}
      aria-busy="true"
      data-testid="request-loading"
      {...INERT}
    >
      <PageHeader
        title={row ? row.title : <Bone w="24ch" />}
        description={row ? row.summary : <Bone w="48ch" />}
        meta={
          row
            ? [
                <Tag key="id" kind="data">
                  {row.ref}
                </Tag>,
                <StatusBadge key="st" status={row.status} />,
                row.subject !== 'product' ? (
                  'qym itself'
                ) : row.project ? (
                  <Tag key="pj" kind="data">
                    {row.project.slug}
                  </Tag>
                ) : (
                  'A product'
                ),
                ...(row.priority
                  ? [
                      <LevelTag
                        key="pr"
                        label="Priority"
                        value={cap(row.priority)}
                        level={PRIORITY_LEVEL[row.priority]}
                      />,
                    ]
                  : []),
                ...(row.complexity
                  ? [
                      <LevelTag
                        key="cx"
                        label="Complexity"
                        value={row.complexity}
                        level={COMPLEXITY_LEVEL[row.complexity]}
                      />,
                    ]
                  : []),
                <UserName key="by" id={row.submitter.id} name={row.submitter.name} />,
                headerDate(row.confirmed_at ?? row.created_at),
              ]
            : [
                <Bone key="id" w="7ch" />,
                <Bone key="st" w="9ch" />,
                <Bone key="tg" w="14ch" />,
                <Bone key="by" w="20ch" />,
                <Bone key="pr" w="12ch" />,
                <Bone key="cx" w="12ch" />,
              ]
        }
      />
      {/* A declined or duplicate request has a callout above the tabs: reserve it when the cached row says so. */}
      {row?.status === 'declined' ? (
        <Callout tone="error" title={<Bone w="28ch" />}>
          <Bone w="48ch" />
        </Callout>
      ) : row?.duplicate_of ? (
        <Callout tone="warning" title={`Marked as a duplicate of ${row.duplicate_of}`}>
          <Bone w="60ch" />
        </Callout>
      ) : null}
      <Tabs
        label="Request sections"
        items={[
          { id: 'request', label: 'Request' },
          { id: 'conversation', label: 'Conversation' },
        ]}
        selected="request"
        onSelect={() => undefined}
      >
        <TabPanel id="request">
          <div className={styles.split} data-request-split>
            <div className={styles.stackCol}>
              <SkeletonFrame label="Loading request">
                <Card as="section" aria-label="Request details">
                  <div className={styles.sections}>
                    <SectionBones label="Description" lines={2} />
                    <SectionBones label="Business need" />
                    <SectionBones label="Justification" />
                    <div className={styles.pair}>
                      <SectionBones label={priority ? `Why ${priority}` : <Bone w="8ch" />} />
                      <SectionBones label={row?.complexity ? `Why ${row.complexity}` : <Bone w="8ch" />} />
                    </div>
                  </div>
                </Card>
              </SkeletonFrame>
              <Card as="section" aria-label="History" header={<Text variant="md">History</Text>}>
                <SkeletonFrame label="Loading history">
                  <Timeline
                    aria-label="Request history"
                    markAlign="start"
                    items={[{ key: 'a', time: <Bone w="10ch" />, icon: 'plus', title: <Bone w="18ch" /> }]}
                  />
                </SkeletonFrame>
              </Card>
            </div>
            <div className={styles.stackCol}>{isAdmin ? <TriageSkeleton /> : null}</div>
          </div>
        </TabPanel>
        <TabPanel id="conversation">{null}</TabPanel>
      </Tabs>
    </div>
  );
}

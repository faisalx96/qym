/** The triage panel while the request loads (a leaf of the route skeleton: no API or form code). */
import { SaveFooter } from '@/features/shell/settings/SettingsCard';
import { Button, Card, Select, SkeletonFrame, Tag, Text, Textarea } from '@/ui';
import { COMPLEXITY_ITEMS, NOT_DUPLICATE, PRIORITY_ITEMS, STATUS_ITEMS } from './fieldOptions';
import styles from './feedback.module.css';

const noop = () => undefined;

/** The panel while the request loads: the same card, fields and footer, with no values yet. */
export function TriageSkeleton() {
  return (
    <SkeletonFrame label="Loading triage">
      <Card
        as="section"
        aria-label="Triage"
        header={
          <div className={styles.railHead}>
            <Text variant="md">Triage</Text>
            <Tag kind="role">admin</Tag>
          </div>
        }
        footer={
          <SaveFooter
            dirty={false}
            saving={false}
            onSave={noop}
            secondary={
              <Button variant="neutral" isDisabled>
                Reset
              </Button>
            }
          />
        }
      >
        <div className={styles.triageBody}>
          <Select label="Status" items={STATUS_ITEMS} value={null} onChange={noop} />
          <div className={styles.pair}>
            <Select label="Priority" items={PRIORITY_ITEMS} value={null} onChange={noop} />
            <Select label="Complexity" items={COMPLEXITY_ITEMS} value={null} onChange={noop} />
          </div>
          <Select
            label="Duplicate of"
            items={[{ key: NOT_DUPLICATE, label: 'Not a duplicate' }]}
            value={NOT_DUPLICATE}
            onChange={noop}
          />
          <Textarea label="Note for the history" rows={3} value="" onChange={noop} />
        </div>
      </Card>
    </SkeletonFrame>
  );
}

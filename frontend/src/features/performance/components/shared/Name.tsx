import type { ComponentProps } from 'react';
import { UserName } from '@/ui';
import styles from './shared.module.css';

/** The outer box follows the column, while the inner text clips at its own logical end. */
export function Name({ text }: { text: string }) {
  return (
    <span className={styles.name} title={text}>
      <span dir="auto">{text}</span>
    </span>
  );
}

export function Person({ id, ...props }: ComponentProps<typeof UserName>) {
  return (
    <span className={styles.person} title={props.name ?? undefined}>
      <UserName id={id} {...props} className={styles.personValue} />
    </span>
  );
}

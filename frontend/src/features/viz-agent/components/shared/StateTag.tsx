import { StateTag as Tag } from '@/ui';
import type { State } from '../../types';
import { stateLabel, stateTone } from '../../results';

export function StateTag({ state }: { state: State }) {
  return <Tag tone={stateTone[state]}>{stateLabel[state]}</Tag>;
}

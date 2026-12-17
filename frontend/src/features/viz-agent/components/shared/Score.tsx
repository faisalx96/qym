import { ScoreValue } from '@/ui';

export function Score({ score }: { score: number | null }) {
  return score == null ? (
    <span>No score</span>
  ) : (
    <ScoreValue variant="plain" value={score / 100} direction="higher" text={score.toFixed(1)} />
  );
}

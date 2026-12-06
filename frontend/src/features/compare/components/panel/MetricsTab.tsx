/**
 * Per-run averages (r19): one table in the run page's By pass recipe, one row per run or pass (AveragesMatrix). The
 * trace statistics are their own section (TraceStats.tsx, `#compare-trace`).
 */
import { AveragesMatrix } from './AveragesMatrix';

export function MetricsTab() {
  return <AveragesMatrix />;
}

/**
 * Stress seed (measurement only), through the public ingest API of a running platform:
 *   - `huge`  a classic run with 5,000 items (60 traced, task and scorer errors, retries)
 *   - `big`   a classic run with 1,200 items
 *   - `wide`  the round-3 wide repeat run (10 passes x 24 metrics)
 *   - 600 runs x 24 metric columns (6 items each; every 8th run has 4 passes), 5 tasks, 3 models
 * Usage: node --experimental-strip-types seed.mts http://127.0.0.1:8997 stress out.json
 */
import { writeFileSync } from 'node:fs';
import {
  EventStream,
  createApiKey,
  createRun,
  ensureProject,
  seedClassicRun,
  seedWideRepeatRun,
} from '../../../../../frontend/e2e/run-detail/seed.ts';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:8997';
const slug = process.argv[3] ?? 'stress';
const out = process.argv[4] ?? 'seed.json';
const RUNS = Number(process.env.STRESS_RUNS ?? 600);
const client = { baseUrl };
// The SQLite dev database answers 500 ("database is locked") while the platform's own workers write.
// Event ingestion deduplicates by event_id, so a retried batch is safe.
const rawFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  for (let attempt = 0; ; attempt++) {
    const res = await rawFetch(input, init);
    if (res.status < 500 || attempt >= 8) return res;
    await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
  }
}) as typeof fetch;

const project = await ensureProject(client, 'Stress', slug);
const token = await createApiKey(client, project.id);
const t0 = Date.now();
const huge = await seedClassicRun(client, token, { items: 5000, traced: 60, taskErrors: 40, scorerErrors: 30, retries: 20, runName: 'huge-5000' });
console.log('huge', huge, Date.now() - t0, 'ms');
const big = await seedClassicRun(client, token, { items: 1200, traced: 5, runName: 'big-1200' });
const wide = await seedWideRepeatRun(client, token);

const METRICS = Array.from({ length: 24 }, (_, i) => `metric_${String(i + 1).padStart(2, '0')}`);
const specs = Object.fromEntries(
  METRICS.map((m, i) => [
    m,
    { score_type: 'percentage', direction: i % 5 === 4 ? 'minimize' : 'maximize', pass_threshold: 0.7, primary: i === 0, schema_version: 2 },
  ]),
);
const TASKS = ['text2sql', 'summarize', 'rag-qa', 'classify', 'agentic-tools'];
const MODELS = ['openai/gpt-4o', 'anthropic/claude-sonnet-4', 'qwen/qwen3.5-397b'];
const runs: string[] = [];
const ITEMS = 6;
const pending: Promise<void>[] = [];
for (let r = 0; r < RUNS; r++) {
  const samples = r % 8 === 0 ? 4 : 1;
  const name = `stress-${TASKS[r % 5]}-${String(r).padStart(4, '0')}`;
  const meta = { run_name: name, git_branch: r % 3 ? 'main' : 'feat/prompt-v2', git_commit: (r * 7919).toString(16).padStart(7, '0').slice(0, 7) };
  const runId = await createRun(client, token, {
    task: TASKS[r % 5],
    dataset: `set-${r % 4}`,
    model: MODELS[r % 3],
    metrics: METRICS,
    metric_specs: specs,
    run_metadata: meta,
    run_config: { samples, temperature: (r % 10) / 10 },
  });
  const s = new EventStream(client, token, runId, r + 1);
  const start = Date.UTC(2026, 8, 1) + r * 1_800_000;
  s.push('run_started', {
    task: TASKS[r % 5],
    dataset: `set-${r % 4}`,
    model: MODELS[r % 3],
    metrics: METRICS,
    metric_specs: specs,
    total_items: ITEMS,
    started_at: new Date(start).toISOString(),
    run_metadata: meta,
    run_config: { samples },
  });
  for (let p = 1; p <= samples; p++)
    for (let i = 0; i < ITEMS; i++) {
      const id = `i${i}`;
      const base = { item_id: id, index: i, pass_number: p };
      s.push('item_started', { ...base, input: `question ${i} for ${name}`, expected: 'a' });
      for (const [k, m] of METRICS.entries())
        s.push('metric_scored', {
          item_id: id,
          pass_number: p,
          metric_name: m,
          score_numeric: ((r * 7 + i * 13 + k * 17 + p) % 100) / 100,
          meta: {},
        });
      s.push('item_completed', { ...base, output: 'a', latency_ms: 400 + ((r * 31 + i * 50) % 3000) });
    }
  const status = r % 23 === 5 ? 'FAILED' : 'COMPLETED';
  s.push('run_completed', { ended_at: new Date(start + 90_000).toISOString(), final_status: status, summary: { total_items: ITEMS } });
  pending.push(s.flush());
  if (pending.length >= 4) await Promise.all(pending.splice(0));
  runs.push(runId);
  if (r % 100 === 0) console.log('runs', r, Date.now() - t0, 'ms');
}
await Promise.all(pending);
writeFileSync(out, JSON.stringify({ slug, huge, big, wide, runs, metrics: METRICS }, null, 2));
console.log('seeded', { slug, huge, big, wide, runs: runs.length, ms: Date.now() - t0 });

export interface Spec {
  name: string;
  version_id: string;
  task: string;
  score: string;
  metrics: string[];
  variables: Record<string, string | number | boolean>;
}
export interface Sample {
  id: string;
  inputs: Record<string, unknown>;
  expected: unknown;
}
export interface Issue {
  used?: string[];
  error?: string;
  line: number;
}
export interface Checks {
  task: Issue;
  score: Issue;
  unused: string[];
}
export interface Job {
  id: string;
  kind: string;
  status: string;
  position: number;
  name: string;
  run_id: string | null;
  result: {
    output?: unknown;
    metadata?: object;
    scores?: Record<string, number>;
    score_metadata?: object;
    error?: string;
    errors?: number;
    logs?: string;
    events?: { event: string; data: string }[];
    latency_ms?: number;
  };
}
export interface Revision {
  id: string;
  published: boolean;
  spec: Spec;
}
export interface Catalog {
  manager: boolean;
  enabled: boolean;
  versions: { id: string; label: string; count: number }[];
  revisions: { id: string; published: boolean; name: string; created: string }[];
  jobs: Job[];
}
export const metrics = [
  ['exact', 'Exact match', 'Compares the full output with the reference.'],
  ['contains', 'Contains reference', 'Checks for the reference text, ignoring case.'],
  ['token_f1', 'Token F1', 'Measures word overlap for short answers.'],
  ['custom', 'Custom Python', 'Use score.py to check citations, traces or domain rules.'],
] as const;
export const print = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
export function parseLike(raw: string, example: unknown) {
  if (typeof example === 'string') return raw;
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== typeof example ||
    Array.isArray(parsed) !== Array.isArray(example) ||
    (parsed === null) !== (example === null)
  )
    throw new Error('Match the type of each dataset field.');
  return parsed;
}
export function starter(fields: string[], stream = false) {
  const question = fields.includes('question') ? 'question' : (fields[0] ?? 'item');
  const signature = [...fields, 'config'].join(', ');
  if (!stream)
    return `def task(${signature}):
    # Replace this return value with your product call.
    return str(${question}).strip()
`;
  return `import json
import httpx


async def task(${signature}):
    query = " ".join(str(${question}).split())
    payload = {"query": query, "model": config["model"]}
    parts, sources = [], []

    async with httpx.AsyncClient(timeout=45) as client:
        async with client.stream(
            "POST", "https://product.example.invalid/answer",
            json=payload,
        ) as response:
            response.raise_for_status()
            async for event in sse(response):
                if event.event == "done":
                    break
                data = json.loads(event.data)
                if event.event == "delta":
                    parts.append(data["text"])
                elif event.event == "source":
                    sources.append(data["id"])
            else:
                raise ValueError("Incomplete answer stream")

    return {
        "output": "".join(parts).strip(),
        "metadata": {"sources": sources},
    }
`;
}
export const defaultScore = `def score(output, expected, metadata):
    answer = str(output).strip().casefold()
    reference = str(expected).strip().casefold()
    return float(answer == reference)
`;
export function emptySpec(version_id: string): Spec {
  return {
    version_id,
    name: 'New evaluation',
    task: '',
    score: defaultScore,
    metrics: ['exact'],
    variables: { model: 'default', rerank: false },
  };
}

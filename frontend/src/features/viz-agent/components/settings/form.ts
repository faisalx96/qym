import { chartHref, chartThemeLabel } from '../../results';
import type { SettingsValues } from '../../types';

export const titles = {
  judge: 'Judge',
  instructions: 'What the judge is asked',
  scoring: 'Scoring',
  drawing: 'Drawing limits',
  chart_types: 'Chart types',
  answers: 'Reading the answers',
  asking: 'Asking',
  links: 'Links',
} satisfies Record<keyof SettingsValues, string>;
export type Section = keyof SettingsValues;
export const sections = Object.keys(titles) as Section[];

type Rule = [label: string, help: string, min?: number, max?: number, decimal?: boolean];
export const fields = {
  judge: {
    parallel: ['Readings at a time', 'How many pictures the judge can read at once.', 1, 64],
    timeout_s: ['Time limit per reading (seconds)', 'Stop waiting after this many seconds.', 1, 3600],
    max_tokens: ['Answer limit (tokens)', 'The longest answer the judge can give.', 1, 262144],
    retries: ['Retries after an error', 'How many more requests to make if one fails.', 0, 10],
    sample_rows: ['Data rows shown', 'How many rows the judge can see with each picture.', 1, 1000],
    uncertain_spread: ['Uncertainty threshold', 'Flag readings that differ by this many points.'],
  },
  weights: {
    answers: ['Answers the question', 'Points for showing what was asked.'],
    type: ['Chart type', 'Points for choosing a suitable chart.'],
    numbers: ['Numbers match', 'Points for matching the source data.'],
    clear: ['Easy to read', 'Points for a clear picture.'],
    title: ['Title', 'Points for a useful title.'],
  },
  code_weights: {
    type: ['Chart type', 'Points for matching the question’s type lists.'],
    numbers: ['Numbers match', 'Points for matching the source data.'],
    drawing: ['Drawing', 'Points for drawing the chart without errors.'],
    text: ['Text', 'Points for the text on the chart.'],
  },
  scoring: {
    good_min: ['Lowest passing score', 'A check below this score fails.'],
    better_by: ['Difference needed to win', 'The score gap must be greater than this many points.'],
    serious_drawing_below: ['Serious drawing problem', 'Drawing scores below this limit affect readability.'],
    clear_cap: ['Readability limit', 'Highest readability score with a serious drawing problem.'],
  },
  drawing: {
    width: [
      'Picture width (px)',
      'The Insightor chat column is 736 px wide. Change it only to test another size.',
      100,
      4096,
    ],
    scale: ['Picture scale', 'Multiply the picture dimensions by this number.', 0.5, 4, true],
    tiny_text_px: ['Small text (px)', 'Flag text smaller than this size.', 1, 100],
    map_min_area_px2: ['Smallest map place (px²)', 'A smaller place is hard to see.', 0, 1000000],
    map_name_limit: ['Map name limit', 'How many place names the map check considers.', 0, 1000],
    shortened_weight: [
      'Cost of a shortened label',
      'How much a shortened label counts compared with a cut label.',
    ],
    shortened_cap: ['Limit for shortened labels', 'Most points lost for shortened labels.'],
  },
  list_scores: {
    best: ['Best type', 'Score for a preferred type.'],
    acceptable: ['Acceptable type', 'Score for another allowed type.'],
    unlisted: ['Unlisted type', 'Score for a type on none of the lists.'],
    never: ['Ruled out type', 'Score for a type the question rules out.'],
  },
  asking: {
    parallel: ['Questions at a time', 'How many questions to send at once.', 1, 64],
    timeout_s: ['Time limit per answer (seconds)', 'How long to wait for an answer.', 1, 3600],
    pause_s: ['Pause (seconds)', 'How long to wait between questions.', 0, 3600, true],
  },
} satisfies Record<string, Record<string, Rule>>;
export type Group = keyof typeof fields;

export type Form = {
  values: SettingsValues;
  // Keep partial decimal input and unparsed JSON across section toggles.
  numbers: Record<string, string>;
  contract: string | null;
};

export function formOf(values: SettingsValues): Form {
  return {
    values,
    numbers: {},
    contract: values.answers.contract === null ? null : JSON.stringify(values.answers.contract, null, 2),
  };
}

function groups(values: SettingsValues) {
  return {
    judge: values.judge,
    asking: values.asking,
    drawing: values.drawing,
    scoring: values.scoring,
    weights: values.scoring.weights,
    code_weights: values.scoring.code_weights,
    list_scores: values.chart_types.list_scores,
  };
}
export function inputValue(form: Form, group: Group, key: string): string {
  return form.numbers[`${group}.${key}`] ?? String(Reflect.get(groups(form.values)[group], key));
}

export function numberError(raw: string, [, , min = 0, max = 100, decimal = false]: Rule) {
  const value = Number(raw);
  if (!/^\d*\.?\d+$/.test(raw) || value < min || value > max || (!decimal && !Number.isInteger(value)))
    return `Enter a ${decimal ? 'number' : 'whole number'} from ${min} to ${max}.`;
}

export function total(weights: Record<string, number>) {
  return Object.values(weights).reduce((sum, n) => sum + n, 0);
}
export function validate(form: Form) {
  const values = structuredClone(form.values);
  values.drawing.theme ??= 'account';
  values.links ??= { langfuse_url: null };
  const targets = groups(values);
  const errors: Partial<Record<Section, string>> = {};
  for (const group of Object.keys(fields) as Group[]) {
    const section =
      group === 'weights' || group === 'code_weights'
        ? 'scoring'
        : group === 'list_scores'
          ? 'chart_types'
          : group;
    for (const [key, rule] of Object.entries(fields[group]) as [string, Rule][]) {
      const raw = inputValue(form, group, key);
      if (numberError(raw, rule)) {
        errors[section] = 'Check the marked numbers.';
        Reflect.set(targets[group], key, 0);
      } else Reflect.set(targets[group], key, Number(raw));
    }
  }
  if (total(targets.weights) !== 100 || total(targets.code_weights) !== 100)
    errors.scoring = 'Each set of weights must add up to 100.';
  const models = values.judge.models.map((name) => name.trim());
  if (models.length > 5 || models.some((name) => !name || name.length > 200))
    errors.judge = 'Enter up to 5 model names, each up to 200 characters.';
  const { same, names } = values.chart_types;
  const badType = (key: string) => !key.trim() || key.trim().length > 60;
  if (
    same.some((pair) => pair.some(badType)) ||
    names.some(
      ({ tool, raw, key }) =>
        !/^[a-z0-9_-]{1,40}$/.test(tool.trim()) || !raw.trim() || raw.trim().length > 100 || badType(key),
    )
  )
    errors.chart_types = 'Complete each pair and name. Check the tool keys.';
  const address = values.links.langfuse_url?.trim() ?? '';
  if (address && (address.length > 500 || !chartHref(address)))
    errors.links = 'Enter an HTTP or HTTPS address of up to 500 characters.';
  values.links.langfuse_url = address.replace(/\/+$/, '') || null;
  const text = values.instructions.text;
  if (text !== null && (!text.trim() || text.length > 100000))
    errors.instructions = 'Enter 1 to 100,000 characters.';
  if (form.contract === null) values.answers.contract = null;
  else {
    try {
      const parsed: unknown = JSON.parse(form.contract);
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object')
        errors.answers = 'Use a JSON object with named fields.';
      else values.answers.contract = parsed as Record<string, unknown>;
    } catch {
      errors.answers = 'Enter valid JSON. Check quotes, commas and braces.';
    }
  }
  return { values, errors };
}

export function summaries(v: SettingsValues): Record<Section, string> {
  const { judge, scoring, drawing, chart_types: types, asking } = v;
  const w = scoring.weights;
  return {
    judge: judge.models.length
      ? `${judge.models.length} model${judge.models.length === 1 ? '' : 's'}, first ${judge.models[0]} · ${judge.readings} reading${judge.readings === 1 ? '' : 's'} · ${judge.parallel} at a time · ${judge.timeout_s}s limit`
      : 'Add a model name',
    instructions:
      v.instructions.text === null
        ? 'Built-in instructions'
        : `Custom instructions · ${v.instructions.text.length} characters`,
    scoring: `Answers ${w.answers}, type ${w.type}, numbers ${w.numbers}, clarity ${w.clear}, title ${w.title} · better by over ${scoring.better_by} points`,
    links: v.links?.langfuse_url || 'No Langfuse link',
    drawing: `Text under ${drawing.tiny_text_px} px · map places under ${drawing.map_min_area_px2} px² · ${drawing.width} px wide, ${drawing.mode} · ${chartThemeLabel[drawing.theme ?? 'account']}`,
    chart_types: `${types.same.length} matching pair${types.same.length === 1 ? '' : 's'} · ${types.names.length} extra names · type lists ${types.use_lists ? 'on' : 'off'}`,
    answers: `${v.answers.contract === null ? 'Built-in' : 'Custom'} event and field names for answers`,
    asking: `Ask each question ${asking.asks === 1 ? 'once' : asking.asks + ' times'} · ${asking.parallel} at a time · ${asking.timeout_s}s limit · ${asking.pause_s}s pause`,
  };
}

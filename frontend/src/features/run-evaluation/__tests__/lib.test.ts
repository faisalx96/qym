import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/http';
import type { LaunchField, LaunchPreset } from '@/api/launchPresets';
import {
  draftProblem,
  draftToBody,
  emptyDraft,
  fieldErrors,
  formatMean,
  initialValues,
  isActive,
  parseOptions,
  passLine,
  passShare,
  presetToDraft,
  valuesPayload,
} from '../lib';

const fields: LaunchField[] = [
  { pointer: '/evaluator/config/samples', label: 'Passes', type: 'integer' },
  { pointer: '/env_overrides/strict', label: 'Strict', type: 'boolean' },
  { pointer: '/env_overrides/note', label: 'Note', type: 'text' },
  { pointer: '/env_overrides/tone', label: 'Tone', type: 'choice', options: ['short', 'long'] },
];

describe('run form values', () => {
  it('starts from the server defaults and an empty value of each type', () => {
    expect(initialValues(fields, { '/evaluator/config/samples': 3 })).toEqual({
      '/evaluator/config/samples': 3,
      '/env_overrides/strict': false,
      '/env_overrides/note': null,
      '/env_overrides/tone': null,
    });
  });

  it('sends only the preset fields that have a value, numbers as numbers', () => {
    const payload = valuesPayload(fields, {
      '/evaluator/config/samples': '4',
      '/env_overrides/strict': true,
      '/env_overrides/note': '   ',
      '/env_overrides/tone': null,
      '/evaluator/model': 'not a field',
    });
    expect(payload).toEqual({ '/evaluator/config/samples': 4, '/env_overrides/strict': true });
  });

  it('puts each refusal under its field and keeps the others apart', () => {
    const error = new ApiError(422, 'refused', {
      body: {
        detail: {
          message: 'Some values are not valid. Fix them and run again.',
          errors: [
            { pointer: '/evaluator/config/samples', label: 'Passes', message: 'Must be 10 or less.' },
            { pointer: null, label: null, message: 'The preset needs a model.' },
          ],
        },
      },
    });
    expect(fieldErrors(error)).toEqual({
      byField: { '/evaluator/config/samples': 'Must be 10 or less.' },
      other: ['The preset needs a model.'],
    });
  });
});

describe('launch words', () => {
  it('treats waiting and running launches as active', () => {
    expect(isActive({ phase: 'queued' })).toBe(true);
    expect(isActive({ phase: 'running' })).toBe(true);
    expect(isActive({ phase: 'done' })).toBe(false);
    expect(isActive({ phase: 'failed' })).toBe(false);
  });

  it('writes averages and pass counts for people', () => {
    expect(formatMean(0.83333)).toBe('0.83');
    expect(formatMean(1)).toBe('1');
    expect(formatMean(null)).toBe('No score');
    expect(passLine({ passed: 2, scored: 3 })).toBe('2 of 3 passed');
    expect(passLine({ passed: 0, scored: 0 })).toBe('No items scored');
    expect(passShare({ passed: 2, scored: 4 })).toBe(0.5);
    expect(passShare({ passed: 0, scored: 0 })).toBe(0);
  });
});

describe('the manager editor', () => {
  it('parses choices, numbers when every choice is one', () => {
    expect(parseOptions('short\nlong, medium')).toEqual(['short', 'long', 'medium']);
    expect(parseOptions('1\n2\n3')).toEqual([1, 2, 3]);
    expect(parseOptions('  ')).toEqual([]);
  });

  it('turns a draft into the request body', () => {
    const draft = {
      ...emptyDraft(),
      name: ' Support check ',
      environmentId: 'env1',
      configPresetId: 'cp1',
      configPresetVersion: '2',
      maxConcurrency: '4',
      fields: [
        {
          pointer: '/env_overrides/tone',
          label: 'Tone',
          help: '',
          type: 'choice' as const,
          options: 'short\nlong',
          default: 'long',
        },
        {
          pointer: '/evaluator/config/samples',
          label: 'Passes',
          help: '',
          type: 'integer' as const,
          options: '',
          default: '3',
        },
        { pointer: '', label: '', help: '', type: 'text' as const, options: '', default: '' },
      ],
      metrics: [
        { name: 'correctness', label: 'Correct answers', threshold: '0.8' },
        { name: '', label: '', threshold: '' },
      ],
    };
    expect(draftToBody(draft)).toEqual({
      name: 'Support check',
      description: '',
      environment_id: 'env1',
      config_preset_id: 'cp1',
      config_preset_version: 2,
      dataset: null,
      dataset_version: null,
      max_concurrency: 4,
      fields: [
        {
          pointer: '/env_overrides/tone',
          label: 'Tone',
          help: '',
          type: 'choice',
          options: ['short', 'long'],
          default: 'long',
        },
        { pointer: '/evaluator/config/samples', label: 'Passes', help: '', type: 'integer', default: 3 },
      ],
      summary_metrics: [{ name: 'correctness', label: 'Correct answers', pass_threshold: 0.8 }],
      enabled: true,
    });
  });

  it('says what blocks a save', () => {
    expect(draftProblem(emptyDraft())).toBe('Give the evaluation a name.');
    const base = { ...emptyDraft(), name: 'x', environmentId: 'e', configPresetId: 'c' };
    expect(draftProblem(base)).toBeNull();
    expect(draftProblem({ ...base, maxConcurrency: '0' })).toBe(
      'The call limit must be a whole number of 1 or more.',
    );
    expect(
      draftProblem({
        ...base,
        fields: [
          { pointer: '/env_overrides/a', label: '', help: '', type: 'text', options: '', default: '' },
        ],
      }),
    ).toBe('Setting 1 needs a label.');
    expect(
      draftProblem({
        ...base,
        fields: [
          { pointer: '/env_overrides/a', label: 'A', help: '', type: 'choice', options: '', default: '' },
        ],
      }),
    ).toBe('Setting 1 needs at least 1 choice.');
  });

  it('round-trips a saved preset', () => {
    const preset: LaunchPreset = {
      id: 'lp1',
      name: 'Support check',
      description: 'Checks answers.',
      enabled: false,
      environment_id: 'env1',
      environment_name: 'Support',
      dataset: 'support-set',
      dataset_version: null,
      fields: [{ pointer: '/env_overrides/strict', label: 'Strict', type: 'boolean', default: true }],
      summary_metrics: [{ name: 'correctness', label: 'Correct answers' }],
      updated_at: '2026-12-16T10:00:00Z',
      config_preset_id: 'cp1',
      config_preset_version: null,
      max_concurrency: 4,
    };
    const body = draftToBody(presetToDraft(preset));
    expect(body.fields).toEqual([
      { pointer: '/env_overrides/strict', label: 'Strict', help: '', type: 'boolean', default: true },
    ]);
    expect(body).toMatchObject({
      config_preset_version: null,
      dataset: 'support-set',
      max_concurrency: 4,
      enabled: false,
    });
  });
});

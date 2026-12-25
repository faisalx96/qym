import { useState } from 'react';
import { Link } from 'react-router-dom';
import { projectPath } from '@/app/routes';
import { Name } from '@/features/performance/components/shared/Name';
import { useProjectContext } from '@/features/shell/ProjectContext';
import { ConnectionDialog } from '@/features/shell/settings/ConnectionForm';
import {
  Button,
  IconButton,
  InlineNotice,
  Row,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextField,
} from '@/ui';
import { fieldStyles } from '@/ui/Field';
import { chartThemeLabel } from '../../results';
import type { ChartTheme, SettingsPage, SettingsValues } from '../../types';
import { CountField, ModelStatus } from '../new/JudgeFields';
import { fields, inputValue, numberError, total, type Form, type Group, type Section } from './form';
import styles from './settings.module.css';

type Props = {
  slug: string;
  page: SettingsPage;
  form: Form;
  values: SettingsValues;
  disabled: boolean;
  onChange: (form: Form) => void;
};

function NumericFields({
  group,
  form,
  disabled,
  onChange,
}: Pick<Props, 'form' | 'disabled' | 'onChange'> & { group: Group }) {
  return (
    <div className={styles.grid}>
      {Object.entries(fields[group]).map(([key, rule]) => {
        const raw = inputValue(form, group, key);
        return (
          <TextField
            key={key}
            className={styles.numberField}
            label={rule[0]}
            help={rule[1]}
            inputMode={rule[4] ? 'decimal' : 'numeric'}
            value={raw}
            isReadOnly={disabled}
            errorMessage={numberError(raw, rule)}
            onChange={(text) =>
              onChange({ ...form, numbers: { ...form.numbers, [`${group}.${key}`]: text } })
            }
          />
        );
      })}
    </div>
  );
}

function Judge({ page, slug, disabled, form, onChange }: Props) {
  const { canManage, readOnly } = useProjectContext();
  const [editing, setEditing] = useState<string | null>(null);
  const canEdit = canManage && !readOnly && !disabled;
  const judge = form.values.judge;
  const models = judge.models;
  const patch = (changes: Partial<SettingsValues['judge']>) =>
    onChange({ ...form, values: { ...form.values, judge: { ...judge, ...changes } } });
  function move(index: number, delta: number) {
    const next = models.slice();
    next.splice(index + delta, 0, ...next.splice(index, 1));
    patch({ models: next });
  }
  const connection = page.connections.find((c) => c.id === judge.connection_id);
  return (
    <Stack>
      <Select
        label="Judge connection"
        renderValue={(item) => <Name text={item.label} />}
        renderItem={(item) => <Name text={item.label} />}
        value={judge.connection_id ?? 'none'}
        isDisabled={disabled}
        items={[
          { key: 'none', label: 'No connection' },
          ...page.connections.map((c) => ({ key: c.id, label: c.name })),
        ]}
        onChange={(key) => patch({ connection_id: key && key !== 'none' ? String(key) : null })}
        help={
          <>
            Choose a project connection to use the judge.{' '}
            <Link to={projectPath(slug, 'settings?tab=llm')}>Add a connection in Project settings</Link>
          </>
        }
      />
      {connection && (
        <Row gap="sm" wrap justify="space-between">
          <Stack gap="xs">
            <span className={fieldStyles.label}>Base URL</span>
            <Text mono dir="ltr">
              {connection.base_url || '—'}
            </Text>
          </Stack>
          {canEdit && (
            <Button type="button" onPress={() => setEditing(connection.id)}>
              Edit connection
            </Button>
          )}
        </Row>
      )}
      {canEdit && editing && <ConnectionDialog connectionId={editing} onClose={() => setEditing(null)} />}
      {!connection?.has_key || !connection.base_url ? (
        <InlineNotice tone="warning">
          Runs can only use the judge after a working connection is set.
        </InlineNotice>
      ) : null}
      <Stack gap="sm">
        <strong>Models, in order</strong>
        {models.map((model, index) => (
          <Row key={index} wrap gap="sm">
            <TextField
              className={styles.grow}
              label={`Model ${index + 1}`}
              value={model}
              isReadOnly={disabled}
              help={index ? 'Used if the earlier models fail.' : 'The first model to read a picture.'}
              onChange={(name) => patch({ models: models.map((m, i) => (i === index ? name : m)) })}
              errorMessage={
                !model.trim() || model.trim().length > 200 ? 'Enter a name up to 200 characters.' : undefined
              }
            />
            <ModelStatus model={page.worker.models.find((m) => m.name === model)} />
            {!disabled ? (
              <Row gap="xs">
                <IconButton
                  label={`Move model ${index + 1} up`}
                  icon="chevron-up"
                  isDisabled={index === 0}
                  onPress={() => move(index, -1)}
                />
                <IconButton
                  label={`Move model ${index + 1} down`}
                  icon="chevron-down"
                  isDisabled={index === models.length - 1}
                  onPress={() => move(index, 1)}
                />
                <IconButton
                  label={`Remove model ${index + 1}`}
                  icon="close"
                  closes={false}
                  onPress={() => patch({ models: models.filter((_, i) => i !== index) })}
                />
              </Row>
            ) : null}
          </Row>
        ))}
        {!disabled ? (
          <div>
            <Button
              onPress={() => patch({ models: [...models, ''] })}
              isDisabled={models.length >= 5}
              disabledReason="Use up to five models."
            >
              {models.length ? 'Add model' : 'Add a model name'}
            </Button>
          </div>
        ) : null}
      </Stack>
      <CountField
        label="Judge readings per chart"
        value={judge.readings}
        disabled={disabled}
        onChange={(readings) => patch({ readings })}
        help="The default for new runs. The middle answer counts."
      />
      <NumericFields group="judge" form={form} disabled={disabled} onChange={onChange} />
    </Stack>
  );
}

function BuiltInText({
  json,
  custom,
  builtIn,
  disabled,
  error,
  onChange,
}: {
  json: boolean;
  custom: string | null;
  builtIn: string | undefined;
  disabled: boolean;
  error?: string;
  onChange: (value: string | null) => void;
}) {
  const usingDefault = custom === null;
  return (
    <Stack>
      {usingDefault && builtIn == null ? (
        <InlineNotice tone="info">The built-in text will appear after the worker connects.</InlineNotice>
      ) : (
        <Textarea
          label={json ? 'Event and field names (JSON)' : 'Instructions for each chart'}
          value={custom ?? builtIn ?? ''}
          rows={12}
          mono={json}
          spellCheck={false}
          isReadOnly={disabled || usingDefault}
          errorMessage={error}
          onChange={onChange}
          help={
            json
              ? 'Use a JSON object. Change names only when the answer format changes.'
              : 'Keep the placeholders that the worker fills in for each question.'
          }
        />
      )}
      <Row wrap>
        {!disabled ? (
          usingDefault ? (
            <Button isDisabled={builtIn == null} onPress={() => onChange(builtIn ?? '')}>
              Change
            </Button>
          ) : (
            <Button onPress={() => onChange(null)}>Use the built-in text</Button>
          )
        ) : null}
        {json && !usingDefault && !error ? <span role="status">Valid JSON object.</span> : null}
      </Row>
    </Stack>
  );
}

function ChartTypes({ page, form, onChange, disabled }: Props) {
  const types = form.values.chart_types;
  const patch = (changes: Partial<SettingsValues['chart_types']>) =>
    onChange({ ...form, values: { ...form.values, chart_types: { ...types, ...changes } } });
  const { names, same } = types;
  return (
    <Stack>
      <strong>Types that count as the same</strong>
      {page.defaults?.chart_types?.length ? (
        <span className={styles.help}>
          Known names include {page.defaults.chart_types.map((type) => type.key).join(', ')}.
        </span>
      ) : null}
      {same.map((pair, i) => (
        <Row wrap key={i} gap="sm">
          {pair.map((name, j) => (
            <TextField
              key={j}
              className={styles.grow}
              label={`Pair ${i + 1}, type ${j + 1}`}
              value={name}
              isReadOnly={disabled}
              help="Use the common chart name, up to 60 characters."
              errorMessage={
                !name.trim() || name.trim().length > 60
                  ? 'Enter a chart name up to 60 characters.'
                  : undefined
              }
              onChange={(value) => {
                const next = same.slice();
                next[i] = j === 0 ? [value, pair[1]] : [pair[0], value];
                patch({ same: next });
              }}
            />
          ))}
          {!disabled ? (
            <IconButton
              icon="close"
              closes={false}
              label={`Remove pair ${i + 1}`}
              onPress={() => patch({ same: same.filter((_, n) => n !== i) })}
            />
          ) : null}
        </Row>
      ))}
      {!disabled ? (
        <div>
          <Button isDisabled={same.length >= 500} onPress={() => patch({ same: [...same, ['', '']] })}>
            Add pair
          </Button>
        </div>
      ) : null}
      <strong>Extra chart names</strong>
      {names.map((name, i) => (
        <Row wrap gap="sm" key={i}>
          {(['tool', 'raw', 'key'] as const).map((key) => (
            <TextField
              key={key}
              className={styles.grow}
              label={`${{ tool: 'Tool', raw: 'Name in the answer', key: 'Common name' }[key]} ${i + 1}`}
              value={name[key]}
              isReadOnly={disabled}
              help={
                {
                  tool: 'Use 1 to 40 lowercase letters, digits, hyphens or underscores.',
                  raw: 'Use the tool’s spelling, up to 100 characters.',
                  key: 'Use the common chart name, up to 60 characters.',
                }[key]
              }
              errorMessage={
                key === 'tool'
                  ? !/^[a-z0-9_-]{1,40}$/.test(name.tool.trim())
                    ? 'Check the tool key.'
                    : undefined
                  : !name[key].trim() || name[key].trim().length > (key === 'key' ? 60 : 100)
                    ? 'Check the chart name.'
                    : undefined
              }
              onChange={(value) =>
                patch({ names: names.map((item, n) => (i === n ? { ...item, [key]: value } : item)) })
              }
            />
          ))}
          {!disabled ? (
            <IconButton
              icon="close"
              closes={false}
              label={`Remove name ${i + 1}`}
              onPress={() => patch({ names: names.filter((_, n) => i !== n) })}
            />
          ) : null}
        </Row>
      ))}
      {!disabled ? (
        <div>
          <Button
            isDisabled={names.length >= 1000}
            onPress={() => patch({ names: [...names, { tool: '', raw: '', key: '' }] })}
          >
            Add name
          </Button>
        </div>
      ) : null}
      <Stack gap="xs">
        <Switch
          isSelected={types.use_lists}
          isDisabled={disabled}
          onChange={(use_lists) => patch({ use_lists })}
        >
          Use the question’s chart type lists
        </Switch>
        <span className={styles.help}>Check the type against the lists only when the question has them.</span>
      </Stack>
      <NumericFields group="list_scores" form={form} disabled={disabled} onChange={onChange} />
    </Stack>
  );
}

export function SectionFields(props: Props & { section: Section; error?: string }) {
  const { form, values, page, onChange, disabled, error } = props;
  const update = (patch: Partial<SettingsValues>) =>
    onChange({ ...form, values: { ...form.values, ...patch } });
  const numbers = (group: Group) => (
    <NumericFields group={group} form={form} disabled={disabled} onChange={onChange} />
  );
  switch (props.section) {
    case 'judge':
      return <Judge {...props} />;
    case 'instructions':
      return (
        <BuiltInText
          json={false}
          disabled={disabled}
          error={error}
          custom={form.values.instructions.text}
          builtIn={page.defaults?.instructions}
          onChange={(text) => update({ instructions: { text } })}
        />
      );
    case 'answers':
      return (
        <BuiltInText
          json
          disabled={disabled}
          error={error}
          custom={form.contract}
          builtIn={page.defaults ? JSON.stringify(page.defaults.contract, null, 2) : undefined}
          onChange={(contract) => onChange({ ...form, contract })}
        />
      );
    case 'scoring':
      return (
        <Stack gap="lg">
          {(['weights', 'code_weights'] as const).map((group) => {
            const sum = total(values.scoring[group]);
            return (
              <Stack key={group} gap="sm">
                <strong>
                  {group === 'weights' ? 'Weights with the judge' : 'Weights without the judge'}
                </strong>
                {numbers(group)}
                <span role="status" className={sum === 100 ? styles.help : styles.invalid}>
                  Total {sum} of 100.{sum !== 100 ? ' The weights must add up to 100.' : ''}
                </span>
              </Stack>
            );
          })}
          <Stack gap="sm">
            <strong>Scoring rules</strong>
            {numbers('scoring')}
          </Stack>
        </Stack>
      );
    case 'drawing':
      return (
        <Stack>
          <Stack gap="xs" align="start">
            <strong>Picture theme</strong>
            <SegmentedControl
              label="Picture theme"
              value={values.drawing.mode}
              isDisabled={disabled}
              options={[
                { value: 'dark', label: 'Dark' },
                { value: 'light', label: 'Light' },
              ]}
              onChange={(mode) => update({ drawing: { ...values.drawing, mode } })}
            />
            <span className={styles.help}>The background used to draw the picture the judge sees.</span>
          </Stack>
          <Select
            label="Chart colours"
            value={values.drawing.theme ?? 'account'}
            isDisabled={disabled}
            items={Object.entries(chartThemeLabel).map(([key, label]) => ({ key, label }))}
            onChange={(theme) => {
              if (theme != null) update({ drawing: { ...values.drawing, theme: theme as ChartTheme } });
            }}
            help="Uses the chart colours saved in the Insightor account the worker signs in with. Recorded answers use the Insightor default."
          />
          {numbers('drawing')}
        </Stack>
      );
    case 'chart_types':
      return <ChartTypes {...props} />;
    case 'links':
      return (
        <TextField
          label="Langfuse address"
          help="Used to open each answer's trace. Leave empty to hide the link."
          inputMode="url"
          value={form.values.links?.langfuse_url ?? ''}
          isReadOnly={disabled}
          errorMessage={error}
          onChange={(address) => update({ links: { langfuse_url: address || null } })}
        />
      );
    case 'asking':
      return (
        <Stack>
          <CountField
            label="Ask each question"
            value={values.asking.asks}
            disabled={disabled}
            help="The default number of times to ask in a new chat run."
            onChange={(asks) => update({ asking: { ...values.asking, asks } })}
          />
          {numbers('asking')}
        </Stack>
      );
  }
}

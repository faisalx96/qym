import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { uploadDataset } from '@/api/datasets';
import { performanceKeys } from '@/api/performance';
import { vizKeys } from '@/api/vizAgent';
import { Checks } from '@/features/performance/components/new/parts';
import { Name } from '@/features/performance/components/shared/Name';
import styles from '@/features/performance/components/new/newRun.module.css';
import {
  datasetNameFromFile,
  decodeUploadBytes,
  describeStructure,
  firstValue,
  isUploadError,
  readQuestionFile,
  UPLOAD_ACCEPT,
  UPLOAD_MAX_BYTES,
  type UploadData,
} from '@/features/performance/lib/upload';
import { ApiError } from '@/lib/http';
import { textDirAttrs } from '@/lib/text';
import { Button, Dialog, InlineNotice, Pagination, Row, Select, Stack, Switch, TextField } from '@/ui';
import type { Setup } from '../../types';
import {
  columns,
  LIMIT,
  matchColumns,
  pastedQuestions,
  questionItems,
  type Mapping,
  type Written,
} from './questions';
import { questionCount } from './run';
import local from './new.module.css';

const blank: Written = { question: '', chart_asked: '' };
const pageSize = 8;

function WrittenQuestions({ rows, onChange }: { rows: Written[]; onChange: (rows: Written[]) => void }) {
  const [page, setPage] = useState(1);
  const current = Math.min(page, Math.ceil(rows.length / pageSize));
  const first = (current - 1) * pageSize;
  function replace(index: number, ...values: Written[]) {
    const next = rows.slice();
    next.splice(index, 1, ...values);
    onChange(next.length ? next : [blank]);
  }
  return (
    <Stack gap="sm">
      <span>Paste one question per line in a question cell. A second column can hold the chart type.</span>
      <div role="table" aria-label="Written questions" className={local.table}>
        <div role="row" className={local.line}>
          <div role="columnheader">
            <strong>Question</strong>
          </div>
          <div role="columnheader">
            <strong>Chart asked</strong>
          </div>
        </div>
        {rows.slice(first, first + pageSize).map((row, offset) => {
          const index = first + offset;
          return (
            <div role="row" key={index} className={local.line}>
              <div
                role="cell"
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text');
                  if (!/[\n\r\t]/.test(text)) return;
                  event.preventDefault();
                  const pasted = pastedQuestions(text);
                  if (pasted.length) replace(index, ...pasted);
                }}
              >
                <span className={local.mobileLabel}>Question {index + 1}</span>
                <TextField
                  label={`Question ${index + 1}`}
                  hideLabel
                  value={row.question}
                  onChange={(question) => replace(index, { ...row, question })}
                />
              </div>
              <div role="cell">
                <span className={local.mobileLabel}>Chart asked</span>
                <TextField
                  label={`Chart asked ${index + 1}`}
                  hideLabel
                  value={row.chart_asked}
                  onChange={(chart_asked) => replace(index, { ...row, chart_asked })}
                />
              </div>
              <div role="cell">
                <Button variant="text" aria-label={`Remove row ${index + 1}`} onPress={() => replace(index)}>
                  Remove
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {rows.length > pageSize ? (
        <Pagination
          total={rows.length}
          page={current}
          pageSize={pageSize}
          onPageChange={setPage}
          noun="rows"
        />
      ) : null}
      <Row>
        <Button
          onPress={() => {
            onChange([...rows, blank]);
            setPage(Math.ceil((rows.length + 1) / pageSize));
          }}
        >
          Add row
        </Button>
      </Row>
    </Stack>
  );
}

type Upload = { name: string; data: UploadData; map: Mapping };

function FileQuestions({ file, onChange }: { file: Upload | null; onChange: (file: Upload | null) => void }) {
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  async function choose(next?: File) {
    if (!next || reading) return;
    setError('');
    onChange(null);
    if (next.size > UPLOAD_MAX_BYTES) return setError('Choose a file up to 10 MB.');
    setReading(true);
    try {
      const bytes = await new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(next);
      });
      const data = readQuestionFile(next.name, decodeUploadBytes(bytes), { preferJsonLines: true });
      if (isUploadError(data)) setError(data.error);
      else onChange({ name: next.name, data, map: matchColumns(data) });
    } catch {
      setError('The browser could not read this file.');
    } finally {
      setReading(false);
    }
  }
  if (!file)
    return (
      <>
        <label
          className={styles.drop}
          data-over={over ? '' : undefined}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            void choose(event.dataTransfer.files[0]);
          }}
        >
          <input
            type="file"
            aria-label="Question file"
            accept={UPLOAD_ACCEPT}
            className={styles.fileInput}
            disabled={reading}
            onChange={(event) => {
              void choose(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <strong>{reading ? 'Reading the file…' : 'Drop a file here, or choose one'}</strong>
          <span>CSV, TSV, JSON or JSONL. Match the columns before saving.</span>
        </label>
        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      </>
    );
  const fields = file.data.fields.map((field) => ({ key: field, label: field }));
  return (
    <Stack gap="sm">
      <Row wrap>
        <span>
          <Name text={file.name} /> · {describeStructure(file.data)}
        </span>
        <Button onPress={() => onChange(null)}>Another file</Button>
      </Row>
      <div className={styles.formPair}>
        {(Object.keys(columns) as (keyof Mapping)[]).map((key) => (
          <Select
            key={key}
            label={columns[key]}
            isRequired={key === 'question'}
            renderValue={(item) => <Name text={item.label} />}
            value={file.map[key] || null}
            placeholder={key === 'question' ? 'Choose a column' : 'Leave out'}
            items={key === 'question' ? fields : [{ key: '', label: 'Leave out' }, ...fields]}
            onChange={(field) => onChange({ ...file, map: { ...file.map, [key]: String(field ?? '') } })}
            help={file.map[key] ? firstValue(file.data, file.map[key]) : undefined}
          />
        ))}
      </div>
      <span className={styles.note}>
        For Must show, use a list or separate items with commas or semicolons.
      </span>
    </Stack>
  );
}

export function QuestionDialog({
  slug,
  mode,
  datasets,
  onClose,
  onSaved,
}: {
  slug: string;
  mode: 'upload' | 'write';
  datasets: Setup['datasets'];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const client = useQueryClient();
  const [rows, setRows] = useState<Written[]>([blank, blank, blank]);
  const [file, setFile] = useState<Upload | null>(null);
  const [name, setName] = useState('');
  const [existing, setExisting] = useState(false);
  const [id, setId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const target = existing ? datasets.find((dataset) => dataset.id === id) : undefined;
  const items = useMemo(
    () =>
      file
        ? questionItems(file.data.rows, file.map)
        : questionItems(rows, { question: 'question', chart_asked: 'chart_asked' }),
    [file, rows],
  );
  const skipped = file ? file.data.info.skipped + file.data.rows.length - items.length : 0;
  const mapped = file ? Object.values(file.map).filter(Boolean) : [];
  const problem =
    mapped.length !== new Set(mapped).size
      ? 'Choose a different column for each field.'
      : !items.length
        ? 'Add at least one question.'
        : items.length > LIMIT
          ? 'A run can use at most 2,000 questions.'
          : existing
            ? !target
              ? 'Choose a dataset.'
              : ''
            : !name.trim()
              ? 'Enter a dataset name.'
              : '';

  async function save() {
    if (saving || problem) return;
    setSaving(true);
    setError('');
    try {
      const data = new File([items.map((item) => JSON.stringify(item)).join('\n')], 'questions.jsonl', {
        type: 'application/x-ndjson',
      });
      const saved = await uploadDataset(slug, data, {
        name: target?.name ?? name.trim(),
        dataset_ref: target?.id,
        create_only: !existing,
        publish: true,
        set_alias: false,
        format: 'jsonl',
      });
      void client.invalidateQueries({ queryKey: ['datasets', slug] });
      void client.invalidateQueries({ queryKey: performanceKeys.datasets(slug) });
      await client.invalidateQueries({ queryKey: vizKeys.setup(slug) });
      onSaved(saved.version.id);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.detail || err.message
          : 'Could not save the questions. Check your connection and try again.',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      size="wide"
      title={mode === 'upload' ? 'Upload a file' : 'Write questions'}
      footer={
        <>
          <Button isDisabled={saving} onPress={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            isDisabled={!!problem}
            disabledReason={problem}
            loading={saving}
            onPress={() => void save()}
          >
            Save and use for this run
          </Button>
        </>
      }
    >
      <Stack className={local.wrap}>
        {mode === 'write' ? (
          <WrittenQuestions rows={rows} onChange={setRows} />
        ) : (
          <FileQuestions
            file={file}
            onChange={(next) => {
              setFile(next);
              if (next && !file) setName(datasetNameFromFile(next.name));
              setError('');
            }}
          />
        )}
        {file || mode === 'write' ? (
          <>
            {file ? (
              <Stack gap="xs">
                <strong>First questions</strong>
                {items.slice(0, 3).map((item) => (
                  <span key={item.item_id} {...textDirAttrs(item.input)}>
                    {item.input}
                  </span>
                ))}
              </Stack>
            ) : null}
            <Checks
              items={[
                {
                  tone: items.length && items.length <= LIMIT ? 'ok' : 'warn',
                  message: `${questionCount(items.length)} will be published in Datasets.`,
                },
                ...(skipped
                  ? [{ tone: 'warn' as const, message: `Rows without a question left out: ${skipped}.` }]
                  : []),
              ]}
            />
            {datasets.length ? (
              <Switch isSelected={existing} onChange={setExisting}>
                New version of an existing dataset
              </Switch>
            ) : null}
            {existing ? (
              <Select
                label="Dataset"
                renderValue={(item) => <Name text={item.label} />}
                value={id}
                items={datasets.map((d) => ({ key: d.id, label: d.name }))}
                onChange={(key) => setId(key == null ? null : String(key))}
                help="This version will contain only these questions. Earlier versions stay as they are."
              />
            ) : (
              <TextField label="Dataset name" isRequired value={name} onChange={setName} />
            )}
            {problem ? <span className={styles.note}>{problem}</span> : null}
          </>
        ) : null}
        {error ? (
          <InlineNotice tone="danger" lead="Could not save.">
            {error}
          </InlineNotice>
        ) : null}
      </Stack>
    </Dialog>
  );
}

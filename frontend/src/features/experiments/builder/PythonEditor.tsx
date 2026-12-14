import { useMemo } from 'react';
import { EditorView } from '@codemirror/view';
import { StreamLanguage, syntaxHighlighting, HighlightStyle, indentUnit } from '@codemirror/language';
import { linter } from '@codemirror/lint';
import { tags } from '@lezer/highlight';
import CodeMirror from '@uiw/react-codemirror';
import { useTheme } from '@/lib/theme';
import { qymTheme } from '../launch/raw/codemirrorTheme';
import type { Issue } from './source';

const python = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^#.*/)) return 'comment';
    if (
      stream.match(
        /^(?:async|await|def|if|elif|else|return|from|import|as|with|for|while|break|continue|in|not|is|and|or|raise|try|except|finally|pass|yield|class|lambda)\b/,
      )
    )
      return 'keyword';
    if (stream.match(/^(?:True|False|None)\b/)) return 'bool';
    if (stream.match(/^(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/)) return 'string';
    if (stream.match(/^\d+(?:\.\d+)?/)) return 'number';
    if (stream.match(/^[a-zA-Z_]\w*/)) return 'variableName';
    stream.next();
    return null;
  },
});
const colors = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: 'var(--accent-tertiary-soft)' },
    { tag: tags.comment, color: 'var(--text-muted)' },
  ]),
);
export function PythonEditor({
  value,
  onChange,
  locked,
  file,
  issue,
}: {
  value: string;
  onChange: (v: string) => void;
  locked: boolean;
  file: string;
  issue?: Issue;
}) {
  const theme = useTheme();
  const extensions = useMemo(
    () => [
      python,
      colors,
      indentUnit.of('    '),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': file, spellcheck: 'false' }),
      qymTheme(theme === 'dark'),
      linter(
        (view) => {
          if (!issue?.error) return [];
          const line = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, issue.line)));
          return [{ from: line.from, to: line.to, severity: 'error', message: issue.error }];
        },
        { delay: 30 },
      ),
    ],
    [file, issue, theme],
  );
  return (
    <CodeMirror
      theme="none"
      extensions={extensions}
      basicSetup={{ foldGutter: false, autocompletion: false }}
      readOnly={locked}
      editable={!locked}
      value={value}
      onChange={onChange}
    />
  );
}

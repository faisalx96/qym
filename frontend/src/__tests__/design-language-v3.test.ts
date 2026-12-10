/**
 * Consistency v3 guards (impl/spec-merged.json, one `it` per rule id).
 * Each guard stops an old pattern from coming back. They are static scans of
 * src/**, in the style of design-language.test.ts. Read docs/DESIGN_LANGUAGE.md
 * before you change a guard.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fg from 'fast-glob';
import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const read = (p: string) => readFileSync(p, 'utf-8');
const rel = (p: string) => relative(SRC, p).split('\\').join('/');
const all = fg.sync('**/*.{ts,tsx,css}', { cwd: SRC, absolute: true, ignore: ['**/node_modules/**'] });
const isTest = (f: string) => /__tests__\/|\.test\.tsx?$|\.stories\.tsx?$/.test(rel(f));
/** Shipped source: no tests, no stories, no dev mock gallery. */
const shipped = all.filter((f) => !isTest(f) && !rel(f).startsWith('features/dev/'));
const shippedTs = shipped.filter((f) => /\.tsx?$/.test(f));
const shippedTsx = shipped.filter((f) => f.endsWith('.tsx'));
const shippedCss = shipped.filter((f) => f.endsWith('.css'));
const under = (files: string[], ...dirs: string[]) =>
  files.filter((f) => dirs.some((d) => rel(f).startsWith(d)));
const outside = (files: string[], ...dirs: string[]) =>
  files.filter((f) => !dirs.some((d) => rel(f).startsWith(d)));

/** The one file whose path (relative to src/) ends with `suffix`. */
function path(suffix: string): string {
  const hits = all.filter((f) => rel(f) === suffix || rel(f).endsWith(`/${suffix}`));
  if (hits.length !== 1)
    throw new Error(`${suffix}: ${hits.length} files match (${hits.map(rel).join(', ')})`);
  return hits[0]!;
}
const src = (suffix: string) => read(path(suffix));
const exists = (p: string) => existsSync(join(SRC, p));

/** Every `file:line: text` in `files` where `re` matches, minus `allow` (rel paths or rel:line). */
function grep(files: string[], re: RegExp, allow: string[] = []): string[] {
  const out: string[] = [];
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const f of files) {
    const text = read(f);
    if (allow.includes(rel(f))) continue;
    for (const m of text.matchAll(g)) {
      const line = text.slice(0, m.index).split('\n').length;
      if (allow.includes(`${rel(f)}:${line}`)) continue;
      out.push(`${rel(f)}:${line}: ${m[0].slice(0, 80)}`);
    }
  }
  return out;
}

/** Assert an empty problem list (the joined text shows every hit). */
const none = (list: string[], why?: string) =>
  expect(list, [why, ...list].filter(Boolean).join('\n')).toEqual([]);

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** Rule bodies whose selector list names `selector` exactly (whitespace-normalised). */
function rules(css: string, selector: string): string[] {
  const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  const want = norm(selector);
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1]!.split(',').some((s) => norm(s) === want))
    .map((m) => m[2]!);
}
const rule = (css: string, selector: string) => rules(css, selector).join('\n');
/** All [selector, body] pairs of a stylesheet. */
const allRules = (css: string) =>
  [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as const);

type El = { name: string; attrs: string; inner: string; text: string; line: number };
/** JSX elements named `names` (attrs parsed with brace and quote depth; inner up to the next closing tag). */
function elements(text: string, names: string[]): El[] {
  const out: El[] = [];
  const open = new RegExp(`<(${names.join('|')})(?=[\\s>/<])`, 'g');
  for (const m of text.matchAll(open)) {
    let i = m.index! + m[0].length;
    if (text[i] === '<') {
      // a generic argument: <DataTable<Row> ...>
      for (let d = 0; i < text.length; i++) {
        if (text[i] === '<') d++;
        else if (text[i] === '>' && --d === 0) break;
      }
      i++;
    }
    const attrStart = i;
    let depth = 0;
    let quote = '';
    for (; i < text.length; i++) {
      const c = text[i]!;
      if (quote) {
        if (c === quote && text[i - 1] !== '\\') quote = '';
      } else if (c === '"' || c === "'" || c === '`') {
        if (depth > 0 || c === '"' || c === "'") quote = c;
      } else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const attrs = text.slice(attrStart, i);
    let inner = '';
    if (!attrs.trimEnd().endsWith('/')) {
      const close = text.indexOf(`</${m[1]}>`, i);
      inner = close < 0 ? '' : text.slice(i + 1, close);
    }
    out.push({
      name: m[1]!,
      attrs,
      inner,
      text: inner
        .replace(/<[^>]+>/g, ' ')
        .replace(/\{[^}]*\}/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
      line: text.slice(0, m.index).split('\n').length,
    });
  }
  return out;
}
/** True when the element itself (not a nested element in a prop value) has `prop=`. */
function hasProp(attrs: string, prop: string): boolean {
  let top = '';
  let depth = 0;
  for (const c of attrs) {
    if (c === '{') depth++;
    if (depth === 0) top += c;
    if (c === '}') depth--;
  }
  return new RegExp(`(^|\\s)${prop}=`).test(top);
}
const buttons = (text: string) => elements(text, ['Button', 'LinkButton']);

/** The source of top-level function `name`, up to the next top-level declaration. */
function fnBody(text: string, name: string): string {
  const at = text.search(new RegExp(`\\b(function|const) ${name}\\b`));
  if (at < 0) return '';
  const next = text.slice(at + 1).search(/\n(export |function |const |interface |type )/);
  return next < 0 ? text.slice(at) : text.slice(at, at + 1 + next);
}

/** The balanced `{...}` value of `prop=` inside `text` from `from` on. */
function propValue(text: string, prop: string, from = 0): string | null {
  const at = text.indexOf(`${prop}={`, from);
  if (at < 0) return null;
  let depth = 0;
  for (let i = at + prop.length + 1; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at + prop.length + 2, i);
  }
  return null;
}

describe('consistency v3: family A (buttons, links, menus)', () => {
  it('A-01: there is no ghost button and no "Show all N" button; the Show button sits in the footer centre', () => {
    none(grep(shippedTsx, /variant="ghost"/));
    expect(src('ui/Button/Button.module.css')).not.toMatch(/\[data-variant=['"]ghost['"]\]/);
    const problems: string[] = [];
    for (const f of shippedTsx)
      for (const b of buttons(read(f)))
        if (/^Show all \d|more (rows|metrics)$/.test(b.text)) problems.push(`${rel(f)}:${b.line}: ${b.text}`);
    none(problems);
    expect(src('features/compare/components/rd/TraceDrawer.tsx')).not.toContain('className={styles.tool}');
    expect(src('ui/DataTable/parts.tsx')).toMatch(/\bcenter\?: ReactNode/);
    expect(src('MaintenanceTab.tsx')).toMatch(/center=\{\s*[\s\S]{0,120}?<Button/);
    // D-12: no "Show all <count>" text and no full-tree toggle in KeyTree
    // The approved Live turn rules disclosure uses "Show all M" to switch cited/all evidence.
    none(
      grep(under(shippedTs, 'features/', 'ui/'), /Show all (\d|\$?\{)/, [
        'features/live/components/turn/DiagnosisVerdict.tsx',
      ]),
    );
    expect(src('KeyTree.tsx')).not.toContain('.showFull');
    // shim: Button.tsx keeps a 'ghost' alias until the cv3-shim removal
    expect(src('ui/Button/Button.tsx')).not.toContain('ghost');
  });

  it('A-02: a commit button is primary and Disable item is danger', () => {
    const commit = new Set([
      'Save',
      'Publish',
      'Make live',
      'Send',
      'Add',
      'Add model',
      'Start conversation',
      'Run backfill',
      'Create draft',
    ]);
    const problems: string[] = [];
    for (const f of shippedTsx) {
      if (rel(f) === 'features/experiments/launch/settings/SweepChips.tsx') continue;
      for (const b of buttons(read(f))) {
        // cv5 Y2: a view with a primary section create action makes its commit the accent button (one solid green)
        const createInView = rel(f) === 'features/analyzer/guidance/RulesPanel.tsx' && b.text === 'Publish';
        if (
          commit.has(b.text) &&
          !/variant="primary"/.test(b.attrs) &&
          !(createInView && /variant="accent"/.test(b.attrs))
        )
          problems.push(`${rel(f)}:${b.line}: ${b.text}`);
        if (/Disable item|Disable \$\{/.test(b.inner) && !/variant="danger"/.test(b.attrs))
          problems.push(`${rel(f)}:${b.line}: Disable item is not danger`);
        // E-19: a dialog Cancel is never a ghost
        if (b.text === 'Cancel' && /variant="ghost"/.test(b.attrs))
          problems.push(`${rel(f)}:${b.line}: ghost Cancel`);
      }
    }
    none(problems);
  });

  it('A-03: a row action and an icon-only delete are IconButton tiles', () => {
    const dt = src('ui/DataTable/DataTable.tsx');
    const rowIcon = elements(dt, ['IconButton']).filter((e) => /\btile\b/.test(e.attrs));
    expect(rowIcon.length, 'rowActions IconButton has tile').toBeGreaterThan(0);
    none(
      grep(
        under(shippedTsx, 'features/analyzer/guidance/'),
        /<Button\b[^>]*>\s*<Icon name="trash"[^>]*\/>\s*<\/Button>/,
      ),
    );
    // E-34: the access Remove action is a red ban tile
    const remove = elements(src('features/datasets/detail/AccessTab.tsx'), ['IconButton']).filter((e) =>
      /label=\{?[`'"]Remove/.test(e.attrs),
    );
    expect(remove.length).toBeGreaterThan(0);
    for (const e of remove) {
      expect(e.attrs).toContain('icon="ban"');
      expect(e.attrs).toMatch(/\btile\b/);
      expect(e.attrs).toContain('tone="danger"');
    }
  });

  it('A-04: the row actions column folds behind a label', () => {
    const dt = src('ui/DataTable/DataTable.tsx');
    expect(dt).toMatch(/foldLabel: \(\) => 'Row actions'/);
    expect(dt).toMatch(/data-pseudo="actions"[^>]*data-fold/);
  });

  it('A-05: an openable row has no external-link row action', () => {
    const problems = shippedTsx
      .filter((f) => /\b(onRowOpen|rowHref)=/.test(read(f)) && /\browActions=/.test(read(f)))
      .filter((f) => /icon:\s*'external'/.test(read(f)))
      .map(rel);
    none(problems);
  });

  it('A-06: a danger IconButton is red at rest; RunCards remove uses it', () => {
    const icon = allRules(src('ui/IconButton/IconButton.module.css')).filter(
      ([s, b]) =>
        /\[data-tone=['"]danger['"]\]/.test(s) &&
        !/data-hovered/.test(s) &&
        /color:\s*var\(--error\)/.test(b),
    );
    expect(icon.length).toBeGreaterThan(0);
    const css = src('features/compare/components/RunCards.module.css');
    expect(css).not.toMatch(/\.remove:hover|\.remove:focus-visible/);
    expect(rule(css, '.remove').replace(/\s+/g, ' ').trim()).toBe('flex: none;');
    expect(src('features/compare/components/RunCards.tsx')).not.toMatch(
      /<button\b[^>]*className=\{styles\.remove\}/,
    );
  });

  it('A-07: both quick filter panels hide with a close IconButton', () => {
    for (const p of [
      'features/run-detail/components/QuickFilters.tsx',
      'features/compare/components/QuickFilters.tsx',
    ])
      expect(src(p), p).toContain('label="Hide quick filters" icon="close"');
  });

  it('A-08: a download button is accent with the download icon', () => {
    const problems: string[] = [];
    const exportText = new Set(['CSV', 'Export', 'Export CSV', 'Export HTML', 'Download diff']);
    for (const f of shippedTsx) {
      const text = read(f);
      const footers: [number, number][] = [];
      for (const m of text.matchAll(/footer=\{/g)) {
        const v = propValue(text, 'footer', m.index);
        if (v) footers.push([m.index!, m.index! + v.length]);
      }
      for (const b of buttons(text)) {
        const at = text
          .split('\n')
          .slice(0, b.line - 1)
          .join('\n').length;
        const inFooter = footers.some(([s, e]) => at >= s && at <= e);
        if (/name="download"/.test(b.attrs) && !inFooter && !/variant="accent"/.test(b.attrs))
          problems.push(`${rel(f)}:${b.line}: download button is not accent`);
        if (/name="expand"/.test(b.attrs) && /CSV/.test(b.text))
          problems.push(`${rel(f)}:${b.line}: CSV with expand`);
        // E-31
        if (exportText.has(b.text) && !(/variant="accent"/.test(b.attrs) && /name="download"/.test(b.attrs)))
          problems.push(`${rel(f)}:${b.line}: '${b.text}' is not accent + download`);
      }
    }
    none(problems);
  });

  it('A-09: menus use drawn icons, no typed arrows and no faded disabled items', () => {
    const icon = src('ui/Icon/Icon.tsx');
    for (const n of ['sheet', 'xgrid', 'braces', 'braces-lines', 'picture', 'html-file'])
      expect(icon, n).toContain(`'${n}'`);
    expect(src('ui/DropdownMenu/DropdownMenu.tsx')).not.toMatch(/item\.href \? <Icon name="external"/);
    none(grep(shippedTsx, /label: '[↓↑→]/));
    none(grep(shippedTsx, /label[:=]\s*["'`{]*↓ /));
    expect(src('UserMenu.tsx')).toContain('ActionTile');
    expect(src('features/datasets/detail/ItemsTab.tsx')).toContain('ActionTile');
    expect(rule(src('ui/DropdownMenu/DropdownMenu.module.css'), '.item[data-disabled]')).not.toContain(
      'opacity',
    );
  });

  it('A-10: the dataset catalog search sits before New dataset, Deleted datasets after it; no end icon', () => {
    // feedback 17 Nov D6 reverses the no-search rule: the catalog header is laid out like Projects
    const page = src('features/datasets/catalog/CatalogPage.tsx');
    const at = page.indexOf('<PageHeader');
    const actions = propValue(page, 'actions', at) ?? '';
    expect(actions.indexOf('<SearchField')).toBeGreaterThan(-1);
    expect(actions.indexOf('<SearchField')).toBeLessThan(actions.indexOf('New dataset'));
    expect(actions.indexOf('New dataset')).toBeLessThan(actions.indexOf('Deleted datasets'));
    const nd = buttons(page).filter((b) => b.text === 'New dataset');
    expect(nd.length).toBeGreaterThan(0);
    for (const b of nd) expect(b.attrs).not.toContain('iconEnd');
  });

  it('A-11: a disabled button explains itself through disabledReason, not a span title', () => {
    none(grep(shippedTsx, /<span[^>]*title="[^"]*"[^>]*>\s*\{button\}/));
  });

  it('A-12: the experiment page has no local header action row', () => {
    expect(src('ExperimentDetailPage.tsx')).not.toContain('styles.headerActions');
    expect(rule(src('features/experiments/detail/detail.module.css'), '.page > [data-page-header]')).toMatch(
      /margin-bottom:\s*0/,
    );
  });

  it('A-13: worker actions live in WorkerActions only', () => {
    expect(src('features/live/components/worker/JobsBlock.tsx')).not.toContain('Backfill a day range');
    const strip = src('features/live/components/worker/StatusStrip.tsx');
    expect(strip).not.toContain('Backfill a day range');
    expect(strip).not.toContain('<Button');
    const actions = src('WorkerActions.tsx');
    expect(actions).toContain('Backfill a day range');
    expect(actions).toContain('Pause evaluation');
    expect(src('features/live/components/worker/SettingsForm.tsx')).toContain('label="Worker key"');
  });

  it('A-14: the live manage action names the worker', () => {
    expect(src('features/live/components/StatusLine.tsx')).not.toContain('>Manage<');
    expect(src('LiveOverviewPage.tsx')).toMatch(/>\s*Manage worker\s*<\/LinkButton>/);
  });

  it('A-15: a back link uses the prev icon, never a typed arrow', () => {
    const problems: string[] = [];
    const skip = ['features/shell/login/LoginPage.tsx', 'export/ExportApp.tsx'];
    for (const f of shippedTsx) {
      const text = read(f);
      if (/\{'←'\}/.test(text)) problems.push(`${rel(f)}: {'←'}`);
      for (const e of elements(text, ['Link', 'LinkButton', 'Button'])) {
        if (/^← /.test(e.text)) problems.push(`${rel(f)}:${e.line}: '${e.text}'`);
        // E-03
        if (skip.some((s) => rel(f).endsWith(s))) continue;
        if (
          /^(Back to|All environments|All experiments)/.test(e.text) &&
          !/icon=\{<Icon name="prev"/.test(e.attrs)
        )
          problems.push(`${rel(f)}:${e.line}: '${e.text}' has no prev icon`);
      }
    }
    none(problems);
  });

  it('A-16: turns layout A has one More filters popover and a clear button', () => {
    const t = src('TurnFilters.tsx');
    for (const s of ['icon="close"', 'QuickFilterGroup', 'FilterControl', '>Done<'])
      expect(t, s).not.toContain(s);
    for (const s of ['ClearFiltersButton', 'BarTrigger', 'shortcut="/"']) expect(t, s).toContain(s);
    expect(elements(t, ['Popover'])).toHaveLength(1);
    expect(elements(t, ['Popover'])[0]!.attrs).toContain('label="More filters"');
  });

  it('A-17: a name link is not underlined and not blue', () => {
    expect(read(join(SRC, 'styles/base.css'))).toContain("a[data-link='name']");
    const blue: string[] = [];
    for (const f of shippedCss.filter((x) => x.endsWith('.module.css')))
      for (const [s, b] of allRules(read(f)))
        if (
          /color:\s*var\(--accent-secondary\)/.test(b) &&
          s.split(',').some((x) => /\.[\w-]*Link(:[\w-]+|\[[^\]]*\])*$/.test(x.trim()))
        )
          blue.push(`${rel(f)}: ${s.replace(/\s+/g, ' ')}`);
    none(blue);
    // E-51: no hover underline in a CSS module (login and docs excepted)
    const under: string[] = [];
    for (const f of outside(shippedCss, 'features/docs/', 'sdk-viewer/').filter((x) =>
      x.endsWith('.module.css'),
    )) {
      if (rel(f) === 'features/shell/login/LoginPage.module.css') continue;
      for (const [s, b] of allRules(read(f)))
        if (/:hover/.test(s) && /text-decoration\s*:\s*underline/.test(b))
          under.push(`${rel(f)}: ${s.replace(/\s+/g, ' ')}`);
    }
    none(under);
  });

  it('A-18: a link moves on with a chevron icon, never a typed arrow', () => {
    none(grep(shippedTsx, /View all →|↗<\//));
    const problems: string[] = [];
    for (const f of shippedTsx)
      for (const b of buttons(read(f)))
        if (/iconEnd=\{<Icon name="chevron-right"/.test(b.attrs)) problems.push(`${rel(f)}:${b.line}`);
    none(problems);
    // cv4 F13: the one text link to another page is ui/TextLink (accent text, end chevron); EmptyState uses it
    expect(src('ui/TextLink/TextLink.tsx')).toContain('name="chevron-right"');
    expect(src('ui/EmptyState/EmptyState.tsx')).toContain('<TextLink');
    // E-28 / D-13: no JSX text ends with a typed →
    none(grep(shippedTsx, /→\s*(<\/|$)/m));
    expect(src('features/runs-list/OverviewPage.tsx')).not.toContain('→');
    // C-37
    expect(src('features/live/LiveEmptyState.tsx')).not.toContain('LinkButton');
  });

  it('A-19: an external link ends with the external icon', () => {
    const tsx = outside(shippedTsx, 'features/dev/');
    none(grep(tsx, /icon=\{<Icon name="external"/));
    const problems: string[] = [];
    for (const f of tsx) {
      const lines = read(f).split('\n');
      lines.forEach((l, i) => {
        if (!l.includes('target="_blank"')) return;
        const near = lines.slice(Math.max(0, i - 6), i + 9).join('\n');
        if (!near.includes('name="external"')) problems.push(`${rel(f)}:${i + 1}`);
      });
    }
    none(problems);
  });

  it('A-20: the run hero shows hidden tags with MoreTag', () => {
    const hero = src('features/run-detail/components/RunHero.tsx');
    expect(hero).toMatch(/<MoreTag\s+count=\{hidden\}/);
    expect(hero).not.toContain('`+ ${hidden} more`');
    expect(hero).not.toContain('variant="ghost"');
    expect(src('ui/Tag/MoreTag.tsx')).toContain('+{count} more');
    expect(src('ui/Tag/index.ts')).toMatch(/\bMoreTag\b/);
    expect(src('features/run-detail/components/RunHero.module.css')).toContain('.groupGrid');
  });

  it('A-21: an overflow menu trigger is not a bare "more" IconButton', () => {
    for (const p of ['DatasetDetailPage.tsx', 'ActionRail.tsx', 'LaunchBar.tsx'])
      expect(src(p), p).not.toMatch(/trigger=\{\s*<IconButton[^>]*icon="more"/);
  });

  it('A-22: IconButton and LinkButton give a disabled reason on hover', () => {
    for (const p of ['ui/IconButton/IconButton.tsx', 'ui/LinkButton/LinkButton.tsx']) {
      expect(src(p), p).toContain('disabledReason');
      expect(src(p), p).toContain('reasonWrap');
    }
  });

  it('A-23: the worker settings save once, in a SaveFooter', () => {
    const form = src('features/live/components/worker/SettingsForm.tsx');
    expect(form.split('No changes since v').length - 1).toBe(1);
    expect(form).not.toMatch(/<Text tone="muted">\s*After Save/);
    expect(src('features/live/worker.module.css')).not.toMatch(/\.saveRow\b/);
    expect(form).toContain('<SaveFooter');
    expect(form).not.toContain('help="Optional"');
    expect(form).not.toContain('styles.saveRow');
  });

  it('A-24: a CopyButton gives its own feedback (no onCopied)', () => {
    none(grep(outside(shippedTsx, 'ui/CopyButton/'), /<CopyButton\b[^>]*onCopied=/));
  });

  it('A-25: empty-state actions sit a small gap apart', () => {
    expect(rule(src('ui/EmptyState/EmptyState.module.css'), '.action')).toMatch(/gap:\s*var\(--space-sm\)/);
  });

  it('A-26: the analyze action casts no shadow', () => {
    expect(src('features/runs-list/AnalyzeAction.module.css')).not.toContain('box-shadow');
  });

  it('A-28: launch settings use Buttons, not link-styled buttons', () => {
    const problems: string[] = [];
    for (const f of under(shippedTsx, 'features/experiments/launch/'))
      for (const e of elements(read(f), ['button']))
        if (/className=\{styles\.linkBtn\}/.test(e.attrs) && /^(Sweep values|Reset|Remove)$/.test(e.text))
          problems.push(`${rel(f)}:${e.line}: ${e.text}`);
    none(problems);
  });

  it('G3: the X that closes a surface turns red on hover, never the accent', () => {
    // IconButton marks the close glyph itself, and its stylesheet paints the marked glyph --error on hover and press.
    expect(src('ui/IconButton/IconButton.tsx')).toMatch(/icon === 'close'/);
    const red = allRules(src('ui/IconButton/IconButton.module.css')).filter(
      ([s, b]) => /\[data-close\]/.test(s) && /data-hovered/.test(s) && /color:\s*var\(--error\)/.test(b),
    );
    expect(red.length).toBeGreaterThan(0);
    // No stylesheet gives a close control an accent hover.
    const accent: string[] = [];
    for (const f of shippedCss)
      for (const [s, b] of allRules(read(f)))
        if (/data-close|\.close\b/i.test(s) && /data-hovered|:hover/.test(s) && /--accent/.test(b))
          accent.push(`${rel(f)}: ${s}`);
    none(accent);
    // A control that closes a surface never opts out of the red hover.
    const optOut: string[] = [];
    for (const f of shippedTsx)
      for (const e of elements(read(f), ['IconButton', 'Act']))
        if (/closes=\{false\}/.test(e.attrs) && /label=\{?["`']?(Close|Hide|Dismiss)/.test(e.attrs))
          optOut.push(`${rel(f)}:${e.line}`);
    none(optOut);
  });
});

describe('consistency v3: family B (status, tags, counts, tones)', () => {
  const noDev = outside(shippedTsx, 'features/dev/');

  it('B-01: a published version is an info mark; production is not an info flag', () => {
    for (const p of [
      'features/analyzer/guidance/RulesPanel.tsx',
      'features/datasets/components/VersionSwitcher.tsx',
    ]) {
      const t = src(p);
      expect(t, p).not.toContain('label="Live"');
      for (const e of elements(t, ['StatusMark']).filter((x) => /label="Published"/.test(x.attrs)))
        expect(e.attrs, `${p}:${e.line}`).toContain('tone="info"');
    }
    expect(src('features/datasets/components/VersionSwitcher.tsx')).not.toMatch(
      /<Flag tone="info"[^>]*>\s*Production/,
    );
  });

  it('B-02: a succeeded job is a full success mark', () => {
    expect(src('features/admin/maintenance/JobsTable.tsx')).toMatch(/succeeded:\s*\['success',\s*'full'\]/);
  });

  it('B-03: StatusMark takes tone, never data-tone; a running orbit is not green', () => {
    none(grep(noDev, /<StatusMark[^>]*data-tone=/s));
    const problems: string[] = [];
    for (const f of under(shippedTsx, 'features/live/'))
      for (const e of elements(read(f), ['StatusMark']))
        if (/shape=["{']*orbit/.test(e.attrs) && /tone=["{']*success/.test(e.attrs))
          problems.push(`${rel(f)}:${e.line}`);
    none(problems);
  });

  // Status rules (2026-11-12): health is a StateTag now; this guard keeps the old dot and ad-hoc tags out.
  it('B-04: environment health is the shared HealthTag, not a dot or an ad-hoc tag', () => {
    expect(src('features/environments/EnvironmentsTable.module.css')).not.toMatch(/\.dot\b[^{]*\{/);
    const picker = src('features/experiments/launch/entry/EnvironmentPicker.tsx');
    for (const s of ['>Healthy</Tag>', '>Unhealthy', '>Not checked</Tag>'])
      expect(picker, s).not.toContain(s);
    const queue = src('features/experiments/queue/QueuePage.tsx');
    expect(queue).not.toContain('shape="cross" label={env.health_status}');
    expect(queue).not.toContain('<Flag tone="warning" icon="warning">');
  });

  it('B-05: a worker job status is a mark, not a tag', () => {
    for (const p of [
      'features/live/components/worker/JobsBlock.tsx',
      'features/live/components/worker/SettingsForm.tsx',
    ])
      expect(src(p), p).not.toMatch(/<Tag[^>]*>\s*\{?\s*(row\.status|status)/);
  });

  it('B-06: live verdicts come from verdictOf', () => {
    for (const p of ['features/live/components/turn/Evidence.tsx', 'features/live/components/TurnsTable.tsx'])
      expect(src(p), p).toMatch(/import \{[^}]*\bverdictOf\b[^}]*\} from/);
  });

  it('B-07 replacement: distribution colours follow values while verdict styling stays shared', () => {
    const mix = src('features/live/lib/mix.ts');
    expect(mix).toContain('export function verdictOf');
    expect(mix).toContain('export function diagnosisColors');
    expect(mix).not.toContain('function labelTone');
    const css = src('features/live/live.module.css');
    expect(css).not.toContain('--tone: var(--text-dim)');
    expect(src('features/live/components/TrendChart.tsx')).toContain('stack.color');
    expect(src('features/live/components/DaysTable.tsx')).toContain('background: segment.color');
  });

  it('B-08: a live status shows a word, never the raw key', () => {
    const pres = src('features/live/components/turn/presentation.ts');
    expect(pres).toContain("ok: 'OK'");
    expect(pres).toContain('export function statusWord');
    const imp = /import \{[^}]*\bstatusWord\b[^}]*\} from '[^']*presentation'/;
    const canaries = src('features/live/components/Canaries.tsx');
    const evidence = src('features/live/components/turn/Evidence.tsx');
    expect(canaries).toMatch(imp);
    expect(evidence).toMatch(imp);
    expect(canaries).not.toContain('${probe.status}');
    expect(canaries).not.toContain('?? probe.canary}');
    expect(evidence).not.toContain('label={status ??');
    // C-32: no bare key as element text
    for (const t of [canaries, src('features/live/components/worker/ProblemsBlock.tsx')])
      expect(t).not.toMatch(/>\s*\{(probe\.canary|event\.component)\}\s*</);
  });

  it('B-09: a feedback status figure is never info-blue', () => {
    expect(src('features/feedback/badges.tsx')).not.toMatch(/STATUS_FIGURE[^}]*'info'/s);
  });

  it('B-10: a verdict is a drawn mark from VERDICT_MARK, not a typed glyph or a tag', () => {
    none(grep(noDev, /✓ Pass|✗ Fail|⚠ Error/));
    // the item pane replaced the inline item view (OutputRegion, ItemBar): its verdict is a StateTag
    expect(src('features/run-detail/components/items/pane/blocks.tsx')).not.toContain('<Tag tone={tone}');
    expect(src('features/run-detail/components/items/pane/Frame.tsx')).not.toContain('<Tag');
    expect(src('features/run-detail/lib/verdictMark.ts')).toMatch(/export const VERDICT_MARK\b/);
    expect(src('features/run-detail/components/items/ItemsTable.tsx')).not.toContain('const STATUS_MARK');
  });

  it('B-11: the worker state is a StateTag from workerStateTag', () => {
    const hist = src('features/live/components/worker/HistoryBlock.tsx');
    expect(hist).not.toContain("' · running'");
    expect(hist).not.toContain("'success' : 'primary'");
    const line = src('features/live/components/StatusLine.tsx');
    expect(line).not.toContain('Worker · {control.state}');
    expect(line).toMatch(/workerStateTag\(control\.state/);
    expect(src('features/live/components/worker/format.ts')).toMatch(/export function workerStateTag\b/);
  });

  it('B-12: required is a RequiredFlag, not a tag', () => {
    none(grep(noDev, /<Tag kind="role">\s*required|<Tag>Required<\/Tag>/));
    expect(src('ui/Flag/Flag.tsx')).toMatch(/export function RequiredFlag\b/);
  });

  it('B-13: official is an info shield flag', () => {
    none(grep(noDev, /<Tag kind="accent"[^>]*>\s*Official/));
    for (const p of [
      'features/runs-list/cells.tsx',
      'features/runs-list/overviewParts.tsx',
      'features/run-detail/components/RunPanels.tsx',
      'features/experiments/RunExperimentPanel.tsx',
    ])
      expect(src(p), p).toContain('<Flag tone="info" icon="shield"');
  });

  it('B-14: every ModelTag carries its series', () => {
    const problems: string[] = [];
    for (const f of outside(noDev, 'ui/'))
      for (const e of elements(read(f), ['ModelTag']))
        if (!/\bseries=/.test(e.attrs)) problems.push(`${rel(f)}:${e.line}`);
    none(problems);
    expect(src('features/runs-list/model.ts')).toContain('export function modelSeriesOf');
    expect(src('features/run-detail/components/RunHero.tsx')).not.toContain('function modelSeriesOf');
  });

  it('B-15: entity names are entity tags, not joined text', () => {
    const row = src('features/reviews/ReviewRow.tsx');
    // the issue summary (category · subcategory · finding) is text; entity names are tags
    expect(row).not.toMatch(/row\.(task|dataset|model)\b[^\n]*\]\s*\.filter\(Boolean\)\s*\.join\(' · '\)/);
    for (const t of ['<TaskTag', '<DatasetTag', '<ModelTag']) expect(row, t).toContain(t);
    expect(src('features/live/components/turn/DiagnosisTab.tsx')).not.toContain("judgeModels.join(' · ')");
    const line = src('features/live/components/StatusLine.tsx');
    expect(line).not.toMatch(/<Tag[^>]*kind="data"[^>]*>\s*\{judge\}/);
    expect(line).toContain('<ModelTag');
    // Approved worker section summaries (2026-11-16) use plain operator values.
    expect(src('features/live/components/worker/SettingsForm.tsx')).toContain('models: `Judge A ');
    const names = src('features/datasets/catalog/UnregisteredNames.tsx');
    expect(names).toMatch(/import \{[^}]*\bDatasetTag\b/);
    expect(names).not.toContain('styles.unregisteredName');
  });

  it('B-17: admin is a gold role tag', () => {
    const tokens = read(join(SRC, 'styles/tokens.css'));
    expect(tokens).toContain('--role-admin: #e0bc4a');
    expect(tokens).toContain('--tint-gold: 17%');
    expect(read(join(SRC, 'styles/tones.css'))).toMatch(/\[data-tone=['"]gold['"]\]/);
    expect(src('ui/Tag/Tag.tsx')).toMatch(/role === 'admin' \? 'gold'/);
  });

  it('B-18: compare names no run side with a role tag', () => {
    none(grep(under(shippedTsx, 'features/compare/'), /<Tag kind="role">/));
    expect(src('features/compare/components/RunCards.module.css')).not.toMatch(/^\.side \{/m);
    const cards = src('features/compare/components/RunCards.tsx');
    expect(cards).not.toContain('sideLabel');
    expect(cards).not.toContain('sideOf');
  });

  it('B-19: a role tag holds a role word only', () => {
    // D-28: a dataset access level (View, Modify) is a role word too: it takes the Members role Tag look
    const role =
      /^\s*(admin|manager|member|view|modify|\{[^{}]*\b(me|m|project|u|p)\.role\b[^{}]*\}|\{[^{}]*\br\.level\b[^{}]*\})\s*$/i;
    const problems: string[] = [];
    for (const f of noDev)
      for (const e of elements(read(f), ['Tag']))
        if (/kind="role"/.test(e.attrs) && !role.test(e.inner))
          problems.push(`${rel(f)}:${e.line}: ${e.inner.trim()}`);
    none(problems);
    none(grep(noDev, /<Tag kind="accent">\{issue\.category/));
  });

  it('B-20: every list search is the one SearchField at --search-width with the / hint', () => {
    const css = src('ui/SearchField/SearchField.module.css');
    expect(css).not.toMatch(/font-size:\s*var\(--font-xs\)/);
    expect(rule(css, '.hint')).not.toContain('--font-xs');
    expect(src('ui/SearchField/SearchField.tsx')).toContain('<Kbd');
    // D-14
    const feat = under(noDev, 'features/');
    none(grep(feat, /type="search"|placeholder=["'{`]*Filter by/));
    expect(read(join(SRC, 'styles/tokens.css'))).toContain('--search-width: 260px');
    const widths: string[] = [];
    for (const f of feat)
      for (const e of elements(read(f), ['SearchField']))
        if (/width=\{(240|280|320)\}/.test(e.attrs)) widths.push(`${rel(f)}:${e.line}`);
    none(widths);
    // E-36
    expect(src('features/runs-list/FilterBar.tsx')).toContain("phone ? 220 : 'var(--search-width)'");
    // E-50: each list page search shows the / hint
    const pages = [
      'features/runs-list/FilterBar.tsx',
      'features/experiments/list/ExperimentsPage.tsx',
      'features/experiments/queue/QueuePage.tsx',
      'features/datasets/catalog/CatalogPage.tsx',
      'features/datasets/detail/ItemsTab.tsx',
      'features/trash/TrashPage.tsx',
      'features/shell/projects/ProjectsPage.tsx',
      'features/admin/users/UsersTable.tsx',
      'features/admin/projects/ProjectsTable.tsx',
      'features/admin/runs/RunsTab.tsx',
      'features/feedback/FeedbackListPage.tsx',
      'features/reviews/ReviewsPage.tsx',
      'features/live/components/TurnFilters.tsx',
      // the compare page's trace drawer is this component (compare/components/rd/TraceDrawer.tsx gives it back)
      'features/run-detail/components/traces/TraceDrawer.tsx',
    ];
    const missing = pages.filter(
      (p) => !elements(src(p), ['SearchField']).some((e) => /(shortcut|hint)="\/"/.test(e.attrs)),
    );
    none(missing);
  });

  it('B-21: review chips are plain sans text', () => {
    const css = src('features/reviews/DetailPane.module.css');
    const chips = allRules(css).filter(([s]) => /\.chip/.test(s));
    for (const [s, b] of chips) {
      expect(b, s).not.toMatch(/text-transform:\s*uppercase/);
      expect(b, s).not.toContain('var(--accent-secondary)');
      expect(b, s).not.toMatch(/text-overflow:\s*ellipsis/);
    }
  });

  it('B-22: no page draws its own step number', () => {
    none(grep(outside(shippedCss, 'features/feedback/'), /\.stepNum\b/));
  });

  it('B-23: the sweep move marker is plain', () => {
    const move = rule(src('features/compare/components/sweep/SweepView.module.css'), '.move');
    expect(move).not.toContain('border-radius');
    expect(move).not.toMatch(/background/);
  });

  it('B-24: the user menu avatar uses the user series', () => {
    const menu = src('features/shell/chrome/UserMenu.tsx');
    expect(menu).toContain('userSeries');
    expect(menu).not.toMatch(/function initials\b/);
    expect(rule(src('features/shell/chrome/UserMenu.module.css'), '.avatar')).not.toContain(
      'var(--font-mono)',
    );
  });

  it('B-25: a person is a UserName with an id', () => {
    const cells = src('ui/DataTable/cells/cells.tsx');
    const body = fnBody(cells, 'UserCell');
    expect(body).toContain('<');
    expect(body).not.toContain('Identicon');
    const problems: string[] = [];
    for (const f of under(noDev, 'features/'))
      for (const e of elements(read(f), ['UserName']))
        if (!/\bid=/.test(e.attrs)) problems.push(`${rel(f)}:${e.line}`);
    none(problems);
    // E-39
    const req = src('features/feedback/RequestPage.tsx');
    expect(req).toContain('<UserName');
    expect(req).not.toContain('<strong>{e.actor');
  });

  it('B-26: a person label has no "By:" colon', () => {
    none(grep(noDev, /<UserPill[^>]*label="[^"]*:"/));
    none(grep(noDev, /^\s*label="[A-Z][a-z]+ By:"/m));
    none(grep(noDev, /[\s"]By:/));
  });

  it('B-27: a section count is the SectionHeader count tag', () => {
    expect(src('features/datasets/detail/AccessTab.tsx')).not.toMatch(/aside=\{[^}]*access-count/s);
    expect(src('features/live/components/worker/ProblemsBlock.tsx')).not.toMatch(
      /<Text tone="danger">[^<]*in the last hour/,
    );
    expect(src('ui/SectionHeader/SectionHeader.tsx')).toMatch(/\bcount\?:/);
  });

  it('B-28: a count is a CountTile, never "(N)"', () => {
    const tsx = outside(noDev, 'sdk-viewer/');
    none(grep(tsx, /\(\$?\{[^}]*(\.length|\.size|[cC]ount)\}\)/));
    none(grep(tsx, /[A-Za-z0-9] <CountTile|\{' '\}\s*<CountTile/));
    expect(rule(src('ui/CountTile/CountTile.module.css'), '.tile')).toMatch(
      /margin-inline-start:\s*var\(--space-xs\)/,
    );
    expect(rule(src('ui/Tabs/Tabs.module.css'), '.count')).toMatch(/justify-content:\s*center/);
  });

  it('B-29: an overflow count is a MoreTag', () => {
    const tsx = outside(noDev, 'sdk-viewer/');
    none(grep(tsx, /… and (\d|\{)/));
    none(grep(tsx, /\+ \{[^}]*\}\s*more/));
    none(grep(tsx, /<li[^>]*>\+\{/));
    expect(src('ui/DataTable/cells/cells.tsx')).toMatch(/import \{[^}]*\bMoreTag\b/);
  });

  it('B-30: the run hero writes no "x{samples}"', () => {
    expect(src('features/run-detail/components/RunHero.tsx')).not.toContain('x{samples}');
  });

  it('B-31: a lineage change count is a count tag', () => {
    const problems: string[] = [];
    for (const e of elements(src('features/datasets/detail/LineageTab.tsx'), ['Tag']))
      if (/^\s*[+−~]\{/.test(e.inner) && !/kind="count"/.test(e.attrs))
        problems.push(`${e.line}: ${e.inner}`);
    none(problems);
  });

  it('B-32: dataset items filter in a bar with a clear button, not a segmented control', () => {
    const items = src('features/datasets/detail/ItemsTab.tsx');
    expect(items).not.toMatch(/import \{[^}]*\b(SegmentedControl|Chip)\b[^}]*\} from/);
    expect(items).toContain('<ClearFiltersButton');
    expect(items).toContain('className={styles.filterRow}');
    expect(src('features/datasets/lib/itemState.ts')).not.toContain("label: 'All'");
    const route = src('features/datasets/lib/route.ts');
    const at = route.indexOf('parseItemStateParam');
    expect(at).toBeGreaterThan(-1);
    expect(route.slice(at, route.indexOf('\n}', at))).toContain(": 'all';");
  });

  it('B-33: list pages draw no bold name spans', () => {
    for (const p of [
      'features/shell/projects/ProjectsPage.tsx',
      'features/datasets/catalog/CatalogPage.tsx',
      'features/reviews/ReviewsPage.tsx',
    ])
      expect(src(p), p).not.toContain('<strong>{');
  });

  it('B-34: an AI confidence is not shown as a percent tag', () => {
    const rev = under(shippedTsx, 'features/reviews/');
    none(grep(rev, /<Tag kind="count">\{Math\.round\(|AI confidence/));
    expect(
      rule(src('features/run-detail/components/analysis/MetricAnalysisCards.module.css'), '.conf'),
    ).not.toContain('font-mono');
    const tr = src('features/analyzer/blocks/TestResults.tsx');
    expect(tr).not.toContain('`${Math.round(i.confidence * 100)}%`');
    for (const e of elements(tr, ['Flag'])) expect(e.attrs + e.inner).not.toContain('confidence');
  });

  it('B-35: a job progress is a ProgressCell bar', () => {
    const jobs = src('features/live/components/worker/JobsBlock.tsx');
    expect(jobs).not.toContain(' evaluated, ');
    expect(jobs).toContain('<ProgressCell');
    expect(src('ui/DataTable/cells/cells.module.css')).toContain(".part[data-part='failed']");
  });

  it('B-36: info is the secondary accent', () => {
    const tokens = read(join(SRC, 'styles/tokens.css'));
    expect(tokens).toContain('--info: var(--accent-secondary);');
    expect(tokens).not.toContain('#3b82f6');
  });

  it('B-37: a stat or version pill is not accent-toned', () => {
    for (const p of ['features/admin/AdminPage.tsx', 'features/runs-list/OverviewPage.tsx']) {
      expect(src(p), p).not.toContain("tone: 'accent'");
      expect(src(p), p).not.toContain("? 'accent'");
    }
    expect(
      rule(src('features/datasets/components/VersionSwitcher.module.css'), '.pillVersion'),
    ).not.toContain('--accent-primary');
  });

  it('B-38: latency kinds use the trace colours (one source: spanKinds; tool is chart-5)', () => {
    // Round 3 L2: the Latency tab has no colour table of its own; it reads the trace drawer's KIND_TONE.
    const css = src('features/run-detail/components/panels/Latency.module.css');
    expect([...css.matchAll(/(--k-[\w-]+):\s*([^;]+);/g)]).toHaveLength(0);
    const kinds = src('features/run-detail/components/traces/spanKinds.ts');
    expect(kinds).toContain("TOOL: 'var(--chart-5)'");
    expect(kinds).not.toContain("TOOL: 'var(--warning)'");
    const model = src('features/run-detail/lib/latencyModel.ts');
    expect(model).toMatch(/FAMILY_TONE[^=]*=\s*byFamily\(\(k\) => KIND_TONE\[k\]\)/);
    expect(model).toContain('PHASE_TONE = { task: KIND_TONE.AGENT, eval: KIND_TONE.EVALUATOR }');
  });

  it('B-39: feedback priority: medium warns, high is danger', () => {
    const b = src('features/feedback/badges.tsx');
    const map = b.slice(b.indexOf('PRIORITY_TONE'), b.indexOf('};', b.indexOf('PRIORITY_TONE')));
    expect(map).toMatch(/medium:\s*'warning'/);
    expect(map).toMatch(/high:\s*'danger'/);
  });

  it('B-40: worker problem levels use status marks (approved worker redesign, 2026-11-16)', () => {
    const p = src('features/live/components/worker/ProblemsBlock.tsx');
    expect(p).not.toContain('<Tag tone={event.level');
    expect(p).toContain('<StatusMark');
    expect(p).toContain("shape={e.level === 'error' ? 'cross' : 'full'}");
  });

  it('B-41: a diagnosis axis is not a danger tag', () => {
    // Deviation axes moved from Diagnosis into the judge cards; obsolete severity CSS was removed.
    expect(src('features/live/components/turn/JudgeDeviations.tsx')).not.toMatch(
      /(?:row|item)\.axis\s*===\s*'sql'\s*\?\s*'danger'/,
    );
  });
});

describe('consistency v3: family C (dates, numbers, words, notices)', () => {
  const noDev = outside(shippedTs, 'features/dev/');
  const live = under(shippedTs, 'features/live/');
  const feat = under(noDev, 'features/');
  /** Text with // and block comments blanked (line numbers kept). */
  const code = (t: string) =>
    t.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
  const grepCode = (files: string[], re: RegExp, allow: (hit: string) => boolean = () => false) => {
    const out: string[] = [];
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const f of files) {
      const text = code(read(f));
      for (const m of text.matchAll(g)) {
        const line = text.slice(0, m.index).split('\n').length;
        const hit = `${rel(f)}:${line}: ${read(f).split('\n')[line - 1]!.trim().slice(0, 100)}`;
        if (!allow(hit)) out.push(hit);
      }
    }
    return out;
  };

  it('C-02: live times are local times (no UTC word, no hand-cut ISO clock)', () => {
    none(grepCode(live, /(['"`])[^'"`\n]*\bUTC\b[^'"`\n]*\1/));
    none(grepCode(live, /'en-GB'/));
    none(grepCode(live, /\.toISOString\(\)\.slice\(11/));
    // shiftDay and the explicit fallbacks of three pages may cut a day key (this list may only shrink)
    const dayCut = [
      'features/live/lib/day.ts',
      'features/live/LiveRoutes.tsx',
      'features/live/LiveOverviewPage.tsx',
      'features/live/components/worker/DateRangeDialog.tsx',
    ];
    none(
      grepCode(live, /\.toISOString\(\)\.slice\(0, 10\)/, (h) => dayCut.some((p) => h.startsWith(`${p}:`))),
    );
    const day = src('features/live/components/DaySwitcher.tsx');
    expect(day).not.toMatch(/import \{[^}]*\bPopover\b/);
    expect(day).not.toContain('UTC');
    // shim: presentation.ts keeps a utcTime alias until the cv3-shim removal
    none(grepCode(live, /\butcTime\b/), 'no utcTime in features/live');
  });

  it('C-03: a stale live page shows one notice, not a tinted status card', () => {
    const line = src('features/live/components/StatusLine.tsx');
    // the card takes no stale tone or wash (and no Stale tag: the notice above it says Stale, cv5 Y17)
    none(
      elements(line, ['[A-Z][A-Za-z.]*'])
        .filter((e) => e.name !== 'StatusMark' && /tone=\{stale/.test(e.attrs))
        .map((e) => `${e.line}: <${e.name} tone={stale`),
    );
    expect(line).not.toContain('wash=');
    expect(src('features/live/live.module.css')).not.toMatch(/\.status\[data-stale\]/);
    for (const m of line.matchAll(/staleText/g)) {
      const before = line.slice(Math.max(0, m.index! - 200), m.index);
      if (/^\s*(const|let)\b/.test(line.slice(line.lastIndexOf('\n', m.index) + 1, m.index))) continue;
      if (/import/.test(line.slice(line.lastIndexOf('\n', m.index) + 1, m.index))) continue;
      expect(before, 'staleText renders only under stale ? null :').toMatch(/stale \? null :/);
    }
    expect(src('features/live/LiveOverviewPage.tsx')).toContain('live-stale-notice');
    // cv5 Y17: the notice says Stale with its detail; the status card has no second Stale tag
    expect(line).not.toMatch(/>\s*Stale\s*</);
  });

  it('C-04: relative times come from lib/dates', () => {
    none(grep(feat, /`\$\{[^}]+\}(m|h|d) ago`/));
  });

  it('C-05: trash days and access times are sans', () => {
    expect(rule(src('features/trash/TrashPage.module.css'), '.day')).not.toContain('--font-mono');
    expect(rule(src('features/datasets/detail/AccessTab.module.css'), '.when')).not.toContain('--font-mono');
  });

  it('C-06: history times are sans', () => {
    expect(rule(src('ui/Timeline/Timeline.module.css'), '.when')).not.toContain('--font-mono');
    expect(rule(src('features/datasets/item/ItemHistoryTab.module.css'), '.when')).not.toContain(
      '--font-mono',
    );
    expect(rule(src('features/reviews/DetailPane.module.css'), '.histWhen')).not.toContain('--font-mono');
  });

  it('C-07: a feedback request header reads name · date', () => {
    expect(src('features/feedback/RequestPage.tsx')).toMatch(
      /r\.submitter\.name[^\n]*\n?[^\n]*headerDate\(r\./,
    );
    expect(src('features/feedback/RequestsTable.tsx')).not.toContain('shortDate');
  });

  it('C-08: no feature reads a local hour by hand', () => {
    none(grep(feat, /getHours\(\)/, ['features/run-detail/lib/itemText.ts']));
  });

  it('C-09: no hand-made "N s ago"', () => {
    const files = noDev.filter((f) => rel(f) !== 'lib/dates.ts');
    none(grep(files, /\b(s|min|h|d) ago`/));
    none(grep(files, /\}s ago/));
  });

  it('C-10: "Last updated" reads formatAgo, not a clock with seconds', () => {
    // shim: lib/format.ts keeps a deprecated formatClock until the cv3-shim removal
    none(grep(noDev, /formatClock/));
  });

  it('C-12: every score shows one decimal (no neighbour-based digits)', () => {
    // shim: runs-list/model.ts keeps a deprecated smartDigits until the cv3-shim removal
    none(grep(feat, /smartDigits|metric_neighbor_values/));
  });

  it('C-13: a score shows one decimal and a dataset score is a number', () => {
    expect(src('ui/ScoreValue/ScoreValue.tsx')).toContain('digits = 1');
    none(grep(under(shippedTsx, 'features/datasets/'), /<ScoreBar\b/));
    expect(src('features/datasets/detail/ItemsTab.tsx')).not.toMatch(/import \{[^}]*\bScoreBar\b/);
    // axis ticks, shares and settings keep whole percents (spec C-13 exceptions; may only shrink)
    const allow = [
      'features/run-detail/lib/boxFormat.ts',
      'features/run-detail/components/latency/QualityLatency.tsx',
      'features/runs-list/RunScatterCard.tsx',
      'features/runs-list/TrendChart.tsx',
      'features/run-detail/components/charts/Charts.tsx',
      'features/run-detail/components/panels/DeepTab.tsx',
      'features/run-detail/components/panels/RepeatTab.tsx',
      'features/run-detail/lib/activeChips.ts',
      'features/run-detail/components/latency/LatencyDistribution.tsx',
      'features/run-detail/components/latency/TimeBudget.tsx',
      // r26 (D7 note): the boolean rate of both items tables (rowDisplay, rowCells) is one shared formatter
      'lib/metrics.ts',
      'features/run-detail/components/panels/DatasetsSection.tsx',
      'features/runs-list/ChartsTable.tsx',
    ];
    none(grep(noDev, /formatPercent(Value)?\([^(),]+(\([^()]*\))?[^(),]*, 0\)/, allow));
  });

  it('C-14: best-run scores are numbers with a direction', () => {
    const t = src('features/experiments/launch/bestrun/RunsTable.tsx');
    expect(t).not.toContain('<ScoreBar');
    expect(t).toContain('metricDir(r.direction)');
  });

  it('C-15: compare count buttons draw no typed triangles', () => {
    const t = src('features/compare/components/common.tsx');
    const body = fnBody(t, 'CountButtons');
    expect(body).toContain('<');
    expect(body).not.toMatch(/[▲▼]/);
  });

  it('C-16: a delta is signed points with drawn arrows', () => {
    for (const p of [
      'features/compare/components/panel/AveragesMatrix.tsx',
      'features/compare/components/panel/StepsTab.tsx',
    ])
      expect(src(p), p).not.toMatch(/< -0\.02 \? '▼'/);
    const sweep = src('features/compare/components/sweep/SweepView.tsx');
    expect(sweep).not.toContain('signed(delta, 0)');
    expect(fnBody(sweep, 'signed')).toMatch(/ pts`;?\s*$/);
  });

  it('C-18: live percents keep one decimal; turns layout A aligns numbers at the end', () => {
    none(grep(live, /formatPercentValue\([^,]+, (0|spec)/));
    expect(src('features/live/components/TurnsTable.tsx')).toContain("align: 'end'");
  });

  it('C-19: a live score never reads True/False', () => {
    none(grep(live, /\? 'True' : 'False'/));
  });

  it('C-20: a time unit sits right after its number', () => {
    none(grepCode(noDev, /\}\s(ms|s|min|h)\b[`' ]/));
  });

  it('C-21: percentiles are lower-case and units sit tight', () => {
    expect(
      rule(src('features/run-detail/components/latency/Response.module.css'), '.heroValue small'),
    ).not.toContain('margin-left');
    const traces = src('features/run-detail/components/latency/Traces.module.css');
    expect(rule(traces, '.total small')).not.toContain('margin-left');
    expect(rule(traces, '.kvalue small')).not.toContain('margin-left');
    none(grepCode(noDev, /\bP(50|90|95|99)\b/));
  });

  it('C-22: tokens are written out, never "tok"', () => {
    none(grep(shippedTsx, /\} tok</));
  });

  it('C-23: no lightning glyph in features', () => {
    none(grep(feat, /⚡/));
  });

  it('C-24: no ellipsis in a placeholder or menu label, ternaries included', () => {
    const progress = /ing\b[^…]*…$/;
    // partial values on purpose (C-25 exceptions); this list may only shrink
    const allow = [
      'features/live/components/worker/StatusStrip.tsx',
      'features/live/components/worker/SettingsForm.tsx',
    ];
    const problems: string[] = [];
    for (const f of outside(shippedTsx, ...allow)) {
      const t = read(f);
      for (const m of t.matchAll(/placeholder=\{/g)) {
        const v = propValue(t, 'placeholder', m.index) ?? '';
        for (const s of v.matchAll(/(['"`])([^'"`]*…)\1/g))
          if (!progress.test(s[2]!)) problems.push(`${rel(f)}: placeholder '${s[2]}'`);
      }
      for (const m of t.matchAll(/\blabel:\s*([^,\n]*…[^,\n]*)/g))
        for (const s of m[1]!.matchAll(/(['"`])([^'"`]*…)\1/g))
          if (!progress.test(s[2]!)) problems.push(`${rel(f)}: label '${s[2]}'`);
    }
    none(problems);
  });

  it('C-25: a key-value tag never truncates', () => {
    const css = src('ui/Tag/KeyValueTag.module.css');
    for (const s of ['.key', '.value']) {
      expect(rule(css, s), s).not.toMatch(/text-overflow:\s*ellipsis/);
      expect(rule(css, s), s).not.toMatch(/white-space:\s*nowrap/);
    }
  });

  it('C-26: a run is a run, never an "eval run"', () => {
    const files = outside(noDev, 'features/docs/');
    none(grepCode(files, /(['"`>])[^'"`<\n]*\b(eval|evaluation) runs?\b/i));
  });

  it('C-27: reviews say root cause, not diagnosis', () => {
    const files = under(shippedTsx, 'features/reviews/');
    none(
      grepCode(files, /(['"`>]|^\s*)[^'"`<>{}\n]*\b[Dd]iagnos(is|es)\b[^'"`<>{}\n]*(['"`<]|$)/m, (h) =>
        /\b(type|interface|import)\b|\.diagnos|diagnos\w*[:?]|Diagnos\w+\b/.test(
          h
            .split(': ')
            .slice(1)
            .join(': ')
            .replace(/[Dd]iagnos(is|es)\b/, ''),
        ),
      ),
    );
  });

  it('C-28: one "Create project" only, the dialog confirm', () => {
    none(grep(noDev, /Create project\b/, ['features/shell/dialogs/CreateProjectDialog.tsx']));
    expect(src('features/shell/dialogs/CreateProjectDialog.tsx')).toMatch(/confirmLabel="Create project"/);
  });

  it('C-29: samples are called Passes', () => {
    for (const p of [
      'features/experiments/launch/evaluation/FieldControl.tsx',
      'features/experiments/launch/model/validation.ts',
    ])
      expect(src(p), p).toContain("=== 'samples' ? 'Passes'");
  });

  it('C-30: one problem, many problems', () => {
    for (const p of [
      'features/live/components/StatusLine.tsx',
      'features/live/components/worker/StatusStrip.tsx',
    ]) {
      expect(src(p), p).toContain("errors === 1 ? 'problem' : 'problems'");
      expect(src(p), p).not.toContain('} problems in the last hour');
    }
  });

  it('C-33: an empty message ends without a full stop', () => {
    const problems: string[] = [];
    for (const f of under(shippedTsx, 'features/')) {
      const t = read(f);
      for (const m of t.matchAll(/\b(empty|emptyState)=(?:"([^"]*)"|\{\s*(['`])([^'`]*)\3\s*\})/g))
        if (/\.$/.test(m[2] ?? m[4] ?? '')) problems.push(`${rel(f)}: ${m[0]}`);
      for (const e of elements(t, ['EmptyState']))
        for (const m of e.attrs.matchAll(/\btitle=(?:"([^"]*)"|\{\s*(['`])([^'`]*)\2\s*\})/g))
          if (/\.$/.test(m[1] ?? m[3] ?? '')) problems.push(`${rel(f)}:${e.line}: ${m[0]}`);
    }
    none(problems);
  });

  it('C-34: an empty panel is an EmptyState, not a muted sentence', () => {
    none(grep(under(shippedTsx, 'features/live/components/turn/'), /tone="muted">No [^<]*\.<\/Text>/));
    none(
      grep(
        under(shippedTsx, 'features/run-detail/components/panels/'),
        /className=\{[a-z]+\.note\}>No [^<]*\.</,
      ),
    );
  });

  it('C-35: an empty chart keeps the chart shape', () => {
    const card = src('features/experiments/detail/ChartCard.tsx');
    expect(card).toMatch(
      /className=\{styles\.chartEmpty\}[\s\S]{0,200}aspectRatio:\s*`\$\{CHART\.width\} \/ \$\{CHART\.height\}`/,
    );
    expect(card).toMatch(/styles\.chartEmpty[\s\S]{0,300}<EmptyState/);
    expect(card).not.toContain('<title>');
    expect(src('features/experiments/detail/detail.module.css')).toContain('.chartEmpty');
    expect(src('ui/Chart/index.ts')).toMatch(/\bTipBody\b/);
  });

  it('C-36: an empty filtered list shows only the title (no echo, no Clear filters)', () => {
    none(grep(noDev, /match current filters|contains \\?"\$\{/));
    for (const p of [
      'features/experiments/list/ExperimentsPage.tsx',
      'features/experiments/queue/QueuePage.tsx',
      'features/feedback/RequestsTable.tsx',
      'features/runs-list/RunsPage.tsx',
      'features/reviews/ReviewsPage.tsx',
      'features/datasets/detail/ItemsTab.tsx',
    ])
      expect(src(p), p).not.toContain('Clear filters');
  });

  it('C-38: a not-found page links back to its parent with the prev icon', () => {
    const es = src('ui/ErrorState/ErrorState.tsx');
    expect(elements(es, ['LinkButton']).some((e) => /name="prev"/.test(e.attrs))).toBe(true);
    const nf = src('features/shell/ProjectNotFound.tsx');
    expect(nf).not.toMatch(/variant="accent">\s*[^<]*Projects/);
    expect(nf).not.toContain('All projects');
    const problems: string[] = [];
    // a trace drawer body has no parent page to link to (spec C-38 exception)
    for (const f of outside(
      under(shippedTsx, 'features/'),
      'features/run-detail/components/traces/TraceDrawer.tsx',
      'features/compare/components/rd/TraceDrawer.tsx',
    ))
      for (const e of elements(read(f), ['ErrorState']))
        if (/notFoundMessage=/.test(e.attrs) && !/\bparent=/.test(e.attrs))
          problems.push(`${rel(f)}:${e.line}`);
    none(problems);
    expect(
      elements(src('features/environments/EnvironmentPanelBody.tsx'), ['ErrorState']).some((e) =>
        /\bparent=/.test(e.attrs),
      ),
    ).toBe(true);
  });

  it('C-39: a table error has a title', () => {
    const problems: string[] = [];
    for (const f of under(shippedTsx, 'features/'))
      for (const e of elements(read(f), ['DataTable']))
        if (/\berror=/.test(e.attrs) && !/\berrorTitle=/.test(e.attrs)) problems.push(`${rel(f)}:${e.line}`);
    none(problems);
  });

  it('C-40: feedback loading frames show no fake id or loading words', () => {
    const t = src('features/feedback/LoadingFrames.tsx');
    for (const s of ['FB-0000', 'Loading…', 'Opening the']) expect(t, s).not.toContain(s);
  });

  it('C-41: no "refreshes automatically" sentence', () => {
    none(grep(noDev, /Refresh(es|ing) automatically/));
  });

  it('C-42: compare notices are InlineNotice', () => {
    const p = 'features/compare/components/Notices.module.css';
    if (exists(p))
      for (const [s, b] of allRules(read(join(SRC, p))))
        if (/\.(note|alert|info)\b/.test(s)) expect(b, s).not.toMatch(/\bborder(-[a-z-]+)?:/);
    expect(src('features/compare/components/Notices.tsx')).toMatch(/import \{[^}]*\bInlineNotice\b/);
  });

  it('C-43: a launch callout is a left-edge notice', () => {
    const css = src('features/experiments/launch/components/launch.module.css');
    const callout = rule(css, '.callout');
    expect(callout).toContain('border-inline-start: 3px solid var(--tone)');
    expect(callout).not.toContain('border: 1px solid');
    expect(css).not.toMatch(/\.callout\[data-tone=[^{]*\{[^}]*border/);
  });

  it('C-44: filters clear through ClearFiltersButton; InlineNotice has info and neutral', () => {
    for (const p of [
      'features/run-detail/components/ItemsSection.tsx',
      'features/compare/components/items/ItemsSection.tsx',
    ])
      expect(src(p), p).not.toContain('Clear filter');
    expect(src('features/run-detail/components/SectionNav.tsx')).toContain('ClearFiltersButton');
    const notice = src('ui/InlineNotice/InlineNotice.tsx');
    expect(notice).toMatch(/'info'/);
    expect(notice).toMatch(/'neutral'/);
    // D-22 / RD11, superseded by S11 (round 27): the run page lists its active filters once, in the ScopeBar, and
    // each chip there has its own ×; the Items bar does not repeat them
    expect(elements(src('features/run-detail/components/items/FilterBar.tsx'), ['Chip'])).toEqual([]);
    const scopeBars = elements(src('features/run-detail/RunBody.tsx'), ['ScopeBar']);
    expect(scopeBars.length).toBeGreaterThan(0);
    expect(scopeBars.every((e) => /\bremovable\b/.test(e.attrs))).toBe(true);
    // shim: ScopeBar keeps a deprecated Clear all prop until the cv3-shim removal
    expect(src('ui/ScopeBar/ScopeBar.tsx')).not.toContain('Clear all');
  });

  it('C-45: a note reads as one line; its title is a sentence', () => {
    expect(rule(src('features/datasets/components/Note.module.css'), '.body')).not.toMatch(
      /flex-direction:\s*column/,
    );
    const problems: string[] = [];
    for (const p of [
      'features/datasets/components/ItemStateUi.tsx',
      'features/datasets/detail/BatchDialog.tsx',
      'features/datasets/detail/AccessTab.tsx',
    ])
      for (const e of elements(src(p), ['Note']))
        for (const m of e.attrs.matchAll(/\btitle=(?:"([^"]*)"|\{\s*(['`])([^'`]*)\2\s*\})/g))
          if (!/\.$/.test(m[1] ?? m[3] ?? '')) problems.push(`${p}:${e.line}: ${m[0]}`);
    none(problems);
    const titled = [
      'features/datasets/components/ItemStateUi.tsx',
      'features/datasets/detail/BatchDialog.tsx',
      'features/datasets/detail/AccessTab.tsx',
    ]
      .flatMap((p) => elements(src(p), ['Note']))
      .filter((e) => /\btitle=/.test(e.attrs));
    expect(titled.length).toBeGreaterThan(0);
  });

  it('C-46: the always-access note is a neutral lock notice', () => {
    const notices = elements(src('features/datasets/detail/AccessTab.tsx'), ['InlineNotice']);
    expect(notices.some((e) => /tone="neutral"/.test(e.attrs) && /icon="lock"/.test(e.attrs))).toBe(true);
  });
});

describe('consistency v3: family D (tables, bars, tabs, stats)', () => {
  const noDev = outside(shippedTsx, 'features/dev/');
  const allTsx = all.filter((f) => f.endsWith('.tsx') && !isTest(f));

  it('D-01: zebra stripes always, at one page step and a smaller report step', () => {
    const tokens = read(join(SRC, 'styles/tokens.css'));
    const page = tokens.match(/--stripe-step:\s*([\d.]+)%/);
    const report = tokens.match(/--stripe-step-report:\s*([\d.]+)%/);
    expect(page && report).toBeTruthy();
    expect(Number(report![1])).toBeLessThan(Number(page![1]));
    expect(src('ui/DataTable/DataTable.tsx')).not.toContain('dataRows.length > 8');
    expect(
      rules(src('ui/DataTable/DataTable.module.css'), '.tr[data-zebra]').join('\n') +
        allRules(src('ui/DataTable/DataTable.module.css'))
          .filter(([s]) => s.includes('[data-zebra]'))
          .map(([, b]) => b)
          .join('\n'),
    ).toContain('var(--zebra-step)');
    none(grep(under(noDev, 'features/'), /zebra=\{false\}/));
  });

  it('D-02: report tables share the uppercase header and the report stripe', () => {
    const panel = src('features/compare/components/panel/Panel.module.css');
    const detail = src('features/experiments/detail/detail.module.css');
    const steps = src('features/run-detail/components/latency/Steps.module.css');
    for (const [css, sel] of [
      [panel, '.table thead th'],
      [detail, '.plain th'],
      [steps, '.stepHead'],
      [steps, '.headButton'],
    ] as const) {
      expect(rule(css, sel), sel).toMatch(/text-transform:\s*uppercase/);
      expect(rule(css, sel), sel).toMatch(/letter-spacing:\s*0\.05em/);
    }
    for (const p of [
      'features/compare/components/panel/Panel.module.css',
      'features/compare/components/panel/AveragesMatrix.module.css',
      'features/compare/components/sweep/SweepView.module.css',
      'features/experiments/detail/detail.module.css',
      'features/run-detail/components/latency/Steps.module.css',
    ])
      expect(src(p), p).toContain('var(--stripe-step-report)');
    expect(rule(steps, '.num')).not.toMatch(/text-align:\s*right/);
    expect(rule(panel, '.table th')).not.toContain('text-transform');
  });

  it('D-03: admin and profile tables use the default density', () => {
    none(grep(under(noDev, 'features/admin/'), /density="compact"/));
    expect(src('features/shell/profile/ProfilePage.tsx')).not.toContain('cell={5}');
  });

  it('D-04: a dataset metrics table has no group band', () => {
    for (const p of ['features/datasets/detail/RunsTab.tsx', 'features/datasets/item/ItemRunsTab.tsx'])
      expect(src(p), p).toContain('groupBand={false}');
  });

  it('D-05: a wrapped cell has no block padding; the input cell is a prompt preview', () => {
    expect(rule(src('ui/DataTable/DataTable.module.css'), '.cell[data-wrap]')).toMatch(/padding-block:\s*0/);
    const t = src('features/run-detail/components/items/ItemsTable.tsx');
    expect(t).toContain('promptPreview(title)');
    expect(t).not.toContain(".replace(/\\s+/g, ' ')");
  });

  it('D-06: turns layout A clamps the question and reason to two lines and expands full details', () => {
    const css = src('features/live/turns.module.css');
    for (const selector of ['.question', '.reason'])
      expect(rule(css, selector)).toMatch(/-webkit-line-clamp:\s*2/);
    const t = src('features/live/components/TurnsTable.tsx');
    expect(t).toContain('renderExpanded=');
    expect(t).toContain('<KeyValueGrid');
    expect(t).not.toContain('minWidth={1600}');
  });

  it('D-09: worker problems and jobs are embedded tables with bar filters', () => {
    const p = src('features/live/components/worker/ProblemsBlock.tsx');
    expect(p).not.toMatch(/import \{[^}]*\bChip\b/);
    expect(elements(p, ['DataTable']).some((e) => /variant="embedded"/.test(e.attrs))).toBe(true);
    expect(elements(p, ['MultiSelect']).filter((e) => /triggerVariant="bar"/.test(e.attrs)).length).toBe(2);
    expect(src('features/live/worker.module.css')).not.toMatch(/\.problem\b/);
    expect(
      elements(src('features/live/components/worker/JobsBlock.tsx'), ['DataTable']).some((e) =>
        /variant="embedded"/.test(e.attrs),
      ),
    ).toBe(true);
    // E-15
    expect(src('features/experiments/detail/MatrixCard.tsx')).not.toContain('<Card flush');
  });

  it('D-10: a table footer says what the range hides through filterNote, not a summary', () => {
    const parts = src('ui/DataTable/parts.tsx');
    const fp = parts.slice(parts.indexOf('FooterProps'), parts.indexOf('}', parts.indexOf('FooterProps')));
    expect(fp).toContain('filterNote');
    const footers = allTsx.flatMap((f) =>
      elements(read(f), ['DataTable.Footer']).map((e) => ({ f: rel(f), e })),
    );
    none(footers.filter(({ e }) => hasProp(e.attrs, 'summary')).map(({ f, e }) => `${f}:${e.line}`));
    expect(src('features/admin/runs/RunTables.tsx')).not.toContain('footerSummary');
    const queue = src('features/experiments/queue/QueuePage.tsx');
    expect(queue).not.toContain('Refreshes automatically');
    expect(rule(src('ui/DataTable/DataTable.module.css'), '.footer')).toMatch(
      /grid-template-columns:\s*1fr auto 1fr/,
    );
    const qf = elements(queue, ['DataTable.Footer'])
      .map((e) => propValue(e.attrs, 'filterNote') ?? '')
      .join('\n');
    expect(qf).toContain('Showing the first');
    const items = elements(src('features/datasets/detail/ItemsTab.tsx'), ['DataTable.Footer'])
      .map((e) => propValue(e.attrs, 'filterNote') ?? '')
      .join('\n');
    expect(items).toContain("route.state === 'disabled'");
    expect(items).toContain('version.item_count');
    expect(src('features/live/components/TurnsTable.tsx')).not.toContain('filterNote');
    expect(src('features/admin/runs/RunTables.tsx')).not.toContain('filterNote');
    // shim: FooterProps keeps a deprecated summary until the cv3-shim removal
    expect(fp).not.toMatch(/\bsummary\??:/);
  });

  it('D-11: a list count shows only in the footer range (no Toolbar count)', () => {
    const toolbars = allTsx.flatMap((f) =>
      elements(read(f), ['DataTable.Toolbar']).map((e) => ({ f: rel(f), e })),
    );
    none(toolbars.filter(({ e }) => hasProp(e.attrs, 'count')).map(({ f, e }) => `${f}:${e.line}`));
    // shim: ToolbarProps keeps a deprecated count until the cv3-shim removal
    const parts = src('ui/DataTable/parts.tsx');
    const tp = parts.slice(
      parts.indexOf('ToolbarProps'),
      parts.indexOf('\n}', parts.indexOf('ToolbarProps')),
    );
    expect(tp).not.toMatch(/\bcount\??:/);
  });

  it('D-15: a page header holds no search', () => {
    // cv4 A1 reverses this for the Projects card grid: its search sits in the header row, before New project.
    // Feedback 17 Nov D6 does the same for the datasets catalog (asserted in A-10).
    const projects = elements(src('features/shell/projects/ProjectsPage.tsx'), ['PageHeader']);
    const actions = propValue(projects[0]!.attrs, 'actions') ?? '';
    expect(actions.indexOf('<SearchField')).toBeGreaterThan(-1);
    expect(actions.indexOf('<SearchField')).toBeLessThan(actions.indexOf('data-new-project'));
  });

  it('D-16: list toolbars use bar Selects and the shared clear button', () => {
    none(grep(outside(shippedCss, 'ui/ClearFiltersButton/'), /\.clearCount\b/));
    for (const p of [
      'features/experiments/list/ExperimentsPage.tsx',
      'features/experiments/queue/QueuePage.tsx',
    ])
      expect(src(p), p).not.toMatch(/import \{[^}]*\bCheckbox\b/);
    const problems: string[] = [];
    for (const f of under(noDev, 'features/'))
      for (const tb of elements(read(f), ['DataTable.Toolbar'])) {
        const rows = propValue(tb.attrs, 'rows') ?? '';
        for (const s of elements(rows, ['Select']))
          if (!/triggerVariant="bar"/.test(s.attrs)) problems.push(`${rel(f)}:${tb.line}`);
      }
    none(problems);
    expect(src('ui/Select/Select.tsx')).toMatch(/import \{[^}]*\bBarTrigger\b/);
  });

  it('D-17: feedback list filters without a segmented control', () => {
    expect(src('features/feedback/FeedbackListPage.tsx')).not.toMatch(/import \{[^}]*\bSegmentedControl\b/);
  });

  it('D-18: the project filter is a bar Select with a clear button', () => {
    for (const p of ['features/trash/TrashPage.tsx', 'features/admin/runs/RunsTab.tsx']) {
      const t = src(p);
      const sel = elements(t, ['Select']).filter((e) => /label="Project"/.test(e.attrs));
      expect(sel.length, p).toBeGreaterThan(0);
      for (const e of sel) {
        expect(e.attrs, p).toContain('triggerVariant="bar"');
        expect(e.attrs, p).not.toContain('placeholder="All projects"');
      }
      expect(t, p).toContain('<ClearFiltersButton');
    }
  });

  it('D-20: the reviews confidence filter is a BarTrigger', () => {
    const t = src('features/reviews/FilterBar.tsx');
    expect(elements(t, ['BarTrigger']).some((e) => /label="Confidence"/.test(e.attrs))).toBe(true);
    expect(t).not.toContain('<Button');
  });

  it('D-24: there is one tab look (no dense tabs)', () => {
    expect(src('ui/Tabs/Tabs.module.css')).not.toMatch(/data-variant=['"]dense['"]/);
    const problems: string[] = [];
    for (const f of all.filter((x) => x.endsWith('.tsx') && !isTest(x)))
      for (const e of elements(read(f), ['Tabs']))
        if (/variant="dense"/.test(e.attrs)) problems.push(`${rel(f)}:${e.line}`);
    none(problems);
    // shim: Tabs.tsx keeps a deprecated variant prop until the cv3-shim removal
    const tabs = src('ui/Tabs/Tabs.tsx');
    expect(tabs).not.toContain('dense');
    expect(tabs).not.toMatch(/\bvariant\??:/);
  });

  it('D-25: a vertical tab marks the selection with a green start edge', () => {
    const css = src('ui/Tabs/Tabs.module.css');
    expect(
      allRules(css).some(
        ([s, b]) => /data-orientation=['"]vertical['"]/.test(s) && /border-inline-start/.test(b),
      ),
    ).toBe(true);
    expect(rule(css, ".tabs[data-orientation='vertical'] > .list > .tab[data-selected]")).toMatch(
      /border-inline-start-color:\s*var\(--accent-primary\)/,
    );
    expect(
      rule(src('features/shell/settings/settings.module.css'), ".promptTab[aria-selected='true']"),
    ).not.toMatch(/background/);
  });

  it('D-26: count tiles trim their text box; the compare nav marks the section without a fill', () => {
    for (const p of [
      'ui/Tabs/Tabs.module.css',
      'ui/MultiSelect/MultiSelect.module.css',
      'features/run-detail/components/SectionNav.module.css',
    ])
      expect(rule(src(p), '.count'), p).toContain('text-box: trim-both cap alphabetic');
    // Round 19: the compare nav is the run page's bar (SectionNavBar), so it has the run nav's links and counts
    expect(src('features/compare/components/CompareBar.tsx')).toContain('<SectionNavBar');
    expect(
      rule(src('features/run-detail/components/SectionNav.module.css'), ".link[aria-current='location']"),
    ).not.toMatch(/background/);
  });

  it('D-27: the live trend chart names its window in titleMeta', () => {
    const t = src('features/live/components/TrendChart.tsx');
    expect(t).not.toContain('14 days');
    expect(t).not.toContain('UTC');
    expect(t).not.toMatch(/\bcaption=/);
    expect(t).toContain('titleMeta=');
    expect(src('features/run-detail/components/charts/ChartCard.tsx')).toMatch(/titleMeta\?:/);
  });

  it('D-28: dataset access picks a level without a segmented control', () => {
    expect(src('features/datasets/detail/AccessTab.tsx')).not.toMatch(/import \{[^}]*\bSegmentedControl\b/);
  });

  it('D-29: stat values are not tinted; a mini strip is transparent', () => {
    const css = src('ui/StatStrip/StatStrip.module.css');
    for (const [s, b] of allRules(css))
      if (/\.value\b/.test(s)) expect(b, s).not.toMatch(/color:\s*var\(--tone-text\)/);
    for (const p of ['features/admin/AdminPage.tsx', 'features/runs-list/OverviewPage.tsx'])
      expect(src(p), p).not.toContain("tone: 'accent'");
    const admin = src('features/admin/AdminPage.tsx');
    expect(admin).not.toContain('All active');
    expect(admin).not.toContain('None archived');
    expect(src('features/compare/components/RunCards.tsx')).not.toMatch(/function Stat\b/);
    expect(rule(css, ".strip[data-variant='mini']")).toMatch(/background:\s*transparent/);
    expect(rule(css, ".strip[data-variant='mini'] .label")).toMatch(/color:\s*var\(--text-muted\)/);
    const health = src('features/live/components/ServiceHealth.tsx');
    // The approved Live overview redesign replaces service tiles with one embedded table.
    expect(health).toContain('<DataTable');
    expect(health).toContain('variant="embedded"');
    expect(health).not.toMatch(/import \{[^}]*\bLink\b/);
    expect(src('features/live/components/turn/TurnTiles.tsx')).not.toMatch(/import \{[^}]*\bStatTiles\b/);
  });

  it('D-30: feedback pages draw no stat strip; level 2 is a warning', () => {
    for (const p of ['features/feedback/RequestPage.tsx', 'features/feedback/LoadingFrames.tsx'])
      expect(src(p), p).not.toMatch(/import \{[^}]*\bStatStrip\b/);
    expect(rule(src('features/feedback/badges.module.css'), ".levels[data-level='2']")).toMatch(
      /--level-color:\s*var\(--warning\)/,
    );
  });

  it('D-31: key-value labels are not uppercase', () => {
    expect(rule(src('ui/KeyValueGrid/KeyValueGrid.module.css'), '.label')).not.toMatch(
      /text-transform:\s*uppercase/,
    );
    expect(rule(src('features/run-detail/components/RunHero.module.css'), '.factLabel')).not.toContain(
      'text-transform',
    );
    expect(src('features/environments/EnvironmentSections.tsx')).not.toContain('<dl className={styles.kv}>');
    expect(rule(src('features/reviews/DetailPane.module.css'), '.previewLabel')).not.toContain(
      'text-transform',
    );
  });

  it('D-34: the runs trend tooltip is TipBody', () => {
    const t = src('features/runs-list/TrendChart.tsx');
    expect(t).toMatch(/import \{[^}]*\bTipBody\b/);
    expect(t).not.toContain('tipRow');
  });

  it('D-35: the response panel has no fade gradient', () => {
    expect(src('features/run-detail/components/latency/Response.module.css')).not.toContain(
      'linear-gradient(to bottom',
    );
  });

  it('D-37: a matrix cell has a transparent background', () => {
    expect(rule(src('features/run-detail/components/charts/Charts.module.css'), '.matrixCell')).toMatch(
      /background:\s*transparent/,
    );
  });
});

describe('consistency v3: family E (pages, dialogs, forms, layout)', () => {
  const noDev = outside(shippedTsx, 'features/dev/');
  /** The text of the <tag> element that starts at `at`, up to its balanced close. */
  const balanced = (text: string, at: number, tag: string) => {
    const re = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
    re.lastIndex = at;
    let depth = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      depth += m[0].startsWith('</') ? -1 : 1;
      if (depth === 0) return text.slice(at, m.index + m[0].length);
    }
    return text.slice(at);
  };
  const dialogTitles = (t: string) =>
    [...t.matchAll(/\btitle=(\{`[^`]*`\}|"[^"]*"|\{'[^']*'\})/g)].map((m) => m[1]!);

  // Round 19 (owner): the compare header is the run hero. Band 1 has the title at the start and the page controls
  // (Compare | Sweep, Baseline) with Export HTML at the end, where the run hero has its actions; no row in between.
  it('E-01: the compare hero band 1 holds the title, then the page controls and Export HTML at the end', () => {
    const page = src('features/compare/ComparePage.tsx');
    expect(page).toContain('<CompareHero />');
    expect(page).not.toContain('styles.titleRow');
    const t = src('features/compare/components/CompareHero.tsx');
    const at = t.lastIndexOf('<div', t.indexOf('className={`${heroStyles.top}'));
    const row = balanced(t, at, 'div');
    const head = balanced(row, row.indexOf('<div className={heroStyles.headline}>'), 'div');
    expect(head).toContain('data-testid="compare-title"');
    expect(head).not.toContain('<BaselineSelect');
    const end = balanced(row, row.indexOf('<div className={heroStyles.right}'), 'div');
    expect(end).toContain('<BaselineSelect');
    expect(end).toContain('Export HTML');
  });

  it('E-02: the overview page is titled Dashboard', () => {
    const t = src('features/runs-list/OverviewPage.tsx');
    expect(t).toContain('title="Dashboard"');
    expect(t).not.toContain('title={project.name}');
  });

  it('E-07: the turn header links out with the external icon', () => {
    const t = src('features/live/components/turn/TurnHeader.tsx');
    expect(t).not.toContain('↗');
    expect(t).not.toContain('utcTime');
    none(grep(noDev, /↗/));
    expect(t.split('name="external"').length - 1).toBeGreaterThanOrEqual(2);
    expect(rule(src('features/live/turn.module.css'), '.traceLink')).toMatch(/display:\s*inline-flex/);
  });

  it('E-09: dataset settings save through SaveFooter', () => {
    const t = src('features/datasets/detail/SettingsTab.tsx');
    expect(t).not.toContain('FieldRow');
    for (const e of elements(t, ['Card'])) {
      expect(e.attrs).not.toContain('variant="lg"');
      expect(e.attrs).not.toContain('tone="danger"');
    }
    expect(t).toContain('<SaveFooter');
  });

  it('E-10: a settings card saves with one "Save" in SaveFooter', () => {
    const words = /^Save (changes|access|connection|behaviour|groups|rules)$/;
    const problems: string[] = [];
    for (const f of noDev) {
      // the item page's header Save, and its route skeleton that mirrors that header
      if (
        rel(f) === 'features/datasets/item/ItemPage.tsx' ||
        rel(f) === 'features/shell/skeletons/datasets.tsx'
      )
        continue;
      for (const b of elements(read(f), ['Button']))
        if (words.test(b.text)) problems.push(`${rel(f)}:${b.line}: ${b.text}`);
    }
    none(problems);
    none(grep(noDev, /label: 'Save rules'/));
    expect(src('features/datasets/detail/AccessTab.tsx')).not.toContain('saveBar');
    const card = src('features/shell/settings/SettingsCard.tsx');
    const props = card.slice(
      card.indexOf('interface SaveFooterProps'),
      card.indexOf('\n}', card.indexOf('interface SaveFooterProps')),
    );
    expect(props).toContain('isDisabled?: boolean');
    expect(props).toContain('disabledReason?: string');
    for (const p of [
      'features/analyzer/guidance/DiagnosisPanel.tsx',
      'features/datasets/detail/ItemPane.tsx',
    ])
      expect(src(p), p).toContain('<SaveFooter');
  });

  it('E-11: environment settings save in SaveFooter, with a danger zone', () => {
    for (const [s, b] of allRules(src('features/environments/EnvironmentPage.module.css')))
      if (/\.footer\b/.test(s)) expect(b, s).not.toMatch(/position:\s*sticky/);
    const form = src('features/environments/SettingsForm.tsx');
    expect(form).toContain('<SaveFooter');
    expect(form).toContain('Danger zone');
  });

  it('E-13: the remote queue is a Section', () => {
    const t = src('features/experiments/queue/RemoteQueueSection.tsx');
    expect(t).toMatch(/import \{[^}]*\bSection\b/);
    expect(t).toContain('id="remote-queue"');
    expect(t).not.toContain('<button');
  });

  // Owner decision pending (PR 62 x PR 64 merge): the launch environments keep the round 9 option box
  // (DESIGN_LANGUAGE "Option box"), so the E-14 striped plain rows are not enforced here.
  it('E-14: the environment picker shows health as a mark, not a bordered tag', () => {
    const t = src('features/experiments/launch/entry/EnvironmentPicker.tsx');
    expect(t).not.toContain('Healthy</Tag>');
    expect(t).not.toContain('variant="ghost"');
  });

  it('E-16: quick filter panels have a large title and a close button', () => {
    for (const p of [
      'features/run-detail/components/QuickFilters.tsx',
      'features/compare/components/QuickFilters.tsx',
    ]) {
      const t = src(p);
      expect(t, p).toMatch(/label="Hide quick filters"\s+icon="close"/);
      expect(
        elements(t, ['Text']).some((e) => /variant="lg"/.test(e.attrs)),
        p,
      ).toBe(true);
    }
  });

  it('E-17: deleting a named thing asks for its name', () => {
    const docs = elements(src('features/analyzer/guidance/DocumentsPanel.tsx'), ['ConfirmDialog']).filter(
      (e) => /Delete document\?/.test(e.attrs),
    );
    expect(docs.length).toBeGreaterThan(0);
    for (const e of docs) expect(e.attrs).toContain('requireText');
    expect(src('features/datasets/detail/SettingsTab.tsx')).toContain('requireText={dataset.name}');
    const env = elements(src('features/environments/SettingsForm.tsx'), ['ConfirmDialog']).filter((e) =>
      /confirmLabel="Delete environment"/.test(e.attrs),
    );
    expect(env.length).toBeGreaterThan(0);
    for (const e of env) expect(e.attrs).toContain('requireText={env.name}');
  });

  it('E-18: decision dialogs ask a question', () => {
    expect(src('features/reviews/ReviewsPage.tsx')).toContain('title="Reject this issue?"');
    expect(src('features/experiments/detail/useExperimentFlows.tsx')).toContain('title="Save as a preset?"');
    expect(src('features/analyzer/guidance/VersionDialogs.tsx')).toContain(
      'title={`Publish v${version.version}?`}',
    );
    expect(src('features/datasets/components/dialogs.tsx')).toContain(
      'title={`Publish ${version.version}?`}',
    );
    expect(src('features/live/components/worker/DateRangeDialog.tsx')).toContain(
      'title="Backfill these days?"',
    );
  });

  it('E-20: leave-page dialogs use the one shared title', () => {
    none(
      grep(
        noDev,
        /Leave this page\?|Leave without publishing\?|Leave without launching\?|Discard access changes\?|Discard the unsaved changes\?/,
      ),
    );
  });

  it('E-21: an information dialog uses the default width', () => {
    const problems: string[] = [];
    for (const f of noDev)
      for (const e of elements(read(f), ['Dialog']))
        if (
          /size="sm"/.test(e.attrs) &&
          dialogTitles(e.attrs).some((t) => /Keyboard shortcuts|errors|Errors/.test(t))
        )
          problems.push(`${rel(f)}:${e.line}`);
    none(problems);
    expect(
      elements(src('features/runs-list/ShortcutsDialog.tsx'), ['Dialog']).some((e) =>
        /size="sm"/.test(e.attrs),
      ),
    ).toBe(false);
  });

  it('E-22: a drawer is 360px or 560px wide', () => {
    const problems: string[] = [];
    for (const f of noDev)
      for (const e of elements(read(f), ['Drawer']))
        for (const m of e.attrs.matchAll(/\bwidth=\{(\d+)\}/g))
          if (!['360', '560'].includes(m[1]!)) problems.push(`${rel(f)}:${e.line}: ${m[1]}`);
    none(problems);
  });

  it('E-24: required and optional are marked, never written in brackets', () => {
    expect(src('ui/Textarea/Textarea.tsx')).toContain('fieldStyles.required');
    none(grep(noDev, /\((required|optional)\)|(placeholder|help)=["{'`]*Optional["'`}]/));
  });

  it('E-25: launch settings use the ui form primitives', () => {
    none(grep(under(shippedTsx, 'features/experiments/launch/'), /<(select|textarea|input)\b/));
  });

  it('E-30: no typed decision glyphs', () => {
    none(grep(noDev, /◆/));
    // the pass switch of the item pane replaced PassRail
    const rail = src('features/run-detail/components/items/pane/blocks.tsx');
    expect(rail).not.toContain('✓');
    expect(rail).not.toContain('✕');
    expect(src('features/run-detail/components/analysis/MetricAnalysisCards.tsx')).not.toContain('✓ Approve');
    expect(src('features/compare/components/items/pane/ComparePane.tsx')).not.toContain('★ Best');
  });

  it('E-32: no native details/summary outside the docs', () => {
    none(grep(outside(noDev, 'features/docs/'), /<details\b/));
    none(
      grep(
        outside(shippedCss, 'features/docs/').filter((f) => f.endsWith('.module.css')),
        /(^|[\s,>+~])summary\s*[{:]/m,
      ),
    );
  });

  it('E-33: a button icon beside text is 12px', () => {
    const problems: string[] = [];
    for (const f of noDev)
      for (const b of buttons(read(f))) {
        if (!b.text) continue;
        for (const prop of ['icon', 'iconEnd']) {
          const v = propValue(b.attrs, prop);
          if (!v || !/^\s*<Icon\b/.test(v) || /name="more"/.test(v)) continue;
          if (!/size=\{12\}/.test(v)) problems.push(`${rel(f)}:${b.line}: ${prop} ${v.trim()}`);
        }
      }
    none(problems);
  });

  it('E-35: body text weight is 450', () => {
    expect(rule(src('ui/Text/Text.module.css'), '.text')).toContain('font-weight: 450');
  });

  it('E-37: table counts and lineage meta are sans', () => {
    expect(rule(src('ui/DataTable/DataTable.module.css'), '.selCount')).not.toContain('font-mono');
    const lin = src('features/datasets/detail/LineageTab.module.css');
    expect(rule(lin, '.meta')).not.toContain('font-mono');
    expect(rule(lin, '.dates')).not.toContain('font-mono');
  });

  it('E-38: a stat label is 600 secondary', () => {
    const label = rule(src('ui/StatStrip/StatStrip.module.css'), '.label');
    expect(label).toMatch(/font-weight:\s*600/);
    expect(label).toMatch(/color:\s*var\(--text-secondary\)/);
  });

  it('E-40: the queue page uses StatStrip', () => {
    const t = src('features/experiments/queue/QueuePage.tsx');
    expect(t).toContain('<StatStrip');
    expect(t).not.toContain('function Stat(');
  });

  it('E-42 (reversed by cv4 F1): pages share one width and padding, and the constrained page is centred', () => {
    const layout = src('features/shell/layout.module.css');
    expect(layout).not.toMatch(/\.narrow\b/);
    // cv4 F1, owner 2026-11-12: "it should be centered like before" (Projects, Admin, Project settings, Auto-analysis)
    expect(rule(layout, '.constrained')).toMatch(/margin-inline:\s*auto/);
    expect(rule(layout, '.fullWidth')).not.toMatch(/margin/);
    const pad = (s: string) => (rule(layout, s).match(/padding[^;]*;/g) ?? []).join(' ');
    expect(pad('.fullWidth')).toBe(pad('.constrained'));
    expect(read(join(SRC, 'styles/tokens.css'))).not.toContain('--page-narrow-w');
    expect(rule(src('features/runs-list/ChartsPage.module.css'), '.screen')).toMatch(
      /padding:\s*var\(--space-lg\)/,
    );
    // shim: shell/layout.ts keeps a deprecated narrow container until the cv3-shim removal
    expect(src('features/shell/layout.ts')).not.toMatch(/export const narrow\b/);
  });

  it('E-43: page sections sit --space-lg apart', () => {
    const lg = /gap:\s*var\(--space-lg\)/;
    const checks: [string, string[]][] = [
      ['features/feedback/feedback.module.css', ['.page', '.stackCol', '.split']],
      ['features/live/worker.module.css', ['.grid', '.settingsRow']],
      ['features/live/live.module.css', ['.page']],
      ['features/datasets/detail/SettingsTab.module.css', ['.grid', '.side']],
    ];
    for (const [p, sels] of checks) for (const s of sels) expect(rule(src(p), s), `${p} ${s}`).toMatch(lg);
  });

  it('E-45: a project card wraps its name and pins its role tag', () => {
    const t = src('features/shell/projects/ProjectsPage.tsx');
    const card = fnBody(t, 'ProjectCard');
    expect(card).toContain('<');
    expect(card).not.toContain('truncate');
    expect(rule(src('features/shell/projects/ProjectsPage.module.css'), '.role')).toMatch(
      /align-self:\s*flex-start/,
    );
  });

  it('E-46: run hero facts wrap and spread', () => {
    const css = src('features/run-detail/components/RunHero.module.css');
    const facts = rule(css, '.facts');
    expect(facts).toMatch(/grid-template-columns:\s*repeat\(7, auto\)/);
    expect(facts).toMatch(/justify-content:\s*space-between/);
    const value = rule(css, '.factValue');
    expect(value).not.toMatch(/text-overflow:\s*ellipsis/);
    expect(value).not.toMatch(/white-space:\s*nowrap/);
    expect(value).toMatch(/overflow-wrap:\s*anywhere/);
  });

  it('E-47: a run name wraps in the runs table', () => {
    const t = src('features/runs-list/cells.tsx');
    const body = fnBody(t, 'RunNameCell');
    expect(elements(body, ['RunName']).some((e) => /className=\{styles\.runNameWrap\}/.test(e.attrs))).toBe(
      true,
    );
    const css = src('features/runs-list/cells.module.css');
    const wrap = rule(css, '.runName > .runNameWrap');
    expect(wrap).toMatch(/white-space:\s*normal/);
    expect(wrap).toMatch(/overflow-wrap:\s*anywhere/);
    expect(rule(css, '.runLink')).not.toMatch(/text-overflow:\s*ellipsis/);
  });

  it('E-48: focus is the green ring', () => {
    none(grep(shippedCss, /outline:\s*var\(--focus-ring\)/));
    const row = rule(src('features/reviews/ReviewRow.module.css'), '.row:has(.main:focus-visible)');
    expect(row).toMatch(/outline:\s*2px solid var\(--accent-primary\)/);
    expect(row).toMatch(/outline-offset:\s*-2px/);
  });

  it('E-49: a focused row draws its edge past folded and collapsed cells', () => {
    const css = src('ui/DataTable/DataTable.module.css');
    expect(rule(css, '.tr:focus-visible td[data-collapsed] + td')).toContain(
      'inset 2px 0 0 var(--accent-primary)',
    );
    expect(
      rule(css, '.bodyHost[data-scroll-end] .tr:focus-visible .td[data-fold]:not(:has(.fold[data-open]))'),
    ).toContain('inset -2px 0 0 var(--accent-primary)');
  });

  it('E-52: live day numbers are a StatStrip with green hover links', () => {
    const t = src('features/live/components/DayNumbers.tsx');
    expect(t).toContain('StatStrip');
    expect(t).not.toContain('StatTiles');
    expect(t).not.toContain('data-tone');
    const css = src('features/live/live.module.css');
    expect(rule(css, '.tiles a:hover')).toMatch(/color:\s*var\(--accent-primary\)/);
    expect(css).not.toMatch(/\.tiles a\[data-tone/);
  });
});

describe('cv4 family F (owner review 2026-11-12): shared recipes', () => {
  const ui = (name: string) => stripComments(src(`ui/${name}/${name}.module.css`));
  const tokens = () => read(join(SRC, 'styles/tokens.css'));

  it('F2: the table body is square under a toolbar and over a footer (flush corner)', () => {
    const css = ui('DataTable');
    expect(rule(css, '.toolbar ~ .bodyHost')).toMatch(/border-start-start-radius:\s*0/);
    expect(rule(css, '.bodyHost:has(~ .footer)')).toMatch(/border-end-start-radius:\s*0/);
  });

  it('F4: row primary text turns accent on row hover or keyboard focus, never underlined', () => {
    const base = stripComments(read(join(SRC, 'styles/base.css')));
    expect(base).toMatch(/:is\(tr, \[role='row'\]\):is\(:hover, :focus-visible, :has\(:focus-visible\)\)/);
    expect(base).toMatch(
      /\[data-row-primary\][^{]*\{\s*color:\s*var\(--accent-primary\);\s*text-decoration:\s*none;/,
    );
    expect(src('ui/DataTable/DataTable.tsx')).toContain('data-row-primary=');
    expect(src('ui/DataTable/types.ts')).toContain('primary?: boolean');
    expect(src('ui/EntityTag/EntityTag.tsx')).toContain('data-row-primary=""');
  });

  it('F5: one dropdown, no native <select> in ui; the open trigger takes the accent edge', () => {
    none(grep(under(shippedTsx, 'ui/'), /<select\b/));
    expect(src('ui/Pagination/Pagination.tsx')).toContain('<Select');
    expect(rule(ui('Select'), ".trigger[aria-expanded='true']")).toMatch(
      /border-color:\s*var\(--accent-primary\)/,
    );
    expect(rule(ui('Select'), '.trigger[data-hovered]')).toMatch(/background:\s*var\(--control-fill-hover\)/);
    expect(rule(ui('MultiSelect'), '.trigger[data-hovered]')).toMatch(
      /background:\s*var\(--control-fill-hover\)/,
    );
  });

  it('F6, cv5 H1: a neutral button is raised by fill and a top highlight, never outlined; hover lightens it', () => {
    for (const t of [
      '--button-fill:',
      '--button-fill-hover:',
      '--button-fill-pressed:',
      '--button-highlight:',
      '--button-depth:',
      '--button-text:',
    ])
      expect(tokens(), t).toContain(t);
    const css = ui('Button');
    const rest = rule(css, '.button');
    expect(rest).toMatch(/background:\s*var\(--button-fill\)/);
    expect(rest).toMatch(/box-shadow:\s*var\(--button-depth\)/);
    expect(rest).toMatch(/color:\s*var\(--button-text\)/);
    expect(rules(css, '.button[data-hovered]').join('\n')).toMatch(/var\(--button-fill-hover\)/);
    // depth by fill, not by outline (owner 2026-11-13): no variant draws a 1px edge ring
    expect(css).not.toMatch(/inset 0 0 0 1px/);
    expect(tokens()).not.toContain('--button-edge');
    // cv5 Y14: an open panel's button keeps the hover look (React Aria also marks it pressed, so the rule comes after)
    const open = css.indexOf(".button[data-variant='neutral'][aria-expanded='true']");
    expect(open).toBeGreaterThan(css.indexOf('.button[data-pressed]'));
    expect(rule(css, ".button[data-variant='neutral'][aria-expanded='true']")).toMatch(
      /var\(--button-fill-hover\)/,
    );
    for (const v of ['accent', 'meta', 'primary', 'danger'])
      expect(css, v).toContain(`.button[data-variant='${v}'][aria-expanded='true']`);
    // cv5 Y7: a button reads as a button on the page ground: one fill step up and a visible top highlight
    expect(tokens()).toMatch(/--button-fill:\s*var\(--bg-active\)/);
    expect(tokens()).toMatch(
      /--button-highlight:\s*color-mix\(in srgb, var\(--text-primary\) (8|9|10)%, transparent\)/,
    );
    expect(tokens()).toMatch(/--control-edge:\s*color-mix\(in srgb, var\(--text-primary\) 4%, transparent\)/);
  });

  it('F7/F8, cv5 H1: wells share --control-fill and a translucent hairline; a report body makes the fills relative', () => {
    for (const n of ['Select', 'MultiSelect', 'TextField', 'SegmentedControl', 'Textarea'])
      expect(ui(n), n).not.toMatch(/background:\s*var\(--bg-elevated\)/);
    expect(rule(ui('SegmentedControl'), '.segmented')).toMatch(/background:\s*var\(--control-fill\)/);
    expect(rule(ui('TextField'), '.control')).toMatch(/background:\s*var\(--control-fill\)/);
    expect(tokens()).toMatch(/--control-fill:\s*var\(--bg-elevated\)/);
    expect(tokens()).toMatch(
      /--control-edge:\s*color-mix\(in srgb, var\(--text-primary\) \d+%, transparent\)/,
    );
    const body = rule(ui('ReportSection'), '.body');
    expect(body).toMatch(/--control-fill:\s*color-mix\(in srgb, var\(--text-primary\) \d+%, transparent\)/);
    expect(body).toMatch(/--button-fill:\s*color-mix\(in srgb, var\(--text-primary\) \d+%, transparent\)/);
    expect(body).not.toMatch(/--control-edge/);
  });

  it('F10: three report title roles in three steps (section > subsection > card title)', () => {
    const px = (t: string) => Number(tokens().match(new RegExp(`${t}:\\s*(\\d+)px`))?.[1]);
    expect(px('--font-section')).toBeGreaterThan(px('--font-subsection'));
    expect(px('--font-subsection')).toBeGreaterThan(px('--font-card-title'));
    expect(px('--font-card-title')).toBeGreaterThan(px('--font-md'));
    expect(ui('ReportSection')).toMatch(/\.section \.head \.title \{[^}]*var\(--font-section\)/);
    expect(ui('Subsection')).toMatch(/\.sub \.head \.title \{[^}]*var\(--font-subsection\)/);
    expect(rule(stripComments(src('ui/Card/CardTitle.module.css')), '.title')).toMatch(
      /var\(--font-card-title\)/,
    );
  });

  it('G1: headings stay in proportion to the 12-13px frame, and a drawer part sits under the drawer title', () => {
    const px = (t: string) => Number(tokens().match(new RegExp(`${t}:\\s*(\\d+)px`))?.[1]);
    // one section heading size app-wide (SectionHeader --font-xl, ReportSection --font-section)
    expect(px('--font-section')).toBe(px('--font-xl'));
    expect(px('--font-title')).toBeGreaterThan(px('--font-section'));
    expect(px('--font-title')).toBeLessThanOrEqual(18);
    expect(px('--font-stat')).toBeLessThanOrEqual(22);
    // Subsection size="compact" (item pane parts) is --font-md, under the --font-lg pane / drawer title
    expect(ui('Subsection')).toMatch(/\.sub\[data-size='compact'\] \.head \.title \{[^}]*var\(--font-md\)/);
    expect(src('features/run-detail/components/items/pane/blocks.tsx')).toMatch(
      /<Subsection\s+size="compact"/,
    );
    expect(px('--font-lg')).toBeGreaterThan(px('--font-md'));
  });

  it('F11: one row ladder, and first-cell rails survive a collapsed select column', () => {
    const css = ui('DataTable');
    expect(tokens()).toContain('--row-hover:');
    expect(tokens()).toContain('--row-selected:');
    expect(rule(css, '.tr:hover')).toMatch(/--row-base:\s*var\(--row-hover\)/);
    expect(rule(css, '.childRow:hover')).toMatch(/--row-base:\s*var\(--row-hover\)/);
    expect(rule(css, '.tr[data-selected]')).toMatch(/var\(--row-selected/);
    // every first-cell rail also names the first visible cell after a collapsed (0px) select cell
    expect(css).not.toMatch(/td:first-child(?!:not\(\[data-collapsed\]\))/);
    expect(rule(css, '.rowActions')).not.toMatch(/opacity/);
  });

  it('F12: CountTile is the one count badge, with a danger tone', () => {
    expect(src('ui/CountTile/CountTile.tsx')).toContain("tone?: 'danger'");
    expect(ui('CountTile')).toContain(".tile[data-tone='danger']");
  });

  it('F14: no shared component prints a resting "All changes saved"', () => {
    none(grep(under(shippedTsx, 'ui/'), /All changes saved/));
  });

  it('sticky bars over a table use the --z-sticky-bar token', () => {
    expect(tokens()).toMatch(/--z-sticky-bar:\s*\d+;/);
  });
});

describe('cv4 family G (fix round after the merge): cross-agent recipes', () => {
  const css = (p: string) => stripComments(src(p));
  const tokens = () => read(join(SRC, 'styles/tokens.css'));

  it('X1: run page card titles use CardTitle, no temporary title role', () => {
    none(grep(under(shippedCss, 'features/run-detail/'), /var\(--font-card-title,/));
    for (const f of [
      'features/run-detail/components/latency/StepTimings.tsx',
      'features/run-detail/components/latency/TimeBudget.tsx',
      'features/run-detail/components/panels/DeepTab.tsx',
      'features/run-detail/components/charts/ChartCard.tsx',
    ])
      expect(src(f), f).toContain('<CardTitle');
  });

  it('X4: a save row has no resting state text by default', () => {
    expect(src('features/shell/settings/SettingsCard.tsx')).toMatch(/savedText = '',/);
  });

  it('X6: a wrapping column follows the density and does not force the tall row', () => {
    const dt = src('ui/DataTable/DataTable.tsx');
    expect(dt).toContain('const tall = visible.some((c) => c.secondary);');
    expect(dt).toMatch(/WRAP_LINES[^=]*=\s*\{ compact: 1, regular: 2, comfortable: 5 \}/);
    expect(
      rule(css('ui/DataTable/DataTable.module.css'), '.table[data-wrap-tall] > .tbody > tr > td'),
    ).toMatch(/height:/);
  });

  it('X7, X8: an active row without focus; a fold only when the overflow covers it; one handle', () => {
    expect(src('ui/DataTable/DataTable.tsx')).toContain('activeKey?: Key | null;');
    expect(src('ui/DataTable/DataTable.tsx')).toContain('rest >= foldW - 1');
    const dt = css('ui/DataTable/DataTable.module.css');
    expect(dt).toContain('.tbody:not(:has(> .tr:hover)) > .tr[data-focused] .foldHandle');
    expect(dt).not.toMatch(/\n\.tr\[data-focused\] \.rowMenuHandle/);
  });

  it('X9: the wide Dialog size; no local width override on a dialog', () => {
    expect(src('ui/Dialog/Dialog.tsx')).toContain("'wide'");
    none(grep(shippedCss, /\.(\w+)\.\1\[data-size\]/));
  });

  it('X12, Y10, Y18: the glass of a sticky nav comes from the --glass-* tokens', () => {
    for (const t of ['--glass-mix:', '--glass-blur:', '--glass-saturate:']) expect(tokens(), t).toContain(t);
    for (const f of ['features/run-detail/components/SectionNav.module.css']) {
      expect(css(f), f).toContain('blur(var(--glass-blur)) saturate(var(--glass-saturate))');
      expect(css(f), f).not.toMatch(/^\s*backdrop-filter:\s*blur\(\d/m);
    }
    // Round 19: Compare draws its nav with the run page's bar, so it has the same glass
    expect(src('features/compare/components/CompareBar.tsx')).toContain('<SectionNavBar');
  });

  it('X17, X18: centred page rules and the sticky bar layer', () => {
    expect(rule(css('features/runs-list/OverviewPage.module.css'), '.screen[data-constrained]')).toMatch(
      /margin-inline:\s*auto/,
    );
    expect(rule(css('features/analyzer/blocks/blocks.module.css'), '.rail')).toMatch(
      /z-index:\s*var\(--z-sticky-bar\)/,
    );
  });

  it('Y3: the analyzer rail notice is never cut with an ellipsis', () => {
    expect(rule(css('features/analyzer/blocks/blocks.module.css'), '.railText')).not.toMatch(/text-overflow/);
  });

  it('Y5: dataset save rows end the card body, not a card footer', () => {
    for (const f of ['features/datasets/detail/SettingsTab.tsx', 'features/datasets/detail/AccessTab.tsx'])
      expect(src(f), f).not.toMatch(/footer=\{[^}]*(SaveFooter|saveFooter)/s);
  });

  it('Y14: a React Aria button shows no ring after a pointer choice', () => {
    expect(stripComments(read(join(SRC, 'styles/base.css')))).toContain(
      'button[data-rac]:focus-visible:not([data-focus-visible])',
    );
  });

  it('Y15: a standalone "Read the guide" link is a TextLink', () => {
    none(grep(shippedTsx, /<Link [^>]*>Read the guide<\/Link>/));
  });
});

describe('cv5 family H (owner review 2026-11-13): shared controls and elements', () => {
  it('H6: a button never ends with a chevron; a menu trigger is BarTrigger (the dropdown trigger look)', () => {
    none(grep(shippedTsx, /iconEnd=\{<Icon name="chevron-down"/));
    expect(src('ui/MultiSelect/MultiSelect.tsx')).toContain('export function BarTrigger');
  });

  it('H4: ToggleChips are wells with the control radius (not pills) and a check box for the on state', () => {
    const css = stripComments(src('ui/ToggleChips/ToggleChips.module.css'));
    const chip = rule(css, '.chip');
    expect(chip).toMatch(/border-radius:\s*var\(--control-radius\)/);
    expect(chip).toMatch(/background:\s*var\(--control-fill\)/);
    expect(css).not.toContain('--radius-pill');
    expect(src('ui/ToggleChips/ToggleChips.tsx')).toContain('aria-pressed={pressed}');
    // cv5 Y8: the accent is on the check box only; the on chip body is not washed (it is not a selected segment)
    for (const sel of [".chip[aria-pressed='true']", ".chip[aria-disabled='true']"])
      expect(rules(css, sel).join('\n'), sel).not.toMatch(/background:[^;]*accent/);
    expect(rule(css, ".chip[aria-pressed='true'] .check")).toMatch(/background:\s*var\(--accent-solid\)/);
    // feedback round 2 and 3: variant="plain" has no check box and no edge; an on chip takes a soft wash, in the tone
    // of its option when it has one (a passed pass green, a failed pass red)
    const plainOn = rules(css, ".group[data-variant='plain'] .chip[aria-pressed='true']").join('\n');
    expect(plainOn).not.toMatch(/border-color/);
    expect(plainOn).toMatch(/var\(--tint-soft\)/);
    expect(rules(css, ".group[data-variant='plain'] .chip").join('\n')).toMatch(
      /border-color:\s*transparent/,
    );
    const tonedOn = rules(css, ".group[data-variant='plain'] .chip[data-tone][aria-pressed='true']").join(
      '\n',
    );
    expect(tonedOn).toMatch(
      /background:\s*color-mix\(in srgb, var\(--tone-fill, var\(--tone\)\) var\(--tint-soft\), transparent\)/,
    );
    expect(tonedOn).toMatch(/color:\s*var\(--tone-text\)/);
    expect(src('ui/ToggleChips/ToggleChips.tsx')).toContain("variant === 'check' ? (");
    // cv5 Y9: the chip hint is the shared Tooltip, not a native title
    const tsx = src('ui/ToggleChips/ToggleChips.tsx');
    expect(tsx).toContain('<Tooltip key={o.value} content={hint} isDisabled={!hint}>');
    expect(tsx).not.toMatch(/\btitle=\{/);
  });

  it('H5: the Change log is the shared Timeline; no local timeline markup', () => {
    const tsx = src('features/datasets/detail/LineageTab.tsx');
    expect(tsx).toContain('<Timeline');
    expect(tsx).not.toContain('styles.rail');
    const css = src('features/datasets/detail/LineageTab.module.css');
    expect(css).not.toMatch(/\.rail\b|\.mark\b/);
  });

  it('H3: every JSON view takes the --json-* syntax colours (strings green, keys blue)', () => {
    const tokens = read(join(SRC, 'styles/tokens.css'));
    expect(tokens).toMatch(/--json-string:\s*var\(--accent-primary\)/);
    expect(tokens).toMatch(/--json-key:\s*var\(--accent-secondary\)/);
    const viewer = stripComments(src('ui/JsonViewer/JsonViewer.module.css'));
    for (const [cls, t] of [
      ['.key', 'key'],
      ['.string', 'string'],
      ['.number', 'number'],
      ['.boolean', 'boolean'],
      ['.null', 'null'],
      ['.punct', 'punct'],
    ] as const)
      expect(rule(viewer, cls), cls).toContain(`var(--json-${t})`);
    const editor = stripComments(src('features/datasets/components/FieldEditor.module.css'));
    for (const [cls, t] of [
      ['.tokKey', 'key'],
      ['.tokStr', 'string'],
      ['.tokNum', 'number'],
      ['.tokLit', 'boolean'],
      ['.tokNull', 'null'],
    ] as const)
      expect(rule(editor, cls), cls).toContain(`var(--json-${t})`);
  });
});

describe('cv5 family G (fix round after the merge): area recipes', () => {
  const doc = read(join(SRC, '../../docs/DESIGN_LANGUAGE.md'));

  it('Z3: Timeline reveals row actions and aligns the mark through props, not caller selectors', () => {
    const css = stripComments(src('ui/Timeline/Timeline.module.css'));
    expect(css).toContain('.timeline[data-reveal-actions]');
    expect(css).toContain(".timeline[data-mark-align='start'] .rail");
    expect(css).toContain(".event[data-active] .mark:not([data-tone='neutral'], [data-dot])");
    expect(stripComments(src('features/analyzer/guidance/rules.module.css'))).not.toMatch(
      /\[data-key\]|\[data-active\]/,
    );
  });

  it('Z6: dated event lists about one entity are the shared Timeline (no local list CSS)', () => {
    for (const p of [
      'features/datasets/item/ItemHistoryTab.tsx',
      'features/feedback/RequestPage.tsx',
      'features/run-detail/components/RunPanels.tsx',
      'features/live/components/worker/HistoryBlock.tsx',
      'features/reviews/DetailPane.tsx',
    ])
      expect(src(p), p).toContain('<Timeline');
    expect(src('features/datasets/item/ItemHistoryTab.module.css')).not.toMatch(
      /\.versionCard\b|\.revision\b/,
    );
    expect(src('features/feedback/feedback.module.css')).not.toMatch(/\.eventHead\b|\.events\b/);
    expect(src('features/run-detail/components/RunPanels.module.css')).not.toMatch(/\.entryHead\b/);
    expect(src('features/live/worker.module.css')).not.toMatch(/\.versionMeta\b/);
    expect(src('features/reviews/DetailPane.module.css')).not.toMatch(/\.histWhen\b/);
  });

  it('Z2: a bar Select that always shows its value has the label-and-value cap; no local stopgap', () => {
    expect(src('ui/Select/Select.tsx')).toContain("data-show-value={showValue === 'always'");
    expect(stripComments(src('ui/MultiSelect/MultiSelect.module.css'))).toContain(
      ".trigger[data-variant='bar'][data-show-value]",
    );
    expect(stripComments(src('features/analyzer/blocks/blocks.module.css'))).not.toContain(
      "[data-variant='bar']",
    );
  });

  it('Z4 / K1: the analyzer metrics are ToggleChips named by the visible Metrics label', () => {
    const t = src('features/analyzer/blocks/RunHeader.tsx');
    expect(t).toContain('<ToggleChips');
    expect(t).toContain('aria-labelledby={metricsLabelId}');
    expect(t).not.toContain('MultiSelect');
  });

  it('K5: the analyzer model is a labelled bar Select that always shows its value', () => {
    const t = src('features/analyzer/blocks/ActionRail.tsx');
    expect(t).toContain('label="Analyzer model"');
    expect(t).toContain('showValue="always"');
    expect(doc).toContain('No rule above\n  the bar (cv5 K5)');
  });

  it('Y1: the main action of the action rail is the primary button', () => {
    const t = src('features/analyzer/blocks/ActionRail.tsx');
    // the Analyze start button, View run (done) and Analyze again (failed) are primary
    expect(t).toMatch(/variant="primary"\s+onPress=\{\(\) => void ws\.analyze\(\)\}/);
    expect(t).toContain(
      '<Button size="sm" variant="primary" onPress={runner.dismiss} className={s.railPrimary}>',
    );
    const full = t.slice(0, t.indexOf('export function CompactJobRail'));
    expect(full).not.toContain('variant="accent"');
    expect(doc).toContain('Exactly one primary button per state');
    expect(doc).not.toContain('Exactly one accent button per state');
  });

  it('Y2: the Rules draft has one solid green button: Add rule primary, Publish accent', () => {
    expect(src('features/analyzer/guidance/RuleEditor.tsx')).toMatch(
      /variant="primary"[\s\S]{0,400}?Add rule/,
    );
    expect(src('features/analyzer/guidance/RulesPanel.tsx')).toMatch(
      /variant="accent"[\s\S]{0,300}?Publish\s*<\/Button>/,
    );
    expect(doc).toContain('the commit of that view\n  ("Publish") is the accent button');
  });

  it('Y6: no count or value in parentheses on an analyzer control', () => {
    const rules = src('features/analyzer/guidance/RulesPanel.tsx');
    expect(rules).not.toMatch(/Project documents \(|Choose examples \(/);
    expect(rules).toContain('Project documents<CountTile>{enabledDocs}</CountTile>');
    expect(src('features/analyzer/blocks/PromptContents.tsx')).not.toMatch(/Choose metadata \(/);
    expect(doc).toContain('a button that opens a picker reads "Label · value"');
  });

  it('Y11: an input mapping row has no chevron between the label and the dropdown', () => {
    expect(src('features/analyzer/blocks/FieldsMapping.tsx')).not.toMatch(/<Icon name="next"/);
    expect(doc).toContain('no chevron between them (cv5 Y11');
  });

  it('Y12: a toned mark on the selected Timeline row sits on a solid dark base', () => {
    const css = stripComments(src('ui/Timeline/Timeline.module.css'));
    expect(css).toMatch(
      /\.event\[data-active\] \.mark:not\(\[data-tone='neutral'\], \[data-dot\]\) \{[^}]*background:\s*color-mix\(in srgb, var\(--mark\) \d+%, var\(--bg-void\)\)/,
    );
    expect(rule(css, '.timeline[data-selectable] .event[data-active]')).toMatch(
      /background:\s*var\(--row-selected\)/,
    );
  });

  it('Y13: the bar trigger dot has equal space on both sides; (D11 B) the Items toolbar shows no count', () => {
    const ms = src('ui/MultiSelect/MultiSelect.tsx');
    expect(ms).toContain('<span className={styles.triggerSep}>·</span>');
    expect(ms).not.toContain('>· {value}<');
    // D11 B (round 26): "a toolbar has no count" (C152) — the count is a screen-reader status only
    const bar = src('features/run-detail/components/items/ItemsToolbar.tsx');
    expect(bar).toContain('className={styles.srOnly}');
    expect(bar).toContain('role="status"');
  });

  it('Y15: the field expand dialog is as high as the value (a low editor floor)', () => {
    const css = stripComments(src('features/datasets/components/FieldEditor.module.css'));
    for (const sel of ['.expandBody .textarea', '.expandBody > .pre'])
      expect(rule(css, sel), sel).toMatch(/min-height:\s*96px/);
    expect(doc).toContain('so a 3-line value opens a short dialog');
  });

  it('K3: the prompt pane shows a quiet change status, not a spinner', () => {
    const t = src('features/analyzer/blocks/PromptPane.tsx');
    expect(t).toContain('No change to the prompt');
    expect(t).not.toContain('<Spinner');
    expect(doc).toContain('**Prompt pane (cv5 K3):**');
  });

  it('L2 / L3 / Z5: rule versions are a Timeline with icon marks; a released version is read-only', () => {
    const t = src('features/analyzer/guidance/RulesPanel.tsx');
    expect(t).toContain('<Timeline');
    expect(t).toContain("icon: live ? 'star' : v.status === 'draft' ? 'edit' : 'check'");
    expect(t).toContain('markAlign="start"');
    expect(t).toContain('Read-only');
    expect(t).toContain('Create draft from v');
    expect(doc).toContain('**Rule versions (cv5 L2, L3, Z5):**');
  });

  it('M2: a live source environment is a StateTag in the environment tone', () => {
    expect(src('features/live/components/EnvironmentTag.tsx')).toContain('<StateTag');
    expect(src('features/live/lib/environment.ts')).toContain('export function environmentTone');
    expect(doc).toContain('The environment of a live source is a StateTag (cv5 M2)');
  });

  it('M3: a dataset alias reads @alias with its tooltip', () => {
    expect(src('features/run-detail/components/DatasetChip.tsx')).toContain(
      'Alias ${alias}: a name that points at',
    );
    expect(doc).toContain('An alias segment is written `@alias`');
    // cv5 Y5: one alias form; the dataset tag hint is the shared Tooltip; the switcher rows show the aliases
    const chip = src('features/run-detail/components/DatasetChip.tsx');
    expect(chip).toContain('<Tooltip content={aliasTitle(alias, version)}>');
    expect(chip).not.toContain('title={aliasTitle(');
    expect(chip).not.toContain('`aliases: ${');
    const sw = src('features/datasets/components/VersionSwitcher.tsx');
    expect(sw).toContain('<AliasTags version={v} />');
    expect(sw).toContain('{`@${a}`}');
    expect(src('ui/EntityTag/EntityTag.tsx')).toContain('{`@${a}`}');
    expect(doc).toContain('One alias\n  form everywhere (cv5 Y5)');
  });

  it('M4: the Experiments table draws no live rail (the Status column shows the step)', () => {
    expect(src('features/experiments/list/ExperimentsPage.tsx')).not.toContain('rowState');
    expect(doc).toContain('`live` is\n  not drawn when a Status column already shows the live step');
  });

  it('M5 / Z7: a problem count in a line of counts is a count tag in its tone; neutral counts stay text', () => {
    const jobs = src('features/experiments/list/ExperimentsPage.tsx');
    expect(jobs).toContain('<Tag kind="count" tone="danger" data-count="failed">');
    expect(jobs).toContain('<Tag kind="count" tone="warning" data-count="cancelled">');
    const strip = src('features/experiments/detail/QueueStrip.tsx');
    expect(strip).toContain('<Tag kind="count" tone="warning">');
    expect(strip).not.toContain('{row.blocked} blocked\n                {row.position');
    const remote = src('features/experiments/queue/RemoteQueueSection.tsx');
    expect(remote).not.toContain("· {plural(env.orphan_count, 'orphan')} · {env.stale_count} stale");
    expect(remote.match(/<Tag kind="count" tone="warning">/g)?.length).toBe(2);
  });

  it('Z11: with a run open the prompt pane column belongs to the shell, on every tab', () => {
    const shell = src('features/analyzer/RunShell.tsx');
    expect(shell).toContain('className={s.paneSlot}');
    expect(src('features/analyzer/RunAnalyze.tsx')).toContain('createPortal(');
    expect(stripComments(src('features/analyzer/analyzer.module.css'))).toContain('.shell[data-pane]');
    expect(src('api/analysis.ts')).toContain('qc.invalidateQueries({ queryKey: PREVIEW_KEY })');
    expect(doc).toContain('two columns on every tab');
  });

  it('Z8: the Experiments description wraps to two lines, no cut', () => {
    expect(src('features/experiments/list/ExperimentsPage.tsx')).toContain('secondaryLines={2}');
    expect(stripComments(src('ui/DataTable/cells/cells.module.css'))).toContain('.secondary[data-lines]');
  });
});

describe('cv5 family Q (owner review 2026-11-14): the prompt pane', () => {
  const doc = read(join(SRC, '../../docs/DESIGN_LANGUAGE.md'));

  it('Q1: with the pane on screen the target is a quiet line, not a dropdown', () => {
    const pane = src('features/analyzer/blocks/PromptPane.tsx');
    expect(pane).not.toContain('<Select');
    expect(pane).toContain('data-testid="prompt-pane-target"');
    expect(src('features/analyzer/blocks/PreviewDrawer.tsx')).toContain('label="Previewed target"');
    expect(doc).toContain('with the pane on screen there is no target\n  dropdown');
  });

  it('Q2: the prompt is rendered from the builder markers, with a Raw view and the JSON colours', () => {
    const messages = src('features/analyzer/blocks/PromptMessages.tsx');
    expect(messages).toContain('<SegmentedControl');
    expect(messages).toContain("'qym:prompt-view'");
    expect(src('features/analyzer/blocks/PromptDocument.tsx')).toContain('<JsonText');
    expect(src('features/analyzer/model/promptDoc.ts')).toContain('EVALUATION ITEM DATA');
    const css = stripComments(src('features/analyzer/blocks/promptDoc.module.css'));
    expect(css).toContain('border-inline-start: 3px solid var(--accent-primary)');
    expect(css).toContain('max-width: var(--field-measure)');
    expect(css).toContain('background: var(--bg-elevated)');
    expect(stripComments(src('ui/JsonViewer/JsonViewer.module.css'))).toContain('var(--json-key)');
    expect(doc).toContain('The rendered\n  view hides and changes no character');
  });

  it('Q4: each Prompt contents switch is named as its prompt section and marks it; no Error switch', () => {
    const contents = src('features/analyzer/blocks/PromptContents.tsx');
    expect(contents).toContain('onHoverChange={peek}');
    expect(contents).toContain('onFocusChange={peek}');
    expect(contents).not.toMatch(/>\s*Error\s*</);
    const map = src('features/analyzer/model/contents.ts');
    expect(map).toContain("label: 'Metric metadata'");
    expect(map).toContain("key: 'SELECTED METRIC METADATA'");
    expect(src('features/analyzer/model/mapping.ts')).toContain('`metric_metadata.${path}`');
    const css = stripComments(src('features/analyzer/blocks/promptDoc.module.css'));
    expect(css).toContain('.section[data-peek]');
    // cv5 N: the outline row and the document's note line say it (model/outline.ts)
    expect(css).toContain('.noteLine');
    expect(src('features/analyzer/model/outline.ts')).toContain("'not sent'");
    expect(doc).toContain('A\n  switched-off section is never silently missing');
  });

  it('N (owner 2026-11-14: "this navbar sucks!!"): the outline is one tree, a rail when wide, a location menu when narrow', () => {
    const messages = src('features/analyzer/blocks/PromptMessages.tsx');
    // wide: a list of buttons, the section in view aria-current
    expect(messages).toContain("aria-current={active === rowKey(r) ? 'location' : undefined}");
    // narrow and the drawer: the one dropdown trigger look and the shared menu, the current row checked
    expect(messages).toContain('<BarTrigger');
    expect(messages).toContain('<DropdownMenu');
    expect(messages).toContain('selectedId={rowKey(active)}');
    expect(src('features/analyzer/blocks/PromptPreview.tsx')).toContain('form="menu"');
    const css = stripComments(src('features/analyzer/blocks/promptDoc.module.css'));
    expect(css).toMatch(
      /\.railRow\[aria-current\] \{[^}]*border-inline-start-color: var\(--accent-primary\)/,
    );
    expect(css).toMatch(/\.railRow\[data-depth='1'\] \{[^}]*padding-inline-start/);
    // the wrapped rows of words are gone
    expect(css).not.toContain('.outlineGroup');
    // a section that is not sent: one quiet line in the document, interface text that no copy takes
    expect(css).toMatch(/\.noteLine \{[^}]*user-select: none/);
    expect(src('features/analyzer/blocks/PromptDocument.tsx')).toContain('data-ui-note');
    expect(doc).toContain('The outline (cv5 N');
  });

  it('Q5: a slider never spans a section', () => {
    const css = stripComments(src('ui/Slider/Slider.module.css'));
    expect(css).toContain('.slider:not([data-layout]) {\n  max-width: 360px;');
    expect(css).toContain('flex: 0 0 var(--slider-track-w)');
    const targets = src('features/analyzer/blocks/Targets.tsx');
    expect(targets).toContain('trackWidth={280}');
    expect(targets).not.toContain('width="100%"');
    expect(doc).toContain('this slider is too wide');
  });

  it('Q6: Add category ends the section header row and opens a dialog; search heads the list column', () => {
    const panel = src('features/analyzer/guidance/DiagnosisPanel.tsx');
    expect(panel).toMatch(
      /<SectionHeader\s+title="Diagnosis categories"[\s\S]*?aside=\{[\s\S]*?Add category/,
    );
    expect(panel).toContain('<FormDialog');
    expect(panel).not.toContain('label="New category name"');
    expect(stripComments(src('features/analyzer/guidance/diagnosis.module.css'))).toContain(
      'grid-template-columns: minmax(180px, 260px) minmax(0, 1fr);',
    );
    expect(doc).toContain('why is add category there?');
  });

  it('Q7: the approved examples picker is an xl dialog with one filter row and a compact confidence range', () => {
    expect(stripComments(src('ui/Dialog/Dialog.module.css'))).toContain(
      ".modal[data-size='xl'] {\n  width: 1200px;",
    );
    const picker = src('features/analyzer/guidance/ExamplePicker.tsx');
    expect(picker).toContain('size="xl"');
    expect(picker).toContain('triggerVariant="bar"');
    expect(picker).toContain('className={s.range}');
    expect(picker).not.toContain('<SegmentedControl');
    expect(stripComments(src('features/analyzer/guidance/examples.module.css'))).not.toContain(
      'max-height: 40vh',
    );
    expect(doc).toContain('the modal needs more\n  space!');
  });

  it('Q3: a splitter sets the pane width, remembered, the same on every tab', () => {
    const shell = src('features/analyzer/RunShell.tsx');
    expect(shell).toContain('<PaneResizer');
    expect(shell).toContain("'--pane-w'");
    const resizer = src('features/analyzer/PaneResizer.tsx');
    expect(resizer).toContain('role="separator"');
    expect(resizer).toContain('aria-valuenow=');
    expect(src('features/analyzer/paneWidth.ts')).toContain("'qym:analyzer-pane-width'");
    const css = stripComments(src('features/analyzer/analyzer.module.css'));
    expect(css).toContain('var(--pane-w, min(36%, 760px))');
    expect(css).toContain('.resizer:hover::before');
    expect(doc).toContain('a size slider between it and the\nmain section');
  });
});

describe('item pane (DESIGN_LANGUAGE §3.6 "Item pane")', () => {
  const PANE = 'features/run-detail/components/items/pane/';
  const CPANE = 'features/compare/components/items/pane/';
  const css = stripComments(src(`${PANE}pane.module.css`));
  const ccss = stripComments(src(`${CPANE}comparePane.module.css`));
  const paneTsx = under(shippedTsx, PANE, CPANE);

  it('P-01: JSON colours are the --json-* tokens, in the fields view and in the raw view', () => {
    expect(rule(css, '.key')).toContain('var(--json-key)');
    expect(rule(css, '.scalar')).toContain('var(--json-string)');
    for (const [kind, token] of [
      ['number', 'number'],
      ['boolean', 'boolean'],
      ['null', 'null'],
    ] as const)
      expect(css).toMatch(
        new RegExp(`\\.scalar\\[data-kind='${kind}'\\][^{]*\\{[^}]*var\\(--json-${token}\\)`),
      );
    for (const t of ['key', 'string', 'number', 'boolean', 'null', 'punct'] as const)
      expect(css, t).toMatch(new RegExp(`\\.code \\[data-t='${t}'\\][^{]*\\{[^}]*var\\(--json-${t}\\)`));
    // no colour of an older palette for a value (purple and indigo chart colours)
    for (const sheet of [css, ccss]) expect(sheet).not.toMatch(/var\(--chart-\d\)|--accent-tertiary/);
  });

  it('P-02: the pane sets no control fill; it uses the inset-card tokens and the row ladder', () => {
    for (const sheet of [css, ccss, stripComments(src(`${CPANE}issues.module.css`))]) {
      expect(sheet).not.toMatch(/\.onFill|\.moreRows/);
      expect(sheet).not.toContain('--bg-selected');
      // no selector reaches into a control (a line that ends a selector and names an element)
      expect(sheet).not.toMatch(/^[^\n;]*\b(button|input|textarea)\b[^\n;]*\{$/m);
      expect(sheet).not.toMatch(/linear-gradient|radial-gradient|infinite/);
    }
    expect(rule(css, '.body')).toContain(
      '--button-fill: color-mix(in srgb, var(--text-primary) 10%, transparent)',
    );
    expect(rule(css, '.mrow[data-editing]')).toContain('var(--row-selected)');
    expect(css).not.toMatch(/:hover[^{]*\{[^}]*transform/);
  });

  it('P-03: an icon action is the plain icon action with a tooltip; only the score edit of a row is a tile; no Langfuse link', () => {
    const actions = src(`${PANE}actions.tsx`);
    // §3.1 Icon action: no tile by default; the tile is for a row action of a table
    expect(actions).not.toMatch(/tile = true/);
    expect(actions).toContain('<Tooltip content={props.label}>');
    none(
      grep(paneTsx, /<IconButton\b/, [`${PANE}actions.tsx`]),
      'An icon action of the pane is <Act> (the icon action + tooltip)',
    );
    expect(src(`${PANE}Frame.tsx`)).toMatch(/<Act label="Close item" icon="close"/);
    // the tiles of the pane: the score edit of a metric row, and nothing else
    const anyTile = (file: string) => (src(file).match(/<Act\s+tile\b/g) ?? []).length;
    // D12-B: both drawers render the one shared MetricGrid, so the tile lives there once; each adapter names it
    expect(anyTile(`${PANE}metrics.tsx`), 'metrics.tsx: one tile').toBe(1);
    expect(src(`${PANE}metrics.tsx`)).toMatch(/<Act\s+tile\s+label=\{r\.editLabel\}/);
    for (const f of [`${PANE}metrics.tsx`, `${CPANE}ComparePane.tsx`])
      expect(src(f)).toMatch(/`Edit the \$\{/);
    for (const f of [`${PANE}Frame.tsx`, `${PANE}blocks.tsx`, `${PANE}values.tsx`, `${CPANE}ComparePane.tsx`])
      expect(anyTile(f), f).toBe(0);
    none(grep(under(shippedTsx, PANE, CPANE, 'features/run-detail/components/traces/'), /[Ll]angfuse/));
  });

  it('P-04: states use the platform primitives (StateTag, count Tag, Flag, ErrorState, Eyebrow, ToggleChips)', () => {
    const frame = src(`${PANE}Frame.tsx`);
    const compare = src(`${CPANE}ComparePane.tsx`);
    expect(frame).toContain('<StateTag tone={tone}>');
    for (const t of [frame, compare]) {
      expect(t).toMatch(/<ErrorState\s+compact/);
      expect(t).not.toMatch(/<StatusMark|<RunStatusBadge/);
    }
    expect(src(`${PANE}metrics.tsx`)).toMatch(/<Tag kind="count" tone="danger" data-count="failed">/);
    expect(compare).toMatch(/<Tag kind="count" tone="danger" data-count="failed">/);
    expect(compare).toMatch(/<Flag tone="info" icon="star" data-part="baseline-tag"/);
    expect(compare).toContain('<ToggleChips');
    expect(compare).not.toContain('aria-pressed={!hidden.has(');
    expect(src(`${PANE}blocks.tsx`)).toContain('<Eyebrow className={s.eyebrow}>');
    // the score edit is the platform editor, not a copy
    expect(src(`${PANE}metrics.tsx`)).toContain('<ScoreEditor');
    expect(src(`${PANE}metrics.tsx`)).not.toContain('useUpdateMetric');
  });

  it('P-04b: the Input, Expected and Output titles are never muted (feedback round 3)', () => {
    // the Eyebrow default is --text-muted; the pane overrides it at any depth under the title, so the folding button
    // that wraps a collapsible title keeps the colour
    expect(rule(css, '.blockHead > .blockTitle .eyebrow')).toMatch(/color:\s*var\(--text-primary\)/);
    expect(rule(css, '.outRowHead > .blockTitle .eyebrow')).toMatch(/color:\s*var\(--text-primary\)/);
    expect(rule(css, ".block:not([data-tone='neutral']) > .blockHead > .blockTitle .eyebrow")).toMatch(
      /color:\s*var\(--tone-text\)/,
    );
    expect(
      rule(css, ".outRow[data-tone]:not([data-tone='neutral']) > .outRowHead > .blockTitle .eyebrow"),
    ).toMatch(/color:\s*var\(--tone-text\)/);
    // no rule of the pane mutes a title of a part
    for (const [sel, body] of allRules(css))
      if (/\.eyebrow/.test(sel)) expect(body, sel).not.toMatch(/--text-(muted|dim)/);
    // the Output row takes the tone of the one output in view, in both drawers
    expect(src(`${PANE}blocks.tsx`)).toMatch(
      /tone=\{!side && passes\.length === 1 \? outputTone\(passes\[0\]!\) : undefined\}/,
    );
    expect(src(`${CPANE}ComparePane.tsx`)).toMatch(
      /tone=\{!side && inView\.length === 1 \? colTone\(inView\[0\]!\) : undefined\}/,
    );
  });

  it('P-05: a row opens the item and is the current row; nothing expands in place', () => {
    const table = src('features/run-detail/components/items/ItemsTable.tsx');
    expect(table).toContain('onRowOpen={(it) => ui.toggleExpanded(it.row.item_id)}');
    expect(table).toContain('activeKey={openId}');
    expect(table).not.toMatch(/renderExpanded|expandOnRowClick/);
    // round 18 (owner note 8): the compare item list is the same DataTable, opened and marked current the same way
    const list = src('features/compare/components/items/ItemList.tsx');
    expect(list).toContain('<DataTable');
    expect(list).toContain('onRowOpen={(it) => onToggle(it.itemId)}');
    expect(list).toContain('activeKey={openId}');
    expect(list).not.toMatch(/aria-expanded|aria-pressed|chevron|renderExpanded|expandOnRowClick/);
    // the sweep rows and the pane's focus return depend on this contract: the row is `#item-<id>`
    expect(list).toContain('id: `item-${it.itemId}`');
    expect(list).toContain("'data-part': 'item-row'");
    // the table draws the hover and the current row: the list has no row style of its own
    const lcss = stripComments(src('features/compare/components/items/ItemList.module.css'));
    expect(lcss).not.toMatch(/\.head\b|--row-hover/);
    // the pane's own open-row style is gone: the table draws its current row
    expect(css).not.toContain('data-item-pane');
  });

  it('P-06: the inline item view is gone', () => {
    for (const f of [
      'features/run-detail/components/items/ItemCard.tsx',
      'features/run-detail/components/items/ItemBar.tsx',
      'features/run-detail/components/items/OutputRegion.tsx',
      'features/run-detail/components/items/MetricMatrix.tsx',
      'features/run-detail/components/items/MetricStrip.tsx',
      'features/run-detail/components/items/PassRail.tsx',
      'features/compare/components/items/ItemDetail.tsx',
      'features/compare/components/items/OutputCard.tsx',
    ])
      expect(exists(f), f).toBe(false);
    none(grep(shippedTs, /buildLangfuseTraceUrl/));
  });

  it('P-07: the loading frame draws the pane blocks and the Metrics head; the recipe is in the design language', () => {
    const frame = src(`${PANE}Frame.tsx`);
    expect(frame).toMatch(/<Block key=\{key\} title=\{title\} tone=\{tone\} part=\{kind\}[^>]*busy>/);
    expect(frame).toContain('<PaneSection key={i} title="Metrics" part="metrics-section">');
    const doc = read(join(SRC, '../../docs/DESIGN_LANGUAGE.md'));
    expect(doc).toContain('- **Item pane** (owner 2026-11-14, "Version 10"');
    expect(doc).toContain('JSON colours\n  are the one token set `--json-*`');
    expect(doc).not.toContain('**Items table header and ItemBar**');
  });
});

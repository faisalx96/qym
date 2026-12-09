# qym Design Language

**The single source of truth for all UI work in this repo.** If you are styling,
editing, or generating anything under `frontend/` (the React app that is the
platform UI, and the SDK-local viewer built from the same sources), follow this
document. It is enforced by `frontend/src/__tests__/design-language.test.ts`
(run by `tests/platform/test_design_language.py`), ESLint and Stylelint —
violations fail CI, so read this before writing CSS, not after.

Scope: everything in `frontend/src/`. The frozen offline export templates in
`packages/platform/qym_platform/export_templates/` are a sanctioned exception
(see section 5).

**How this document is organised.** Section 1 is the vocabulary (tokens, type scale, fonts, spacing); section 2 the
hard rules CI enforces; section 3 the recipes, one per primitive, grouped by purpose; section 4 the page anatomy;
section 5 the sanctioned exceptions; section 6 how a product complaint becomes a measured spec and a verdict; section 7
the design choices that failed and the generic rules that replaced them; section 8 the checks to run before you finish.
When a recipe and a rule disagree, the rule (section 2 or 7) wins and the recipe is the thing to fix.

---

## 1. Vocabulary: design tokens

All colors, sizes, spacing, and fonts come from the `:root` block in
[`tokens.css`](../frontend/src/styles/tokens.css) (shell chrome sizes live in
[`shell.css`](../frontend/src/styles/shell.css), global resets in `base.css`).
The shared scale is defined there only; no other stylesheet may redefine
`--font-*`, `--text-*`, `--bg-*` or `--control-height`.
**Never hardcode a value that has a token.** If you need a value that doesn't
exist, add a token first, then use it.

### Text color ramp

| Token | Value | Contrast (on `--bg-surface`) | Use for | Never for |
|---|---|---|---|---|
| `--text-primary` | `#ededf0` | 14.7:1 | Titles, key values, table content that matters | — |
| `--text-secondary` | `#a8a8ba` | 7.3:1 | Body copy, table cells, descriptions | — |
| `--text-muted` | `#9a9ab2` | 6.3:1 | Labels, meta lines, captions, **table headers**. The minimum color for readable text. | — |
| `--text-dim` | `#6b6b80` | 3.3:1 (below AA) | Placeholders, disabled states, decorative glyphs (chevrons, separators, sort arrows) | **Any readable content**: headers, labels, timestamps, counts, IDs, values |

The dim rule is the one most often violated, and it is absolute: if a human is
expected to read it, it is `--text-muted` or brighter.

Semantic colors (`--success/--warning/--error/--metric-error/--info`), the 5-step score scale
(`--score-1..5`), chart colors (`--chart-1..8`), and accents
(`--accent-primary/secondary/tertiary/tertiary-soft`) are for state and data
encoding — they are not part of the hierarchy ramp and don't substitute for it.
`--info` is the same blue as `--accent-secondary` (one blue). `--role-admin` (gold, `#e0bc4a`) on a `--tint-gold` (17%)
fill is the admin role Tag only (see "Tag" and "Tint recipe"). The gold tone with no fill also draws the reasoning-model
light bulb at the end of a `ModelTag` (17 Nov G2).

Runs error indicators use the original ⚠ glyph: `--error` for task failures and
`--metric-error` for metric failures. Retry counts use ↻ with `--info`.

### Type scale — every element maps to exactly one role

| Role | Token | Size / weight | Color | Notes |
|---|---|---|---|---|
| Page title | `--font-title` | 18px / 600–650 | primary | One per page. No page invents its own title size. |
| Stat / hero value | `--font-stat` | 22px / 700 | primary or score color | Mono, `tabular-nums`. |
| Section heading, modal / empty-state title, mid-tier value | `--font-xl` | 16px / 600–650 | primary | `SectionHeader`; also emphasized inline stats (e.g. drawer aggregates). |
| Report section title | `--font-section` | 16px / 650 | primary | `ReportSection` only (cv4 F10): the biggest of the three report title roles, the same size as every other section heading (G1). |
| Subsection title | `--font-subsection` | 15px / 650 | primary | `Subsection`, with its 3px accent bar (cv4 F10). In a drawer or pane, `Subsection size="compact"` is `--font-md` / 650, a step under the drawer title (G1). |
| Card title | `--font-card-title` | 14px / 600 | primary | `CardTitle` (cv4 F10); a local card title (`ChartCard`) uses the same token. |
| Panel / card heading, drawer title | `--font-lg` | 14px / 600 | primary | Dashboard and chart panels, the `Drawer` title and the item pane prompt. A catalog card name (Projects, Datasets, Factory, Bookmarks groups and notes) is one step up, `--font-xl` 16/650 (owner 2026-12-08). |
| Sub-header, form input | `--font-md` | 13px / 600 | primary | Also form inputs. |
| Body / table cell / code | `--font-base` | 12px / 400 | secondary | |
| Meta / caption / label / **table header** | `--font-sm` | 11px / 400 (labels 600–650) | muted | Uppercase labels get `letter-spacing: 0.05em`. |
| Badge / pill | `--font-xs` | 10px / 650 | semantic | Tag chrome (and the retired Badge) only — nothing else may be 10px. |

**One heading scale across pages** (enforced by `e2e/visual-language/heading-scale.spec.ts`): the page title is
`--font-title` 18/650 (even the visually hidden `h1` of Runs and Charts), a section heading is `--font-xl` 16/650
(`SectionHeader`'s default level; the run, compare, analysis, charts and admin sections), a panel or group heading is
`--font-lg` 14/600 (Overview panels, per-task chart cards, run-detail group titles such as "Response time" and "By pass"),
and a small label is `--font-md` 13/600 uppercase and tracked. No page writes its own heading size.
**Report title roles (cv4 F10, owner 2026-11-12: "this should be the biggest, then smaller, smallest").** On the run and
compare pages three title roles nest in three steps: the `ReportSection` title 16/650 (`--font-section`), the
`Subsection` title 15/650 (`--font-subsection`) and the card title 14/600 (`--font-card-title`, `ui/Card` `CardTitle`:
title, one muted caption directly below it, controls on the title row). A feature sets no title size of its own.
**Proportion to the frame (G1, owner 2026-11-17: "some text feels too big with respect to the whole ui and the side
panel and the skeleton/frame, needs font size consistency").** The frame (sidebar nav, top bar, tables) is 12–13px, so
every step above `--font-md` stays close to it: page title 18, section heading 16 (one size for `SectionHeader` and
`ReportSection`), subsection 15, panel / card heading 14, hero value 22. The steps above `--font-md` were 15/18/22/26
(and 22 for a report section) and read out of proportion to the frame. A role takes its size from the token only, so a
change of proportion is a token change, never a page change.

Major analytical sections use a sentence-case section title (`--font-xl`) followed
by a concise muted `--font-base` description, through the `Section` recipe below. Do not introduce a major section
with an uppercase metadata-style label. The run and compare pages are the exception: their top-level sections are
framed `ReportSection` panels (see "Report section"), reached from the sticky section nav.

**Floor: no readable text below 11px.** 10px is reserved for badge/pill chrome.
Off-scale values (9px, 10.5px, 11.5px, 12.5px, 13.5px, 17px, 20px…)
must snap to the nearest role token.

**Glyph exemption:** decorative glyphs — `×` close buttons, disclosure arrows,
markers, sort hints, emoji, and oversized empty-state icons — use the
`--glyph-*` tokens (`--glyph-md` 20px, `--glyph-lg` 48px), not raw pixels. They
are icons drawn with text, not text. The frozen px inventory in
`design-language.test.ts` (`FROZEN_HARDCODED_SIZES`) starts empty; adding an
entry is a deliberate exemption, named in the commit message.

### Font families

- Body text is weight 450 (Plex Sans is variable, 400 to 700) with font hinting on (no
  `text-rendering: geometricPrecision`): at 400, and with hinting off, 11 to 13px text drew thin and blurred under
  Windows ClearType next to the first qym's Segoe UI (round 10). Explicit weights (500, 600, 650, 700) are unchanged.
  The `Text` primitive uses the body weight 450 unless its variant or weight prop sets another.
- `--font-sans` — everything humans read: names, descriptions, prose, buttons,
  headers, labels.
- `--font-mono` — **data only**: IDs, row numbers, JSON, code, metric/latency
  values, timestamps, version strings. A date in a table cell is the exception, day-only cells included: sans with
  `tabular-nums` (the runs list's Date recipe; round 10: the mono face spread the date and time apart), mono never.
  Date-time values in Live (status line, turns Time, turn header, worker strip) use the same sans tabular recipe.
  A phrase with a count or a time ("23 users", "15 items · 8 runs", "Last turn 17:45", "conversation 004 · turn 3 of
  3", a date) is sans with `tabular-nums`; only a bare id or value is mono. Signed change counts stay mono.
  Never for prose or UI chrome. When in doubt: if it could contain a sentence, it's sans.
- One typeface family, three scripts: **IBM Plex Sans** (Latin), **IBM Plex Sans Arabic** and
  **IBM Plex Mono**, self-hosted as subsetted woff2 in `src/styles/fonts/` (SIL OFL, licence texts beside
  the files; choice and measurements in `docs/internal/ui-migration/redesign2/typeface-study.md`).
  `@font-face` lives in `tokens.css`: `Qym Sans` and `Qym Mono` are Latin-only by `unicode-range`, `Qym Arabic`
  is Arabic-only, so Arabic text in a sans or mono block renders in the Arabic face at its own optical size
  with no `lang` plumbing. All use `font-display: swap`, and `Qym Sans Fallback` / `Qym Mono Fallback`
  (local Arial / Menlo with `size-adjust` and `ascent-override`) keep layout still during the swap.
- The stacks are `--font-sans` and `--font-mono` and nothing else; never name a family in a component.
  DM Sans, Georgia, Google Fonts imports and `@fontsource` packages stay banned (the CI test checks).
  New files must be subsetted (Latin + Arabic), woff2, with a licence file; total font payload is capped
  at 200 KB by the design test.
- The system tail of the mono stack still names **Menlo** (the only mono face Chrome on macOS can see by name);
  any hardcoded mono stack names Menlo too; CI checks both.
- Tables (`table`, `grid`, `treegrid`) set `font-variant-numeric: tabular-nums` once in `base.css`.
- **Text direction.** Every block that shows user or model text goes through
  `TextBlock` (`src/ui/TextBlock`) or takes `textDirAttrs(text)` from
  `@/lib/text`: mostly-Arabic text gets `dir="rtl" lang="ar"`, anything else
  `dir="auto"`. Put it on the block element, never an inline span inside a
  left-to-right block; use `text-align: start`, never `left`. Code and JSON
  editors whose lines mix scripts use `unicode-bidi: plaintext` on every layer
  (CodeMirror: `EditorView.perLineTextDirection`). Arabic blocks get the 1.7
  leading from `tokens.css`, which component line-heights cannot override.
  `TextBlock` is also the only place `dangerouslySetInnerHTML` is allowed
  (ESLint).

### Shell chrome scale

The sidebar/topbar run 2px larger than page content, via explicit
`--shell-font-xs..lg` tokens (12–17px) defined in `shell.css`. Use these only
for navigation chrome. Never redefine `--font-*` in a scope — that fork was
removed on purpose; one token name means one value everywhere.

### Spacing, surfaces, borders

- Spacing: `--space-xs/sm/md/lg/xl` (4/8/14/20/32px). Stacked cards: `--space-lg` (20px). Sections:
  `--section-gap` (32px) with a hairline.
- Surfaces (dark → light): `--bg-void` page ground, `--bg-base` content area,
  `--bg-surface` cards/panels, `--bg-elevated` table headers/inputs/nested
  surfaces, `--bg-hover`/`--bg-active` interaction states.
- Radii: `--radius-xs` (2px: a legend swatch, a thin bar or meter inside a line; never a spacing token as a radius),
  `--control-radius` (5px), `--dropdown-radius` (7px), `--radius-md` (8px: cards, strips, tiles), `--radius-pill`.
- Borders: `--border-subtle` (default hairlines), `--border-default`
  (popovers), `--border-strong` (emphasis/dividers). A field-like control's edge is `--control-edge`
  (`--border-subtle`) at rest and `--control-edge-hover` (`--border-default`) on hover (round 10).
- Table stripes: `--stripe-step` (2%, page lists) and `--stripe-step-report` (1%, tables in a run, compare or
  experiment report section) mix `--text-primary` into the row base (see "Data table").

---

## 2. Hard rules (CI-enforced)

Enforced by `npm run test:design` (vitest), ESLint (TSX rules) and Stylelint.

1. **Tokens only** for font sizes and text grays. No hardcoded `font-size: Npx`
   (CSS Modules; Stylelint also rejects it) or `fontSize` in a TSX `style`
   prop (ESLint), outside the frozen glyph allowlist.
2. **`--text-dim` never on readable content.**
3. **No readable text below 11px.**
4. **Mono for data, sans for words.**
5. **No new font families** beyond the self-hosted Plex set; DM Sans / Georgia / Google Fonts / `@fontsource` are banned.
6. **The old grays `#7a7a90` and `#50505e` must not reappear** (they were the
   pre-2026-07 sub-AA ramp).
7. **No hardcoded colours.** Hex and `white` are rejected for `color` and
   `background` in CSS (Stylelint) and in TSX `style` props (ESLint). Use
   `var(--…)`.
8. **Surfaces are always themed.** The app is dark by default: `:root`
   declares `color-scheme: dark` (also set in `index.html`), so anything the
   browser draws itself (form controls, `<dialog>`, scrollbars, native popups)
   comes up dark even before a stylesheet has loaded. No stylesheet paints a
   surface in raw `#fff`/`white`; use `var(--bg-*)`.
   **Light theme.** The sun/moon switch in the top bar (`ThemeToggle`, a
   `role="switch"` named "Light theme": a sliding thumb under the active
   icon; where the browser has View Transitions and motion is allowed, the new
   theme opens in a circle from the switch) and "Switch to light theme" in the
   command palette set `data-theme="light"` on `<html>` through
   `lib/theme.ts`; the choice is kept in `localStorage['qym:theme']` and an
   inline script in `index.html` applies it before first paint. The light
   palette is one block in `tokens.css`, `:root[data-theme='light']`, which
   re-values every colour token and nothing else; no other file may branch on
   the theme. Roles keep their meaning in both themes: void is the page ground,
   surface the card, elevated the fill of inputs, table heads, code wells and
   resting buttons. Light keeps that ladder shallow (`--bg-elevated` #f3f4f7,
   `--bg-hover` #eceef2, `--bg-active` #e3e6ec) so no table head, well or
   selected row reads as a grey slab. A small resting chip, tag, pill, kv tag,
   meter track or skeleton bone paints `--chip-fill`; a count badge, a
   progress or share track, a readonly field or a head inside the item pane
   paints `--chip-fill-strong`. Both equal elevated / active in dark and sit
   one step deeper than elevated in light, so a chip still reads as a chip on
   white. `--bg-hover` and `--bg-active` are for state only (hover, pressed);
   a selected row paints the accent wash `--row-selected`. A card
   inside a panel body paints `--inset-bg` / `--inset-edge` (dark: elevated, no
   outline; light: near-white with a hairline) and a small number box inside a
   card paints `--stat-bg`, so light pages never stack grey blocks. Every hue
   read as text clears 4.5:1 on `--bg-surface`; a mark (bar, dot, line, legend
   key, strip segment, status dot) paints the `-fill` twin of its hue:
   `--score-N-fill`, `--chart-N-fill`, `--success-fill`, `--warning-fill`,
   `--error-fill`, `--metric-error-fill`, `--accent-primary-fill`, or
   `--tone-fill` under a tone, band or series (`toneFill()` maps an inline
   tone). Light paints the dark theme's own mark colour, darkened in OKLCH
   only to a floor on white (2:1 for score and status bars, which carry their
   counts; 2.5:1 for chart series, which also draw lines), so a mark keeps one
   colour in both themes; a bar never
   paints the darker text hue, so the same meaning keeps one colour across
   charts (the Pass bar and the 90% bucket share one green). A **wash** (tag,
   pill, chip, selected segment, tinted row) mixes the `-fill` twin, never the
   text hue: `color-mix(in srgb, var(--tone-fill, var(--tone)) var(--tint-soft),
   transparent)`, so a light wash is as vivid as in dark. Light **text** hues
   follow one rule: the dark hue darkened in OKLCH with its chroma kept to
   about L 0.50 (4.7:1 on its own 20% wash, about 6:1 on white), so no hue
   reads greyer than another and `--tone-text` is the tone itself. A **solid
   accent** (primary button, checked box, switch, progress fill) paints
   `--accent-solid` with `--accent-on-solid` text: the brand mint with
   near-black ink in both themes, never a deep teal with white text. Accent
   text on an accent wash uses `--accent-ink`, and text printed
   on a solid score fill uses `--text-on-fill`; both equal the dark values in
   dark and keep 4.5:1 in light. `contrast.spec.ts` runs axe in both themes.
   Check new UI in both themes.
   The SDK viewer and the exported HTML report stay dark.
9. **The shared scale is defined once.** Only `tokens.css` declares
   `--font-*`, `--text-*`, `--bg-*` and `--control-height`.
10. **Features compose primitives.** Feature CSS does not restyle a primitive
    (no `--control-height` heights, no `--font-xs` outside Badge/Tag, no
    pill-shaped clickable chips of its own); `--docs-font-*` / `--docs-body`
    are only referenced from `features/docs/`.
11. **`dangerouslySetInnerHTML` only inside `src/ui/TextBlock`.**
12. **Tints come from the tone recipe.** No `rgba()` literal outside `tokens.css`
    (tints are `color-mix(in srgb, var(--tone) var(--tint-soft), transparent)`,
    scrims and scrollbars are tokens); `tones.css` maps every tone, band and series.
13. **Pages do not declare their own `.card`.** Use `ui/Card` (see "Card").
14. **Hover is colour, border and opacity only**: no `transform`, `translate` or
    `scale` in a `:hover` / `[data-hovered]` rule.
15. **`LinkButton` shares Button's states**: `a.button:hover`, `:active` and
    `:focus-visible` exist in `Button.module.css`.
16. **Scroll- and pin-driven geometry never transitions** (`ui/DataTable`): no
    `transition` or `animation` on `left`, `right`, `top`, `bottom`, `inset-*`,
    `transform`, `box-shadow`, `width`, `inline-size` or `all` (a frozen cell or sticky
    header follows the scroll position directly; a transition would trail it). Nothing in the
    table fades while scrolling: the frozen boundary's shade switches on and off with the scroll
    flags, with no transition (see "Data table"), so no `opacity` transition exists either. Scroll handlers write refs,
    data attributes and styles only: no React state and no layout read (`getBoundingClientRect`)
    per scroll event.

---

## 3. Component recipes: the React primitives

Every shared control and display element is a primitive in
[`frontend/src/ui/<Name>/`](../frontend/src/ui/): `<Name>.tsx`, a CSS Module `<Name>.module.css` whose **first line
names the recipe it implements**, and an `index.ts` (import from `@/ui`). Do not build page-local copies; if a primitive
is missing a variant, extend the primitive. State is expressed in `data-*` attributes (`data-selected`, `data-hovered`,
`data-focus-visible`, ...). The UI gallery at `/__ui` (Vite dev server) shows every primitive in every state. The recipe
contracts (heights, radii, fonts, z-index tokens) are pinned per primitive in `design-language.test.ts`.

The recipes are grouped by what they are for. A "round N" or "Pn" inside a recipe names the feedback round that produced
it (`docs/internal/ui-migration/`): the recipe is the rule, the round is the evidence.

### 3.1 Controls, navigation and overlays

**Focus and hit targets (C087, C202).** Only a focused control draws a ring: a tab button, a field, a button; a tab
area, a list or a panel never outlines as a whole. Every small control has a 24x24 hit area without changing its drawn
size (a checkbox box, an info marker, the pager arrows, the row `>` handle, which is 32px on a touch screen). Delete sits
in the row menu, apart from the other row actions. Never write `outline: var(--focus-ring)` (a box-shadow value).
Controls: 2px accent ring 2px outside; rows: 2px inside.

**Ctrl K (C043).** The palette lists projects, pages (with aliases: "trash" finds Deleted runs, "overview" the
Dashboard; Queue, Environments and Deleted datasets included) and actions; from 2 characters it also shows the current
project's Runs, Datasets and Experiments that match, 5 of each. With no query the current project's first page is
preselected.

- **Control** (`TextField`, `Select`, `MultiSelect`, `SearchField`, `NumberField`,
  `Textarea`, `Button`, `LinkButton`, `SegmentedControl`): one aligned density,
  `--control-height` (24px) and `--control-radius`, `--font-sm`, sans. There are
  no compact or roomy variants. Buttons come in four tones: primary, accent, neutral, danger. There is no text-only
  (ghost) tone: a show-more, expand or earlier toggle is a neutral button, also in a table cell (Q44 B). A button that
  grows a list says "Show N more"; hidden tags in a row show a "+N more" count tag (Q49 C, resolution 4). A danger
  action states what will be deleted. No button draws an outline ring at rest (round 10), also the Analyze done and
  running states. **Depth by fill, not by outline (cv5 H1, owner 2026-11-13: "I don't like this border for every button").** Two
  kinds of control and three steps of visual weight at rest: well < neutral button < primary. No control draws an
  outline ring to say what it is.
  - A **well** is a control that you type in or pick a value from: `TextField`, `SearchField`, `Textarea`, the
    `Select` and `MultiSelect` trigger (field and bar), the `SegmentedControl` track, the date and time field. It has
    the `--control-fill` fill (`--bg-elevated`, one step over the ground) and the `--control-edge` hairline (the text
    colour at 4%, so it reads the same on every ground and has the soft strength of `--border-subtle`, the edge of the round 1 build; owner 2026-11-14). Hover = `--control-edge-hover` (a trigger also takes
    `--control-fill-hover`); focus or open = the accent edge.
  - A **neutral button** is a raised surface: the `--button-fill` fill (`--bg-active`, cv5 Y7) two steps lighter than a
    well and `--button-depth` (a 1px highlight on its top inner edge, `--button-highlight` at 9% so that it is
    visible, and a 1px dark line under it). On the page ground it is at least as defined as a well beside it. It
    has no edge ring. Its label is `--button-text`, a step under `--text-primary` (cv4 F6: "this white text is too
    bright"). Hover = `--button-fill-hover` and the primary label; a button whose panel is open (`aria-expanded`,
    for example Columns, Density, Display) keeps that hover look while the panel is open, in every variant (cv5 Y14);
    pressed = `--button-fill-pressed` and no highlight;
    never the reverse (a resting fill brighter than its hover reads as already pressed, round 8). A neutral button
    next to a dropdown still reads as a button: by its fill, its highlight and its label weight, not by an outline.
  - **Tinted** buttons (accent, meta, danger) are a tint fill only: `--tint-soft` at rest, `--tint-strong` on hover; no
    edge and no highlight. **Primary** is the solid accent, `--accent-primary-hover` on hover.
  - **On an inset card:** a `ReportSection` body (inset cards at `--bg-elevated`) makes the well and button fills
    translucent (the text colour at 4% and 10%), so a well is one step and a button two steps over whichever ground it
    sits on: a control never melts into a card. A feature never sets a control's fill, edge, height or font size.
  The menu actions Select all and None are the same neutral recipe at `--control-height-sm`. A disabled neutral button
  keeps the flat shape at half its fill with muted text and no depth.
  **Which button** (round 11, owner: "one unified rule set"): `primary` (solid green) is the one action that commits a
  card or form: Save, Create, Add, New project. `accent` (green tint) runs something useful without saving: Test
  connection, Run preset, Unarchive. `neutral` cancels, discards, compares or navigates: Cancel, Discard, View diff.
  `danger` (red tint) deletes or replaces: Delete, Archive, Revoke, Restore default. A disabled primary, accent or
  danger button keeps its own colour at 45% opacity, so a locked Save is still the green Save and a locked Restore
  default is still red. A creating action carries the plus glyph (New project, Add connection, Add environment).
  Make live, Send, Start conversation, Add model and Run backfill commit, so they are primary. Exception (cv5 Y2): when
  the view has a section create action (primary, for example "Add rule" in the Rules draft), the commit of that view
  ("Publish") is the accent button, so that the view has one solid green button. A dialog footer that
  runs a job reads Cancel (neutral), Preview (accent), the commit (primary). Create draft always carries the plus
  Icon. A confirm that disables, deletes or revokes is danger. An export or download only reads data: on a page it is
  the accent button with the `download` Icon, also when it opens a format menu (no chevron, cv5 Z1). A Download
  in a dialog footer is the primary.
  **Button rules (C049, C234, C136, C166, C232; enforced in `design-language.test.ts`):** Delete, Archive, Disable and
  Revoke are `danger` everywhere; Cancel is neutral; the red `× Clear n` of a filter bar stays red (owner, Oct 26 and
  Nov 1), and it is the only clear control of a filter row: no × per filter (Live turns, runs). Every button inside a
  dialog footer (`[data-dialog-footer]`, set by `Dialog`) is 32px; elsewhere every button is 24px, so a page that asks
  for `md` still gets 24px. In a dialog footer, Cancel is neutral; the commit is primary; a second action (Preview,
  Test) is accent before it. A page's main action is `primary`, 24px, with the `plus`
  `Icon`, named "New <object>" or "Add <part>". A disabled `Button`, `LinkButton` or `IconButton` says why on hover
  through `disabledReason` (C166; "No changes to save", "Select two runs"); a disabled icon in a table row shows its
  hint as the reason. A count in a control is `CountTile` after the label, centred; never in parentheses (cv5 Y6: also in a checkbox
  label, "Project documents [1]"; a button that opens a picker reads "Label · value": "Choose metadata · All",
  "Choose examples · 0 of 2"). The same
  action uses the same words in the page button, the switcher and the palette. Labels and placeholders carry no "…"
  (progress words such as "Saving…" stay), and a glyph is always an `Icon`: no typed "+", "×", "←" or "→" in a button.
  The `zap` Icon marks latency and trace columns; the typed ⚡ is not used. The category key marker is the `diamond`
  Icon in `--text-muted`. Icon size follows the control: 12px in a labelled 24px button and in menu tiles, 14px in an
  icon-only 24px button and for the three-dot glyph, 16px only in a 32px dialog footer.
  **Links** (Q43 A): a text link to another page or section ends with the 12px `chevron-right` Icon; a button never
  does. The one component is `TextLink` (`ui/TextLink`, cv4 F13): accent text at 600, the end chevron, no underline,
  `--accent-primary-hover` on hover ("Read the guide ›", "Open LLM connections ›"). A link that must look like a button
  is a `LinkButton`. A control that opens a new tab ends with the `external` Icon (12px); no typed ↗. A link that stands
  on its own after a sentence ("Read the guide", "How tracing works", "Open LLM connections") is a `TextLink`; a link
  inside a sentence ("Unarchive it to make changes") stays a plain link (cv4 Y15).
  **Focus ring after a pointer (cv4 Y14):** the ring is for keyboard focus only. A React Aria button that gets focus
  back after a menu closed by a mouse choice shows no ring: `button[data-rac]` follows `data-focus-visible`, not the
  browser's `:focus-visible`.
  **Back button:** a neutral 24px `LinkButton` with the `prev` Icon (12px) at its start (Q28 A). Editor pages
  (Environment, New experiment, default preset editor) keep one at the end of the title row; an empty or error state
  uses it as its action. No text-only back link, no typed arrow.
  **Save state (cv4 F14):** a form or card footer shows no state text while nothing changed (no "All changes saved");
  it shows text only for unsaved changes, while saving, or for an error. No divider line above a save row.
  **Sticky bar over a table:** a page's sticky action bar uses `z-index: var(--z-sticky-bar)`, above the sticky header
  and pinned layers of `DataTable` and under every popover; no local z-index number.
  **Glass section nav (cv4 C1-2, X12, Y10, Y18):** the sticky section nav of the run page and of Compare is glass:
  `--bg-void` at `--glass-mix` over `backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate))`;
  opaque without backdrop-filter. At rest it draws no line: it sits on the page ground with even space to the hero
  above and the first section below. Only while it is stuck (`data-stuck`, set by the scroll-spy) does one
  `--border-subtle` hairline mark its lower edge; there is no top sheen, so the shell top bar's own hairline is the one
  line above it (r23: no double line). The edge is transparent at rest, so the bar keeps its height. The saturation
  stays near 100%, so a strong colour under the bar does not read as a smudge. A nav link travels to its section with
  an eased scroll (280 to 640 ms by distance, live target); the pressed link stays active; a wheel, touch, pointer or
  key press stops it; a new travel ends the re-alignment of the last one, so the page never snaps back; no motion under
  `prefers-reduced-motion`.
  **Fields:** Required is the red * from `isRequired` on every field primitive, `Textarea` included. No field says
  (required), (optional) or Optional. Forms never draw native select, input or textarea; they use the primitives.
  Brand colour
  belongs to an integration action only (e.g. Langfuse), never to generic
  controls. The 42px authentication fields (`TextField`),
  textareas, sliders and composite controls are separate recipes and do not
  inherit `--control-height`. In a mixed header action cluster, actions and an
  adjacent status badge share the 24px control height.

- **Glossary** (copy): run (never eval run, evaluation run); pass (never sample) for one repeat of a run; issue = one
  root-cause finding (run page and Reviews); Diagnosis stays only for Live diagnosis labels and Auto-analysis
  categories.

- **One dropdown (cv4 F5, owner 2026-11-12: "I need all drop-downs to be this").** `Select` (one choice) and
  `MultiSelect` (many) are the only dropdowns; their reference is the Runs filter trigger. Closed: a well (cv5 H1): 24px, `--control-fill`,
  1px `--control-edge`, `--font-sm`, the chevron at the end in `--text-muted`; hover = `--control-fill-hover` and the
  hover edge; open = the accent edge and the chevron turned up in the accent. Open: one panel (`--card-bg`, 1px
  `--border-default`, `--dropdown-radius`, `--shadow-popover`), 32px option rows in `--font-base` secondary text,
  `--bg-hover` under the pointer; a `Select` marks the chosen row with primary text at 600 and the accent check at its
  end, a `MultiSelect` with its checkboxes. `triggerVariant="bar"` puts the label inside the trigger (no label above it).
  No native `<select>` anywhere, the page size of `Pagination` and the card-mode sort of `DataTable` included.
  A bar `Select` for a choice that always has a value (a sort order, a view) passes `showValue="always"`, so the
  trigger reads "Sort · Index" at the default too, and its cap is 320px (a filter trigger stays at 168px) so the label
  and the value stay on one line ("Analyzer model · gpt-4o-mini", cv5 Z2); a filter whose first item means "all" shows only its label until
  set (cv4 Y6). A bar trigger takes the accent only when the choice differs from the page default; a `MultiSelect`
  whose default is a selection (all metrics) says so with `isDefault` (cv4 Y12).
  **Menu trigger (cv5 H6, owner 2026-11-13: "We have these drop-down styles and then we have these. This is
  inconsistent").** A control that opens a menu or a panel of choices and ends with a chevron is a menu trigger, and
  every menu trigger has the one dropdown trigger look (a well). A `Button` never ends with a chevron. A trigger that
  is not a `Select` or a `MultiSelect` (More filters, a Popover of filter fields) is
  `BarTrigger` from `ui`: `<Popover label="More filters" trigger={<BarTrigger label="More filters" />}>…</Popover>`; with a set
  value it reads `More filters · 2` and takes the accent (`value`, `active`). Enforced in `design-language-v3.test.ts`
  (no `Button` with an end `chevron-down`). A button with a glyph that opens a menu or a panel stays a
  button and loses the chevron (cv5 Z1): Export with its `download` glyph, Columns and Density with `list`, Display with
  `menu`, a menu of actions with `more` ("⋯ Actions", "⋯ All matching").

- **Multiselect** (`MultiSelect`): content in fixed order: search, actions
  (Select all and None/Clear, neutral 20px buttons at rest, round 10), then `--dropdown-option-height` option rows.
  The trigger's chevron sits at the end of the box, not after the label.
  Each option may expose an explicit "Only" action; never hide it behind
  double-click. As a filter (`emptyMeansAll`, the runs facets) no filter shows every box ticked: unticking a
  value narrows to the rest, ticking them all again is no filter, and None (or unticking the last one) matches
  nothing (`noneKey`). No hint line explains it; filter lists always have the search.

- **On/off chips** (`ToggleChips`, cv5 H4, owner 2026-11-13: "we need a new UI element for toggling things"): a
  small set (about 8 or fewer) of options that are each on or off and that the person must see at one time (the
  Auto-analysis metrics, the run page categories). Each chip is a well (`--control-fill`, `--control-edge`, the control
  radius; never a pill) with a 14px check box at its start: an empty box is off, the accent box with a check is on, so
  the state reads without colour. The accent is on the check box only (cv5 Y8): the chip body stays the neutral well
  in both states, so an on chip never reads as the selected segment of a `SegmentedControl` beside it. On = the
  accent box and the primary label; off = the empty box and the muted label. Each chip is a button with
  `aria-pressed`; `min` keeps the last options on (the shared `Tooltip` of the chip says "Keep at least one on"; hover and keyboard
  focus open it, no native title, cv5 Y9). A visible label before the
  chips names the group through `aria-labelledby` (cv5 Z4); `aria-label` only when no label is on screen.
  `variant="plain"` (feedback round 2, owner: "i dont like the checkbox toggle"): no check box and no edge (round 3: "remove
  border"); an on chip takes a soft wash (`--tint-soft`, `--tint-strong` on hover): the accent with the primary label,
  or, for an option with a `tone` (`success` for a passed pass, `danger` for a failed or errored one), the wash and
  the text of that tone (the Tag recipe: `--tone`, `--tone-text`); off stays the well with the muted label. For a chip whose label carries its own glyph (the passes of an
  item with their verdict, the runs of the compare pane with their `RunTag`). An option's `title` replaces the hint
  (the pass a new pick replaces). Uses (cv5):
  analyzer metrics (`min={1}`), input mapping keys ("Full value" first, it excludes the key chips), run page
  Categories keys (`count`, `min={1}`). It is not a `Tag` (static, no
  box) and not a `SegmentedControl` (one track, one choice). More options, or a filter, is a `MultiSelect`.

- **Timeline** (`Timeline`, cv5 H5, owner 2026-11-13 on the dataset Change log: "I really like this. I want this to be
  a standard element"): the one element for a dated list of events about one entity, and for a list of versions in
  order. A row is the time (muted, tabular figures, optional), a mark on a 2px `--border-default` rail (a 20px circle
  with an Icon, or a 10px dot; the tone only when the event matters: accent, success, info, warning, danger), the
  event text in secondary with its key words in primary (the caller marks them), and, directly after it, a quiet
  `meta` (the person, a count); no row lines, the rail starts at the first mark and ends at the last. Selectable
  (`onSelect`, `activeKey`): the whole row is the hit area, hover is `--row-hover`, the open row `--row-selected` with
  a primary title and `aria-current`; row `actions` stay above the hit area. Do not build a local event list with
  its own rail. Options (cv5 Z3): `revealActions` shows a row's actions only on row hover, on focus inside the row,
  for the selected row and while its menu is open (always on touch); a caller never hides them with its own
  selectors. `markAlign="start"` puts the mark, the time and the actions on the title line of a two-line row (a
  version with its meta under the title). A toned dot is solid in its tone; on the selected fill a toned mark keeps
  an 80% edge and a solid dark base (`--bg-void`) under a 12% tint, so a success or accent mark stays visible on the
  accent wash (cv5 Y12); a green `Flag` on `--row-selected` measures 5.8:1, so the selected row keeps that token. `rowData` puts
  `data-*` hooks on a row. Users (cv5 Z6): the dataset Change log, the rule versions, the item History tab (one
  timeline newest first: each revision with its diff in `detail` and Revert in `actions`, then the event that drafted
  its version), the feedback request History, the run review log (the state words stay `StateTag`s), the Live worker
  settings versions (Restore in `actions`) and the review revision history. A list with two lines per row uses
  `markAlign="start"`.

- **Tabs and switchers** (`Tabs`, `SegmentedControl`): section navigation is
  underline-only tabs (`role="tablist"`/`tab`, `aria-selected`, roving focus and
  Left/Right/Home/End from React Aria). There is one tab look. A vertical tab list shows the selected item as a green
  label with a 2px green bar on the start edge, no fill. The selected tab is green, label and 2px underline (a danger tab is red); the
  list's baseline is an inset 1px shadow, so the underline sits inside the list and is never clipped, and the list never
  shows a scrollbar unless the tabs really overflow (round 10). `fitNarrow` makes a horizontal strip its own container:
  under 400px of it a tab takes `--space-sm` side padding, so five tabs fit a phone column (default off; a page never
  restyles the tabs itself). In-place view/metric/repeat/time
  switching uses `SegmentedControl`: 24px high, only the selected option has the
  accent wash with accent text at 600 (C136: the solid green fill is for primary buttons only), one sliding indicator,
  no motion under
  `prefers-reduced-motion`. Pages never add their own selection animation. The
  run detail page's sticky section nav (jump links at `--font-md` / 600 with the section in view in the accent and a 2px
  accent underline on the bar's edge, the page metric, page-wide Filters + Clear, back-to-top) is
  the one jump-link variant; no percentages or progress bars in it. The page metric (round 10) is one control in the
  nav: chips while the metrics are five or fewer and the window is at least 1680px wide, else one `Select`. Every
  section follows it (Repeat tiles and curves, Quality vs latency, Categories, the Items analysis); no section carries
  its own metric picker, and each names the metric it shows.

- **Disclosure** (`Disclosure`): a closed-by-default group inside a section,
  one trigger row (chevron, `--font-md` title, muted `--font-sm` summary such as
  "Default fields") and a panel that animates its height in `--transition-fast`
  (none under `prefers-reduced-motion`). Use it instead of a nested card for
  advanced settings; never inside another Disclosure. Use `Disclosure` for every expandable group; native `<details>`
  is not used outside `features/docs`. The title uses the Disclosure trigger style; a count or a short fact goes in
  summary.

- **Steppers and disclosure motion** (`Stepper`, `Collapse`): a wizard's progress rail is
  `Stepper` (wizard progress is always `ui/Stepper`; no numbered discs): an ordered list of always-clickable buttons (`aria-current="step"`), a 4px
  bar per step that fills with a `scaleX` transition (logical origin, flips in RTL), a
  `--accent-primary` bar for done and current steps, info and danger count tags, and a
  compact "Step n of N" form with a jump select below 760px. Disclosures animate with
  `Collapse` (`grid-template-rows` 0fr to 1fr, never a px height; closed content is `inert`
  and `visibility: hidden`). Motion tokens: `--motion-step` (180ms), `--motion-step-out`
  (140ms), `--ease-standard`, `--transition-fast` for hover; every animation is off under
  `prefers-reduced-motion`. A wizard step panel enters with a 180ms opacity and 8px rise;
  pages never add other selection animations.

- **Action rail** (auto-analysis, `features/analyzer/blocks/ActionRail`): a page-level sticky bottom bar of
  `--action-rail-height`, always mounted, with a fixed primary-button width (`--action-primary-width`) so
  label changes never move neighbours. Exactly one primary button per state (cv5 Y1: "Analyze N items", "View run",
  "Analyze again"); the other start action of the state ("Test the first target") is neutral. The compact job rail of a
  guidance tab uses the accent button, because that tab has its own primary create action. The sections above it reserve
  their space (`--results-slot-min-height`) so state changes insert nothing above existing content. No rule above
  the bar (cv5 K5). The analyzer model is a labelled bar `Select` with `showValue="always"` ("Analyzer model ·
  gpt-4o-mini"); with the prompt pane on screen the bar has no Prompt preview button.

- **Slider** (`Slider`): a threshold control, accent fill, 14px thumb, the value in mono accent. It never spans a
  section (cv5 Q5, owner: "this slider is too wide"): a stacked slider is capped at 360px, and an `inline` slider
  (label, track, value on one control line) takes `trackWidth` for a fixed track (the auto-analysis "Max score" uses
  280px, beside its switches on one line).

- **Pagination** (`Pagination`): every paginated view uses it. Borderless
  rounded-square icon buttons for First, Previous, Next, Last around a direct
  page entry (cv4 F3: `--control-height-sm` 20px high, 22px wide, growing only with the digit count, a soft
  `--control-edge`, in proportion with the 11px pager text and the 14px arrows) and total, mono; the page size is a
  `Select`; no
  connected pill and no visible action names. The Runs view pins it inside the
  status bar with the range summary. Pass page-size options only where changing
  the size is supported. Every list footer shows the range and page buttons in the centre, also on one page; the far
  left holds only "Filtered from N <noun>" while a search or filter narrows the list; no count text and no sentence in
  a footer. A list that the server truncates shows "Showing the first N of M <noun>" in the same far-left place while
  it truncates; that note wins over "Filtered from" (CR-D10). After a page change in an item-by-item detail view the
  scroll host returns to the start of the whole Items section (below the sticky
  section nav), after layout has settled.

- **Icon action** (`IconButton`, `CopyButton`): a single icon-only action, a
  24px borderless square with `--control-radius` and a transparent resting
  surface. Hover and keyboard focus change only the glyph colour (Qym green);
  no tile, tint, ring or glow on pointer hover. Keyboard focus keeps the thin
  focus outline. Semantic actions keep their meaning (approve/submit green,
  reject/delete red): danger and reject glyphs are red at rest; hover only brightens them (`--error-hover`). The one
  exception is `tile`: every row action of a table or a row list (rules, diagnosis subcategories, documents) is a
  tile; a harmful action (archive, revoke, remove, cancel, delete, force stop, disable) is a red tile, every other
  action a green tile (Q26 A). A tile is the
  tone's `--tint-tile` (16%) square of `--tile-size` (22px) with a `--tile-glyph` (13px) glyph, the tone at
  `--tile-glyph-mix` toward the surface, at rest, and `--tint-tile-hover` with the glyph lifted toward white on hover,
  focus and press (cv4 F9, owner: "too dim, too small"; cv5 H2, owner: "a teeny tiny bit less bold, smaller, less
  bright"), the row's action group at full opacity at rest (no 0.6 rest
  fade), a disabled tile at full opacity with a neutral fill and the `--text-muted` glyph (readable, not missing),
  the glyph in the tone (accent, `--error` for danger, `--accent-tertiary` for `meta`, the auto-analysis purple).
  Cancel of a Live worker job uses `ban`. A per-row action in a form (sweep, reset, remove) is an `IconButton`, not a
  text link and not a tile.
  `ActionTile` draws the 20px square with a 12px glyph and no action of its own, as the glyph of a `RowMenu` item. Help markers and
  passive icons are not icon actions.
  Revoking a key or token and disabling a user use the `ban` glyph (a circle with a slash), never a bare square or a
  cross (round 10). Removing a person from an access list uses the danger `ban` tile, as revoking a key. Closing a
  side panel is the close glyph on every page (Q29 A). **Close turns red** (G3, owner: "close button X glows green on
  hover? should be red"): the X that closes a surface (Drawer, Dialog, the run, compare and dataset item panes, a
  quick filters panel, a Toast) is `--text-muted` at rest and `--error` on hover and press, never the accent, with
  no fill; keyboard focus keeps the accent outline. `IconButton` sets it itself for the `close` glyph in the default
  tone (`data-close`), so a call site cannot drift; an X that removes a value (a chip, a slot mapping, a launch
  dataset) passes `closes={false}` and keeps the accent hover. A row action menu that would hold one action with a glyph, or a delete, shows it as an icon
  instead; a lone action with no glyph stays in the menu (round 10).
  Every copy action is `CopyButton` with the shared overlapping-rectangles
  glyph from `Icon`. The glyph flip is the only copy feedback: no toast.
  **Expand all / Collapse all are icons** (G4, owner: "expand all and collapse all shall be subtle icons not full
  buttons"): the pair that opens or closes every level of a key tree, a JSON tree (`JsonTree`, `StructuredValue`, the
  run item pane's large JSON) or the trace span tree is `FoldButton`: two plain icon actions (no tile), `unfold`
  (chevrons apart) and `fold` (chevrons together), never the pane's widen / narrow `expand` / `collapse` glyphs, with
  the shared `Tooltip` "Expand all" / "Collapse all" and the old words as the accessible name ("Expand all in
  <key>", "Expand all keys"). They sit where the worded buttons sat, 4px apart, next to Copy when the row has one. In an item pane block
  (Input, Expected, an output; run page and Compare) they are in the icon row of the block's head (`FoldActs`, owner:
  "the placement can be improved"), before raw JSON, trace and copy, never on a row of their own; the 24px buttons
  of a head stand edge to edge. A
  section toggle that opens details (the Metrics head of the item pane, the Charts groups) stays a labelled button.

- **Explanations** (`HelpMarker`, `Tooltip`): the focusable 12px
  `--info-marker-size` marker with a tooltip (`role="tooltip"`). Hover/focus
  opens it, click/touch pins it, outside click and Escape close it. The marker is a filled accent disc with the "i" cut
  out (a drawn glyph, centred), the same at rest and on hover: the tooltip is the only hover change (round 10).

- **Dialog and Drawer** (`Dialog`, `ConfirmDialog`, `FormDialog`, `Drawer`,
  `Popover`, `Toast`): title `--font-xl`, body `--font-sm`-`--font-base`
  secondary; z-index from the `--z-*` tokens only. Every modal surface has
  `role="dialog"`, `aria-modal`, a label from its title, focus moved in on open,
  Tab kept inside, Escape closing, and focus returned to the trigger (React
  Aria provides this; do not hand-roll). Destructive confirms start on Cancel.
  A closed drawer that stays mounted is `inert`. Never close a modal by toggling
  `display`. An information dialog is 440px for text and 760px for media; a full editor or a large value is `wide`
  (1100px, cv4 X9). A picker with a filter row and a table is `xl` (1200px, cv5 Q7, owner: "the modal needs more
  space!"): the rule writer's Approved examples dialog puts its filters on one row with the labels inside the controls
  (search, Source, Task, Dataset, Model, Run, Reviewer as bar triggers, then "Confidence [min] – [max] %" as one
  compact range), the selection summary, Select all filtered, View selected and Choose prompt fields on the next line,
  and the 12 rows of a page without an inner scroll; the confidence column is centred. A dialog is as high as its content: an editor in it grows with its value from a minimum to a
  maximum and then scrolls inside, so a 3-line value never opens a tall empty dialog (cv4 Y19). Drawer widths: 360px (sm) or 560px (md);
  trace drawers are wide with the heavy scrim.

### 3.2 Surfaces and layout

- **Card** (`Card`): the one grouping surface. `--bg-surface` (`--bg-elevated` with no outline inside a `ReportSection` body, see "Report section"), 1px `--border-subtle`, `--radius-md`, padding
  `--card-padding` (`compact`: `--card-padding-compact`), optional `header` / `footer` slots with a hairline. A 3px
  inline-start rail (`--rail-width`, logical so RTL mirrors) carries the meaning: `tone`, `band` or `series`
  (`rail="none"` drops it; `rail="bottom"` moves it under a tile that reads as a gauge, as the sweep stat tiles; `left` is
  the default and the only other spelling). `wash="danger"|"live"` adds the 6% tint and is the only wash. A passive card has no hover.
  `onPress` (div `role="button"`, Enter and Space), `href` or `to` (anchors) make it interactive: hover raises the
  border to `--border-default`, the fill to `--bg-elevated` and adds `--shadow-card-hover`; pressed is `--bg-active`;
  `isSelected` draws the accent border and a soft accent fill while the rail keeps its tone; focus is the 2px accent
  outline. `fill` makes the card a flex column whose body takes the remaining height (a card a grid row stretches gives
  the extra height to its plot, never to empty space under it). An interactive card holds no other interactive element. Never restyle a card per page: pass layout via
  `className`, meaning via props. A card that frames one table uses `Card flush` with the title in the Card header and
  an embedded `DataTable` (no card in a card): the table is flush with the card edges and has no frame of its own (one
  frame, Q40 B).

- **Bottom action bar** (round 10, point 4): a bottom action bar is the next sibling of the content (the page gap above it),
  `position: sticky; bottom: 0`, never `margin-block-start: auto` and never a page stretched to the scroller to push it down; it
  rides at the viewport bottom only while the content overflows (owner 2026-11-03: a pinned bar left a 374 to 735 px band on a
  tall screen). A negative end margin may cancel the page's bottom padding so the bar still ends at the viewport bottom at the
  end of a long page.

- **Option box** (round 9, point 1): a selectable box inside a card (an environment, a dataset entry) is `--bg-elevated` with
  `--border-default` (1.10:1 and 1.59:1 on `--bg-surface`), padding `--space-sm` `--space-md`, hover `--bg-hover`, selected =
  accent border + `--rail-width` rail + `--tint-soft` accent tint over `--bg-elevated` (the Start-from card recipe), flagged =
  `--error` border + rail with a `--error` line of text. Never `--bg-base` inside a card: a box darker than its card reads as a hole.

- **Calm surface** (run detail, applies everywhere): a container (card, drawer, expanded item) is the only filled layer; inside
  it at most one more fill level, reserved for code and JSON viewers, inputs and the selected or open state. Parts are
  separated by a `--border-subtle` hairline and `--space-md` rhythm, never by nested tiles (a `ReportSection` panel holding inset cards is one level of containment, not nesting: the cards read `--bg-surface`/`--card-edge`, which the body redefines, owner decision H6); colour carries status, band,
  series (a pass is `--chart-1..3`) or a selected state only. Stats in a group are a `StatStrip` (`StatStripItem.group`
  labels runs of cells), key/value groups a `KeyValueGrid`.

- **Sticky bars** (`--bar-nav-h` 44px, `--bar-action-h` 56px): two heights across the app. The navigation bar of a
  report (run-detail `SectionNav`) is `--bar-nav-h`; the compare page's links-only jump nav is the one exception,
  `--bar-link-h` 36px (round 8, owner decision H5: it carries links only, no selects or buttons); an action bar (the experiment home launch bar,
  the analysis action rail, the run items toolbar) is `--bar-action-h`. Pages set `min-height` from the token, never a
  number. Enforced by `design-language.test.ts`.
  The action-bar family is one recipe (`LaunchBar`, round 9, point 3): `--bg-elevated`, `--border-default`, `--shadow-popover`,
  `--bar-action-h`, every button 24px; the 42px surface-coloured step nav is retired. A wizard bar keeps **the same slots on
  every step** (Back, Skip to review, Continue, status, Cancel, Launch): a slot that does not apply is disabled, never removed,
  and the labels do not change (the destination is the accessible name).

- **Page hero** (`PageHeader`): `Text` roles: title `--font-title` / 650 /
  primary; description `--font-base` / muted, one line with ellipsis; meta line
  `--font-base` / muted with `·` separators.

- **Report page and scope sidebar** (`ReportSection`, `ReportLayout`, `ScopeBar`,
  `QuickFilterGroup`): run detail and compare are one stacked report. Every
  analytic topic is a full-width `ReportSection` (framed panel, `xl`
  title, container-query body so cards respond to the real column width: 2 / 3 /
  4 per row, never a fixed 380px column); sections below the fold mount lazily
  (`lazy`, once, with a reserved `minHeight`) and are hidden, not shown empty,
  when the run has no such data. The quick-filter sidebar (`--report-sidebar-width`
  300px, 320px from 1920px) exists only while the reader has narrowed the item
  set (a scope: any chip, rule or search; sort, page, metric and layout are not
  scope). The `ScopeBar` above the report lists "N of M items" with its
  chips (no Clear all: the one Clear is the red "× Clear n" in the sticky section nav, C-44; on the run page this is
  the one place for the active filters, so each chip has its own ×, and the Items toolbar does not repeat them, S11),
  View N items and the
  Hide / Show toggle (stored in
  `localStorage qym:report-sidebar-hidden`). Under 1200px the sidebar is a
  `Drawer` (360px) opened from the ScopeBar. The sidebar's first group lists the active
  chips (the ScopeBar then shows only the count and actions; below 1200px the sticky
  ScopeBar carries the chips). Lazy section bodies are not in the DOM until they near the
  viewport, so browser find-in-page cannot see them and the scrollbar thumb grows as they mount. Sidebar and ScopeBar fade with
  `--transition-fast` and not at all under `prefers-reduced-motion`. Both Quick filters panels (run and compare) have
  an `h2` at `--font-lg` and a close (×) hide button.

- **Section and section divider** (`Section`, `SectionHeader`; owner round, October 2026: "a reusable component for
  sections and section dividers"): every titled block of a page outside the run and compare reports (admin tabs,
  profile, dataset lineage) is a `Section`: a `SectionHeader` (`--font-xl` / 650 primary title, a 2px
  gap, one muted `--font-base` description line, the controls on the end side and centred on the title block,
  `--space-md` above the body) over its body. Sections that follow each other are divided by one `--border-subtle`
  hairline with `--section-gap` (32px) on both sides of it, so the line belongs to neither block; the first section of
  a page area (right under the tabs or the page header) has no line, so nothing doubles the tab underline.
  `SectionHeader` draws no divider and no lead-in of its own (inside a card it is just the header). Parents stack
  sections with no gap of their own. The run and compare reports use the framed `ReportSection` below instead.
  `SectionHeader` takes a `count` prop: the block's count as `Tag kind="count"` right after the title (see "Tag"). A
  closed-by-default section uses the Section header with a neutral Show / Hide button at its end. `wrap` (also on `Section`, which forwards it) is for a
  description that must be read in full: it wraps instead of ending in an ellipsis, the text keeps at least
  `--section-text-min` (38ch) and the controls drop under it when the header is narrower than that plus the controls
  (default off: one line with an ellipsis; no page-local copy of the header).
- **Settings card** (`SettingsCard`, project settings; round 10, as the old settings page): every settings tab opens
  the same way, a card with a title, one description line and the block's main action (Add, Create) on the title
  row's end side, then the controls. A tab has one Add button, in its card header; its empty state does not repeat it.
  Facts about the project (slug, role, members, runs, created) live once, in the page header meta. The Danger zone is
  the last section of General, a card like the others with no red rail; only its Archive and Delete buttons are red
  (round 11). Members show the person, a role tag and an Edit action that changes the role in a dialog, as admin users
  do (round 11). The AI prompt editor is a plain `Textarea` with the visible label "Prompt", the normal green focus ring
  and spell check off (cv4 A5). The single-line fields of one card share one field width (320px): a `Select` is not
  wider than the text field above it (cv4 Y20).
  **Create action (cv4 A2):** a table section creates its entity from one primary button at the end of its section
  header; the button opens a dialog. No inline create form above a table. The same for a list with an editor beside it
  (cv5 Q6, owner: "why is add category there?"): Diagnosis categories ends its header row with "Add category" (a
  one-field `FormDialog`), and the search box heads the list column at the list's width. A list whose toolbar spans
  the list (the Rules draft: search, then "Add rule" at the list's end) keeps the action there; the Documents tab
  creates from its drop zone.
  **One footer and two title recipes (C145, C235):** a card that saves settings ends with `SaveFooter` (pass `save` to
  `SettingsCard`): the state text at the start ("Unsaved changes" in the warning colour, "Saving"; nothing at rest, the
  `SaveFooter` default since cv4 X4), the 24px
  primary Save at the end, disabled with the reason "No changes to save" until something changed. Every card and every
  form that saves ends with `SaveFooter`: state text left, Save right (Q34 A). The button reads Save; only the Live
  worker reads "Save as vN": its Settings card uses the save footer with "No changes since vN-1" as its saved state at
  the start (Q30 A). The footer belongs to the card it saves, never a separate bar. A page with several framed sections
  saves from the footer of the section that holds the identity fields (Environment: Connection). No sticky save bar.
  Dataset Settings and Access cards follow the Settings card recipe: 13px titles, labels above fields, `SaveFooter`, no
  red rail on the Danger zone. Titles come in two recipes only: `SettingsCard` (13px, `--font-md`) for blocks that edit settings and
  `Section` (16px) for read-mostly blocks. The run page title is the page title at 18px (`--font-title`).
- **Person** (`UserName`; round 11): a user is an initials disc in the person's series colour (the same person is the
  same colour everywhere), then the name; lists that must tell two people apart add the email after the name, muted
  and mono. The runs Owner cell, admin users, project members and the add-member search all use it, and every user
  search is the shared `SearchField`. `UserName wrap` lets a long name wrap instead of truncating, for a narrow
  card footer (the datasets catalog, feedback 17 Nov D7).
- **Report section** (`ReportSection`; the run page and the compare page, `CompareSection` is retired; round 8b, owner
  decision H6): every top-level section is a framed panel: `--bg-surface`, 1px `--border-subtle`, `--radius-md`, 14px
  padding, 20px under the previous panel, the first panel with no lead-in. It opens with a `section-head` inside the
  panel (no rule): a `--font-section` (16px, cv4 F10, G1) / 650 primary title, one muted `--font-sm` description line, the section controls on the right, then
  14px to the body. A card inside the body is an inset card: `--bg-elevated` with no visible outline. The primitive owns
  every distance: pages set no gap between sections, sections add no margin of their own. Reason (section 6 amendment
  rule): measured on both pages, the old 1.33:1 hairline was as faint as the card borders in the bodies and the compare
  page had 28px and no mark between sections; one framed section replaces two recipes (measured: 20px between panels,
  50px from the last pixel of a body to the next title (14 padding + 1 border + 20 gap + 1 border + 14 padding), first screen of the compare page unchanged within its ceilings).

- **Dataset detail** (cv4 E, X7 to X9, X15, Y8, Y19): **lineage tree:** a child version hangs from its parent with an
  elbow line (2px `--border-strong`, soft corner) from a trunk under the parent's version name to the child's first
  line; no indent bars; the card of the version open on the page takes the selected outline (`Card isSelected`, the
  first qym's green outline, cv4 X15). **Change log:** the shared `Timeline` in a card (cv5 H5, see "Timeline"): the
  person (`UserPill`) is the event's `meta`; marks carry meaning only and the accent is for publish and the production
  alias.
  **JSON while editing:** a JSON field colours its text while it is edited, with the token colours of `JsonViewer`; the read-only view uses the same colours.
  **JSON syntax colours (cv5 H3, owner 2026-11-13: "this blue is okay, this white is not okay"):** one token set,
  `--json-*`, the roles of the first qym dataset view: key `--json-key` (blue), string `--json-string` (green, the
  accent), number `--json-number` (purple), true/false `--json-boolean` (blue), null `--json-null` (muted), punctuation
  `--json-punct` (secondary). `JsonViewer`, the dataset item pane, item page, expand dialog and edit mode use only these;
  a string value is never plain white. **Field expand:** the expand button of a field card opens
  the same editor and state in a `wide` dialog as high as the value (see "Dialog"): the editor floor is the card's
  96px, so a 3-line value opens a short dialog; up to 640px, then it scrolls (cv5 Y15). **Item pane:** the pane's item is
  the table's current row (`DataTable activeKey`); the row actions stay while the pane is open. The dataset item pane
  is half the workspace (`clamp(460px, 50%, 960px)`) and holds Copy as JSON in its header; a dataset item row has
  no copy action, only Delete on a draft (feedback 17 Nov D1, D2).
  **Code strings (feedback 17 Nov D4):** a string field whose text is SQL or JSON (`codeKind` in `lib/code.ts`, the
  same detector and formatter as the run item pane) shows as a mono code block: SQL keywords in `--json-key`, the rest
  `--text-primary`; JSON in the `--json-*` colours. Prose, even prose that starts with a SQL word, stays sans prose.

- **Auto-analysis, Analyze run** (cv4 D, Y1, Y3, Y11, Y12, Y16): Setup, Targets and Results are `ReportSection`s. Setup
  holds four `Subsection`s in reading order: Run and metrics (the facts, then the metrics as `ToggleChips` after a muted
  "Metrics" label that names the group, `min={1}`, cv5 K1), Input mapping (always open; the labels take one fixed column, so every select starts at the same
  x), Prompt contents, Instructions. Targets is a `DataTable` (report stripe, regular rows, the pager in its footer, a
  row click opens the prompt preview); its count is a `CountTile` right after the section title. A repeat run without
  a pass lists its passes as rows between hairlines, each with its Analyze action at the row end. **Switch group:** the
  group label (`--font-sm`, 600, muted) sits above its switches, one switch per line; in a one-row copy (a drawer) the
  pairs are `--space-xl` apart, so each label reads with its own switch. The sticky rail's notice is shown in full and
  wraps; it is never cut with "…". **Input mapping keys (cv5 K2):** a field with a single value shows only its
  dropdown; a JSON field shows a `ToggleChips` row under it, "Full value" first (on by default), then one chip for each
  top-level key; a key on switches Full value off, and the reverse. A mapping row is the label column, then the
  dropdown; no chevron between them (cv5 Y11: it read as a link).
  **Prompt pane (cv5 K3):** the panel surface of the report sections, sticky at `--space-md`, its height measured to
  the viewport bottom, with its own scroll. The head shows the title, the char count `Tag kind="count"`, a quiet status
  text (Updating / N lines added · M removed / No change to the prompt) and Copy. Lines added by the last change get
  the accent at `--tint-soft` behind the text, with no motion. With the pane on screen a target row click shows that
  target in the pane (`DataTable activeKey`); the eye tile is only for the narrow layout (drawer).
  **Pane target (cv5 Q1, owner 2026-11-14: "what's the point of this?"):** with the pane on screen there is no target
  dropdown: the head names the target in one quiet `--font-sm` muted line, the ids and the score mono
  ("sql-003 · result_similarity · 0.71"); the target row at the left stays the active row. The guidance tabs show the
  same line and no "Change" control (the last row chosen, else the first target). The drawer keeps its target `Select`,
  because the drawer covers the table.
  **Rendered prompt (cv5 Q2, owner: "rendered and structured ... rather than some text dump"):** the head's second line
  ends with a `SegmentedControl` Rendered | Raw (default Rendered, remembered per viewer in `localStorage
  qym:prompt-view`, shared with the drawer). Raw is the exact text, mono; Copy always copies the exact raw text.
  Rendered is a document: `model/promptDoc.ts` reads the markers of the platform's prompt builder
  (`services/llm_analyzer.py`): the top-level blocks (ANALYSIS RULES, EVALUATION ITEM DATA, REFERENCE DOCUMENTS,
  Respond ONLY ..., Additional Instructions, any all-caps heading line after a blank line), the item data parts (INPUT,
  EXPECTED OUTPUT, ACTUAL OUTPUT, ERROR, TRACE EVIDENCE, SELECTED METRIC RESULT, ITEM METADATA, SELECTED METADATA), the
  trace (Agent trace / Evaluation trace, "Step N — name", CALL / OUTPUT / THINKING), the response fields ("1. category -
  ..."), lists with their "Description / Use when / Approved examples" facts (a definition grid), numbered rules,
  documents, JSON and Markdown tables. A top-level heading is `--font-md` 650 primary with the Subsection's 3px accent
  bar and a hairline under it (the one accent role); a part of the item data is the small tracked label (`--font-sm`
  650 muted); the body is sans `--font-base` at `--field-measure`; JSON, code and item values sit in a `--bg-elevated`
  well, JSON in the `--json-*` colours (`ui/JsonText`). Each heading toggles its section; a part or a document longer
  than 80 lines starts closed and shows "N lines". The outline (see below) jumps to a section and opens it. The rendered
  view hides and changes no character: a closed section is `hidden`, not removed, trailing colons and list markers stay
  (muted), and a unit test checks that the page text equals the raw text. Change marks work in both views: an added
  line is marked inside its section, and a closed section that holds one opens. Text that matches no known structure
  is clean paragraphs; a parser failure is plain text, never an error.
  **Prompt contents (cv5 Q4, owner: "there is a big bug to which thing these map to"):** one switch sends one section
  of the prompt and has that section's name, the name the pane's outline uses: Item data = Metric result (SELECTED
  METRIC RESULT), Metric metadata with its "Keys · All / Custom" picker (the target metric's own metadata: inside the
  metric result for all keys, its own SELECTED METRIC METADATA block for chosen keys; the keys are the union over the
  analysed metrics and each target reads its own metric's keys, never another metric's), Item metadata (ITEM
  METADATA); Context = Analysis rules, Reference documents, Trace evidence. There is no Error switch: a target is never
  an item with a task error, so it could change nothing. Hover or focus of a switch marks its section in the pane (a
  1px accent outline at `--space-xs` offset, brought into view, no motion) and its rail row (the soft accent wash). A
  switched-off section is never silently missing: the outline keeps its row with a muted "not sent"; a switch that is
  on but finds nothing for this target says "none".
  **The outline (cv5 N, owner 2026-11-14: "this navbar sucks!!"):** one tree with two levels under each message:
  message (System, User) → section → part of the item data (`model/outline.ts`). It is never wrapped rows of words.
  *Wide pane* (messages area 600px and more, so the default pane on a 2048px window shows it): a rail at the start of the pane body, sticky, its
  own scroll when taller than the pane, `clamp(196px, 27%, 212px)` wide (one line for "Reference documents  not sent"),
  the document takes the rest. The message name is the switch-group label (`--font-sm`, 600, muted, sentence case)
  above the rows, not a row. The sections are a list of buttons on one 1px `--border-subtle` track: a section
  `--font-base` 600 secondary, a part of the item data 450 and indented by `--space-md`, so the tree reads by its
  indent, not by weight alone. The section in view is `aria-current="location"`: accent text and a 2px accent bar on
  the track (the vertical tab list's selected row); its parent section takes the primary text. Up / Down / Home / End
  move the focus; the focus ring is the 2px accent outline. *Narrow pane and the drawer:* no rail; one line at the
  top of the scroll region, sticky, a `--border-subtle` hairline only while text runs under it: the current location
  in the dropdown trigger look (`BarTrigger`, "System · Item data · Input"), which opens the same tree in the shared
  `DropdownMenu` (group labels, level-1 rows indented, the current row checked). *Both forms:* a section that is not in
  the prompt keeps its row, muted, with "not sent" or "none" at the row end, and the row jumps to one quiet
  `--font-sm` muted line at its place in the document ("Reference documents: not sent"; "none for this target").
  That line is interface text, not prompt text: it is not selectable, never in Copy, the Raw view or the round trip. A
  section that holds a line of the last change shows a 6px accent dot at the row end (rail and menu). No pills, no
  fills other than the hover wash.
  **Grouped menu (`DropdownMenu`, cv5 N):** `group` puts consecutive items under a quiet group label (the switch-group
  label) with a hairline between groups; a grouped menu's rows take `--font-base` (the Select option); `level` 0 / 1
  makes a two-level list (600, then 450 indented); `end` is quiet row-end text; `selectedId` checks the current item
  (`menuitemradio`, the accent check at the row end) while an action still runs `onAction`.
  **Rule versions (cv5 L2, L3, Z5):** the Rules tab's versions are a selectable `Timeline`, newest first, with
  `revealActions` (the row menu) and `markAlign="start"`. Each version has an icon mark: draft `edit` (warning),
  production `star` (success), another released version `check` (neutral). A released version is read-only: the
  header shows the grey lock Flag "Read-only" and one action, "Create draft from vN" (primary), or "Open draft vN"
  (neutral) when a draft exists. A draft header shows only Publish. Generate rules and its sources show only on an
  editable draft.

- **Field row, structured value, split pane** (`FieldRow`, `StructuredValue`, `SplitPane`): `FieldRow` puts a label, its
  body (reading measure `--field-measure`, 76ch) and actions on one logical row whose `dir` follows the content, so an
  Arabic input mirrors with the label next to the text; under 640px of container width the label stacks above. An object,
  array or JSON string is a `StructuredValue`: one hairline section per top-level key (collapsible, copyable, typed body:
  text, chips, table, tree), Sections | Raw (`localStorage qym:json-view`), the expand / collapse all icon
  (`FoldButton`), a key index above four keys.
  `SplitPane` is the window splitter (`role="separator"`, drag, Left/Right 2%, Home/End, double click resets, persisted in
  a per-viewer key). `DataTable detailFit="viewport"` (default) keeps an expanded detail as wide as the visible scroller;
  `ScoreBar marker` draws a baseline tick; `Drawer` takes `eyebrow`, `meta` and `scrim="heavy"`.

- **Text blocks** (`TextBlock`, `JsonViewer`, `KeyValueGrid`): see Text
  direction above; code and JSON are mono. A `KeyValueGrid` label sits above its value in normal case (see "Labels
  above values"). `KeyValueGrid variant="tiles"` puts each pair on a `--bg-elevated`
  tile (the run "Execution context"); an item `kind` of `config` or `metadata` adds a suffix and the `meta` tone,
  `tone` adds a 3px start rail on a tile, `icon` a leading glyph.

### 3.3 Labels, statistics and identity

**Arabic text (C056, C140, C050).** User and model text carries `dir="auto"` (entity tags, people, and
`textDirAttrs` for longer text), so mixed Arabic and Latin reads in the right order. Tag text has a 1.5 line height so
the dots under Arabic letters show, and Arabic inside a tag reads in the sans face at 11px. Every number and date is
formatted in the one app locale (`APP_LOCALE`); ESLint rejects a `toLocale*` call without a locale.

**Dates, ages and units.** Live follows `lib/dates` like every page: instants on the viewer
clock in the table form, Live day keys month first through `formatDayKey`/`formatShortDayKey`, never the word UTC
(owner Q04 C, Nov 2026). A Live day is a day in the source's `day_key_timezone`. Freshness has one helper,
`formatAgo`; no feature writes its own ago text. An age column (Created, Age) uses `formatAgo` in every table, the
best-run picker too (Q55 B). Log and history rows are table rows: table form, sans tabular. Units: no space between a
time value and its unit anywhere (850ms, 13s, every 60s, 5h); sizes keep a space (23.9 GB). The Live turns list shows
whole seconds from 1 s to 59 s.

**People, models and tags (C144, C165, C051, C238).** A person is always `UserName` (an initials disc in the person's
series colour, then the name): the runs Owner, the run header, admin, API keys, datasets, presets, Reviews and Deleted
runs. Pass the user id to every `UserName`. A table of people shows `UserName`; dataset Access adds `showEmail`. This
also covers: Trash Deleted column, Experiments and Queue Created by, the experiment header creator, the run review
history pop-up, Compare run card Owner, Feedback list submitter and request page header, Live worker Jobs Who and
Versions rows, feedback request History actor, analyzer rule versions, dataset Access Person column. The sidebar
account disc is the `UserName` disc at 28px. A label before a person is sentence case, no colon ("Published by",
"Drafted by", "Edited by"). Task, dataset and model names are `TaskTag`, `DatasetTag` and `ModelTag` at 11px (`--font-sm`); count and role
tags stay at 10px. A model's colour comes from one source, the project's model index (`useModelIndex` and `modelSlot`),
on every page. Every `ModelTag` passes `series` from `modelSeriesOf(useModelIndex(slug), ...)`; a `ModelTag` with no
`series` prop is a bug. A reasoning model (`reasoning`) is marked by the pre-React light bulb, never the word: the 12px
`lightbulb` glyph in the gold tone (`--tone-text` of `data-tone="gold"`, no fill) after the name, `flex: none` so the name
wraps before it shrinks, with "Reasoning model" as its accessible name and tooltip (17 Nov G2). A count is `Tag kind="count"` (a failure count is `tone="danger"`), a fact such as Baseline,
Latency-sensitive or Required is a `Flag`, and no page draws its own filled pill.

- **Which style shows a state** (status rules, owner decision 2026-11-12). Ask in order; the first yes gives the style:
  1. A step of a process (run, pass, job, experiment, analysis, review, feedback request, version)? A `StatusMark`.
  2. A condition now, or the result of a check (health of an environment or worker, a connection, a credential, a
     setting that is configured or not, an item's Pass or Fail, a SQL statement or check, a service call, a canary, a
     turn diagnosis, a comparison verdict, a decision in a review log)? A `StateTag`.
  3. An on/off state of an item that is normally on (archived project or target, disabled user, member, item or
     environment, revoked key or token)? In a list that holds both, the "On/off state" recipe below: an `OnOffFlag` in
     a Status column on every row and `rowState="off"` on the off row. A single item (page header, pane, menu entry)
     keeps the grey `Flag` after its name: `archive` glyph for Archived, `ban` for Disabled and Revoked.
  4. A save state? Plain text: `--text-muted`, `--error` only when the save failed. No figure.

  A row may show a `StatusMark` and a `StateTag` together: a job can be Running on an environment that is Healthy.

- **Status mark** (`StatusMark`, `RunStatusBadge`): the step of a process, and only that. No pill,
  outline or fill: a decorative 3 x 3 pixel figure (11px, the identicon grammar of the project marks) in the status
  tone, then the word with its first letter upper-cased (the rest as the caller gives it, so OK stays OK), `--font-base` / 600, `--tone-text`, at least `--badge-height` tall.
  Passive: no hover. Each domain keeps its own status → tone and figure map next to its component (`RunStatusBadge`,
  `JobStatusBadge`, `ReviewStatusMark`, …). `StatusMark` has no `data-tone` override; the `tone` prop is the only
  colour. One meaning per tone and figure:
  - `info` + `orbit`: working now (running, submitting, analyzing, cancelling, stopping, retrying, cancel requested).
    The orbit is one lit pixel going round the ring, a `--motion-step` per pixel, CSS only (17 Nov R7; settle checks
    skip infinite animations); under `prefers-reduced-motion` it is still, the ring with its first pixel lit.
  - `warning`: a person is involved. `hourglass` waits for a person (submitted, awaiting review, blocked, new, a paused
    maintenance job that waits for Start); `dot` draft or not submitted yet; `pause` a person stopped it (stopped,
    cancelled); `full` partial or completed with errors.
  - `neutral` + `ring`: not started (queued, pending, not run, planned, unknown). `neutral` + `pause`: paused or
    replaced by the system, with no person (a worker job that the worker paused, a superseded proposal).
  - `success`: ended well (`full` completed, succeeded, done; `check` approved, accepted).
  - `danger` + `cross`: ended badly (failed, timed out, rejected, declined).
  - Words: a job sent to the Evaluation Service is Sent (never Submitted, which is a run sent for review); a review that
    waits for a reviewer is Awaiting review (never Pending, which is a run that has not started).
  - Version (dataset and rule): Draft = `warning` + `dot`; the version in use is the `success` Flag "Production" with
    the `star` icon; a released version that is not in use shows nothing, so green shows only on the version in use.

- **State tag** (`StateTag`, `ui/Tag`): a condition now or the result of a check (rule 2 above). The tinted `Tag`
  (`kind="state"`), sans, sentence case, no figure: a log line or a health never reads as a step. One meaning per tone:
  `info` active now (the word Running is always `info`, also Live and Checking), `success` good (Healthy, OK, Pass,
  Configured, Approved in a review log), `warning` needs a look (Not configured, Not received, Gap), `danger` bad
  (Error, Fail, Stale, Rejected in a review log), neutral unknown, skipped, not yet or no verdict. A priority keeps its
  own scale. The environment of a live source is a StateTag (cv5 M2): production `success`, staging or another
  pre-production environment `info`, an unknown name neutral (`features/live/lib/environment.ts`).

- **On/off state** (`OnOffFlag` in `ui/Flag`, `rowState="off"` on `DataTable`; owner 2026-12-10: "for things like
  and similar to api key revoked status, its so visually unclear that i look for the rows where the revoke red button
  is not there"). It replaces "only the exception shows" in lists: a grey word after a name read as a caption, and the
  only clear cue was the missing Revoke button. Use it in every list where an item that is normally on can be off and
  both kinds show together: API keys and Evaluation Service keys, dataset read and experiment tokens, admin Users and
  Projects, project Members, Environments, performance Targets.
  - **Label on every row, at one x.** A `Status` column (`type: 'status'`, 110px, priority 1) right after the name
    column holds `<OnOffFlag on={...} off="revoked|disabled|archived" />`. On is `Active`: the success Flag with the
    `check` glyph. Off is the word with its glyph (`ban` Revoked and Disabled, `archive` Archived) in `--text-secondary`
    / 600, one step brighter than the neutral Flag. The word and the glyph shape carry the state, the colour only
    adds to it. No tinted pill: a row may already hold a role tag (one tint fill per row). Its `data-status` is
    `active`, `revoked`, `disabled` or `archived`.
  - **The off row reads quieter.** `rowState={(r) => (off ? 'off' : undefined)}`: cell text steps down to
    `--text-muted` and a name that is white at rest (`a[data-link='name']`, `TwoLine` primary) to
    `--text-secondary`. No rail, no wash, no opacity and never `--text-dim`: every value stays readable (AA in both
    themes), tags keep their own colours, and hover still turns the name green.
  - **Order.** Where the list has no sort of its own, the off rows come after the on rows, the API's order kept
    inside each part (API keys and tokens, Targets). A sortable list sorts by Status (on first) from its header.
  - **Exceptions.** A list that shows only off or only on rows through a filter (dataset items: Active, Disabled,
    All) has no Status column: the off row keeps `rowState="off"` and an `OnOffFlag on={false}` after its ID. A
    single item (page header, pane, menu, card head) keeps the grey `Flag` after its name.

- **Flag** (`Flag`): a fact attached to an item that is not a lifecycle (Private test set, Restricted, View only,
  Duplicate, Needs examples, Irreversible, a purge due date). An optional 12px glyph and the word in the tone
  colour, `--font-base`, 600 (neutral: `--text-muted`, 500). No pill, outline or fill. Passive. Required is
  `RequiredFlag`: the red star of form fields, then the grey word Required. Never a role Tag.

- **Badge** (`Badge`): retired. No status, flag or label in feature code uses the pill; the design-language test
  blocks a new `<Badge>` outside `features/dev` mock pages. Counts and categories (priority, kind, diff counts,
  change types) are a `Tag`.

- **Service-reported key/value data** (round 10, point 3): versioning details and any other key/value data a service reports
  are drawn as reported: every key, in the payload's order, the key as written (no humanised label, no `text-transform`); a
  missing key is not drawn ("not set" is not a value); no fixed key list in the UI. Long values and objects take the whole row
  of the grid; JSON is compact mono, cut at 48 characters with the whole text in its title.

- **Tag** (`Tag`): roles, provenance, versions, passive metadata and compact
  counts; 20px minimum, borderless, `--control-radius`, tinted or elevated
  fill. Roles, counts, data and versions are mono; other tags are sans. A tag
  may grow vertically when its content wraps. `kind` says what the label is: `task`, `version` and `config` are
  definition metadata and take the `meta` (purple) tone; `dataset` is neutral; `model` (+ `series`) renders the series
  dot; `origin` is neutral; Official is a Flag: info tone, shield icon. A `role` tag takes its tone from the role, so an admin never
  reads as a member: admin gold (`--role-admin` on a `--tint-gold` fill), manager accent (green), member neutral
  (round 10). `kind="role"` is only for member roles. A category or a cap is `kind="data"` in sentence case. A changed AI prompt shows
  `custom` in the `meta` tone (purple: it is configuration) and a shipped prompt shows no tag, by the on/off rule; the
  green `default` on an LLM connection marks the connection in use, a selection (round 11). Passive: no hover. Task,
  dataset and model names are 500 (round 10); a model tag's name is `--text-secondary` and its dot is flush (no ring),
  6px before the name. The repeat multiplier is ×N. In the runs list the ×N after a run name is the one count tag
  under the 20px minimum: a 16px box with 4px sides on `--bg-active`, the 10px numerals unchanged (17 Nov R2, round 2).
  **Counts.** A count that describes a block sits right after its title as `Tag kind="count"` (danger for failures);
  never muted text at the far end. A signed change count (+5, −1, ~2) is `Tag kind="count"` in its tone; a phrase with
  a count stays sans. Inside a meta line or a sentence, a count is plain text; no bold number. The one exception is
  the counts of a catalog card. On a Projects card each number is `--text-primary` 650 before its muted noun. On a
  Datasets card each number is `--font-xl` `--text-primary` 650 over its noun in `--font-sm` muted, the counts
  spread edge to edge and the footer person at the right edge, so the card has no empty right side (owner
  2026-12-08). The Factory and Bookmarks group cards use the Datasets card recipe: identicon chip, name and flags
  (under the name below 440px of card width), the counts across the card, then a footer under a divider with its
  values at the right edge; the card body fills the card, so the counts and footers of a row line up. AI confidence is the
  phrase N% confidence in muted text. A problem count in a line of counts is a count tag in its tone, the neutral
  counts stay text (cv5 M5, Z7): the Experiments Jobs cell reads "ok/total", then "N failed" (danger) and "N cancelled"
  (warning); the experiment Queue strip "N queued · N running" then "N blocked" (warning); a remote queue head "N
  orphans" and "N stale" (warning). A problem count of 0 is not shown: no colour on a count that is not a problem.
  **Overflow** (`MoreTag`; Q02 C, Q49 C): hidden tags in a row end with a "+N more" count-tag button (run header
  settings with a chevron, table tag cells); in the run scope bar it is a passive `Tag kind="count"`. A list that
  grows says "Show N more" (`Button`, see "Show more"). A dialog list ends with plain "and N more".

- **Count box** (`CountTile`): one recipe for a count next to a label (tab, nav link, list option, a Categories field
  chip): grey box, mono, number in the exact centre; `tone="danger"` is the red tint with a readable numeral ("Errors
  18"). It is the one count badge (cv4 F12): no plain "· 3" count text after a label.

- **Level tag**: a `Tag` that starts with a three-bar level glyph; high red, medium orange, low grey; used for
  Feedback Priority and Complexity.

- **Labels above values** (Q06 B): a label above a value is small, grey, normal case (`KeyValueGrid`, run header
  facts); only table column titles, block titles and the `Eyebrow` are uppercase.

- **Chip** (`Chip`): interactive filters only; `--chip-height`, rounded outline,
  sans `--font-sm` / 600, counts mono. Passive metadata never uses the chip
  recipe. `tone` or `series` sets the colour of the selected state (a status
  filter in its status tone, a category group in its series colour); hover on a
  selected chip deepens to `--tint-strong`, pressed is `--bg-active`.

- **Eyebrow** (`Eyebrow`): `--font-sm` (`--font-xs` only inside a pill), 600-700,
  muted, uppercase, `letter-spacing` 0.05em-0.12em.

- **Stat card / stat value** (`Text`, `StatStrip`): label `--font-sm` / 600 /
  muted / normal case (Q06 B); value `--font-stat` / 700 / mono / `tabular-nums`
  (primary, or a `--score-N` colour when it encodes a score). Mid-tier stats in
  drawers and tiles use `--font-xl`. The unit glyph is smaller and muted but sits with no gap (3.1s); percentile
  marks read p50 2.3s, lowercase. The Performance pages write a value with its unit through `Quantity`: unit words
  after a space ("20 of 50 users"), a unit glyph with `tight` ("48.0s", no gap).

- **Connected statistics** (`StatStrip`): primary summary bands; the strip owns
  the outer border, cells have dividers and no card borders, labels sit above
  mono values, and a leading icon aligns to the top of the label/value stack.
  Tiny card-footer metadata, the Runs-table repeat-run group metrics row, and
  compact model-card metric matrices are not stat strips. With a section
  heading, use the compact one-row variant. It is the one band for every summary of numbers (icon tile, label,
  number, optional sub-line); labels are 13/600 `--text-secondary` with the icon tile. The number is never coloured by
  tone; the tile colour follows Q13 (plain grey, done green tick, problem red above 0, Problems orange above 0). A
  sub-line only for a fact. The "mini" variant is for a card. Kind cards are the named exception. Queue environment
  cards use the StatStrip band. Live day numbers are a StatStrip band. A number that is a link is white and turns
  green on hover with no underline. Under 800px of viewport the cells go two (band) or three (compact) to a row;
  `pairs` makes the strip answer to its own width instead: one row, then two cells to a row under 600px, so four cells
  read 2 x 2, never 3 + 1 (default off; a page never overrides the strip's grid).

- **Stat tiles** (`ui/StatTiles`, owner 2026-11-18: the first qym's tiles): seven or fewer equal, separate tiles
  (each 1px `--border-subtle`, `--radius-md`, `--card-bg`, `--space-sm` apart) (the repeat analysis). Each tile: an
  uppercase `--font-sm` 650 `--text-secondary` label with its `HelpMarker`, the value in `--font-stat` mono 700 in its
  band colour. A tile with a banded value draws the band colour (`--tone`) as a `--rail-width` rail along its bottom
  edge; a tile with no band (latency, errors) has no rail. The help marker explains the figure, so no sentence is drawn
  under the value (it is the tile's tooltip and accessible description); no groups, no hover. The grid answers to the report column: one row of N from 900px, a 12-column 4 + 3 split
  below that, two per row and a full-width last cell under 480px. `StatStrip` stays for connected summary bands; its
  `compact-header` variant (a section head's counts) draws the number at `--font-md` with a 20px icon tile.

- **Subsection** (`ui/Subsection`, round 10): a named part inside a report section (Repeat performance, Between
  metrics, Across passes, Response time, Inside the traces): a 3px `--accent-primary` bar at the inline start, the
  `--font-subsection` (15px) / 650 title (cv4 F10) and one muted `--font-sm` line on the same line, controls at the end, then the body; 20px
  between two subsections. It is the one sub-grouping recipe of the report pages; a card title is never a subsection.

- **Section boundary** (`ui/SectionBoundary`, round 10): every report section's body renders inside one, so a render
  error shows a compact `ErrorState` with Retry in that section and never blanks the page.

- **Scores** (`ScoreValue`): score-bearing values use the five-band
  `--score-1..5` ramp, direction-aware via `src/lib/metrics.ts`. Lower-is-better
  metrics read the ramp inverted; a metric that declares no direction stays
  neutral (no good/bad colour, Pass/Fail, "best" or winner). A lower-is-better
  metric leaves task and scorer errors out of its mean; an errored value shows
  "Error" or the warning glyph in `--metric-error`, never a coloured score, a
  "best" or a histogram bucket, and the error count sits beside the mean. Raw
  numeric metrics stay neutral and confidence intervals stay muted. `variant="pill"`
  shows the band as a `--tint-soft` fill (cards, stat strips, compare averages); the
  number and the `Band n of 5` title stay the non-colour cue. `variant="plain"` is the band-coloured number alone,
  for table cells: the runs table shows a score as that number, centred under its header, with no bar (rounds 8, 9);
  the run Items table does the same in 120px columns (C149), and so does the dataset Items table. `ScoreValue` defaults
  to one decimal: one decimal in every table, ties allowed; no adaptive decimals. A score in a table cell is the plain
  number, centred, never a `ScoreBar`. Whole percents only on axes, thresholds, ranges and shares. Live follows the
  same score format: one decimal, band colour, centred in tables; spec precision does not change percent digits.
  **Pass threshold (C220):** where a metric declares a pass
  threshold, the run Items scores and the Scores section's ring and mean are plain `--success` when the value passes and
  `--error-text` when it fails (`ScoreValue verdict`, `BandValue verdict`, the ring's `data-tone`); the title names the
  verdict. Bands stay everywhere a threshold does not apply.

- **Run name and entities**: a run is written by `RunName` (sans, a link when it has a target, mono only when the label is a
  bare id) and the task, dataset and model by `TaskTag`, `DatasetTag` and `ModelTag`, on every surface (runs list,
  overview, admin, run header, compare cards, analysis header, Reviews rows, Live turn evaluator line, Live worker
  summary, Live Judges and unregistered dataset names). A name that opens a page is white at rest, green on hover, no
  underline (Q35 A). An input shows as `promptPreview` (its prompt line, never
  raw JSON) wherever it is a table cell (dataset items, analysis targets, run Items).

- **Dataset with version** (`DatasetVersionTag`, cv4 B1, X2; the first qym's "name | v1 | prod"): the dataset tag
  shows the name, then the version after a 1px `--border-strong` divider, mono, 600, written "v" + number; each other
  alias follows after its own divider in muted mono. The version's colour is its status (owner, 13 Nov), with the
  tones of the datasets `VersionBadge`: `--success` when the `production` alias points at that version, `--info` for a
  published version, `--warning` for a draft, `--text-secondary` when the status is not known. No "Production" word or
  Flag follows the tag: the tooltip names the status. The API sends the status as `dataset_version_status` (and
  `status` in each `datasets` entry). The runs table Dataset column, the run header Dataset fact and the hero dataset
  chip of a union run use it. A run with no version shows only the name. An alias segment is written `@alias` (the
  at-sign of the run label, in `--text-dim`), with the tooltip "Alias X: a name that points at vN" (cv5 M3). One alias
  form everywhere (cv5 Y5): `@alias` in the dataset tag, in the hero chip, in the version switcher (each version row
  shows its aliases) and in the Lineage alias tags; each place keeps its own surface. The hint of the alias segment is
  the shared `Tooltip` (hover and keyboard focus open it), and the tag's title does not repeat the alias.

- **Run identity (compare)**: a run is always `RunTag`: a 10px `--radius-sm` swatch in its series colour
  (`--chart-1..8`, `runColor`/`runSeries` in `CompareContext`), the mono letter (the unique key beyond 8 runs and for
  colour-blind readers) and the name (`run_name`, label as fallback, truncated, full label in the tooltip). A cohort side
  is the `RunTag` swatch and letter; no role Tag and no Side pill. Run
  colour is identity, never verdict: text is never run-coloured. Elements that belong to a run carry
  `useRunMark(index)` (`data-mark`, `data-series`, hover and keyboard focus-visible handlers) inside the page's
  `SeriesHighlightRoot`, so hovering a run dims every other run's cards, cells, rows and legend entries (no layout
  change; instant under reduced motion). `ScoreBar` takes `marker` (a decorative tick at the baseline position, used by
  compare category cards) and `height="md"`.

### 3.4 Data tables

**Search placement (cv4 F15, owner 2026-11-12).** On a page with a card grid (Projects, Datasets) the search box is in
the page header action row, immediately before the primary action. On a page with a table the search box is the
first control of the table toolbar. `SearchField` has one look and one height (24px) on every page and surface.
The datasets catalog and Deleted datasets follow the Projects layout (feedback 17 Nov D6): a constrained, centred page;
the header row holds Sort, the search, New dataset (primary), then the Deleted datasets link.

**List toolbars (C152).** Every list toolbar starts with a 260px search (runs, experiments, queue, deleted runs,
reviews), then its filters. The search is `SearchField` at `var(--search-width)`, labelled "Search <things>". Every list
search sets `shortcut="/"`: it shows the "/" hint (`ui/Kbd`, 11px) and the "/" key focuses it. Pickers inside a card
or popover stay full width. No raw `<input type="search">` in feature code. A list count shows only in the footer
range; a toolbar has no count. A count tag after a card title or a name is not a list count.

- **Data table** (`DataTable`, own `<table>` markup, `role="grid"`; `treegrid` when rows expand): sticky header
  `--table-header-height` in `--font-sm`, `--text-muted`, `--bg-elevated`, uppercase, `letter-spacing: 0.05em`, 650 (a
  header's minimum width is measured on the drawn header string, never on its accessible `label`: round 10, D10-8);
  body cells `--font-base`, `--text-secondary`, sans (this header/cell recipe is locked in `.thead th` / `.tbody td`).
  A unit or a percentile header keeps its case through `Column.headerCase: 'as-written'` (p50, p95, ms: the stat
  rule writes them lower case), the rest of the header type unchanged; a page never restyles a header for it (A3).
  Row height comes from the density tokens `--row-compact` 36 / `--row-regular` 44 / `--row-comfortable` 56 (feedback
  17 Nov R1: each 4px taller; a density chosen on the old heights is dropped once, `DENSITY_SCALE`) (a two-line
  `secondary` cell raises the minimum to comfortable); a wrap cell clamps with no block padding. **Density and wrap
  (cv4 E1, X6):** a wrapping column (`Column.wrap`) follows the density: compact one line, regular two, comfortable up
  to five; a comfortable row of such a table is at least four lines high, so the three densities look different even
  for short text. A wrapping column never forces one row height for all densities. **Current row (cv4 X7):** a page's
  current row (the item an open side pane shows) is `activeKey`: it takes the focused-row tone and `aria-current` and
  never moves DOM focus. Every table stripes
  every second logical row at any row count: a page list mixes `--stripe-step` (2%) of `--text-primary` into the row
  base, a table in a run, compare or experiment report section mixes `--stripe-step-report` (1%); no row lines under
  stripes; the hovered row (`--bg-hover`) is always brighter than a stripe. Every admin table, Maintenance included,
  is locked to comfortable rows with no density menu (round 10); a leading identicon in a regular table is the 30px
  chip (cell 4, gap 1);
  **row ladder (cv4 F11):** stripe (faint, neutral) < hover `--row-hover` (`--bg-hover` with a 6% accent tint, so a
  hovered row never reads as a stripe; child rows and an open parent use it too) < selected `--row-selected` (a 15%
  accent wash) plus a 2px accent bar; every first-cell rail (open group, child rows, selected bar, state rail, the
  start of the focus frame) is drawn on the first visible cell, also when the select column is reserved at 0px;
  **row primary text (cv4 F4):** in a clickable row the primary cell (`Column.primary`, default the `cardTitle` or
  first priority-1 column, or any element with `data-row-primary`, `RunName` links included) turns `--accent-primary`
  while the row is hovered or holds keyboard focus, never underlined; **flush corner (cv4 F2):** under a toolbar (or
  over a footer) the body is square at that edge, so the header row and the rows sit flush with the card edge; `rowState` draws a 3px rail (error, warn, live,
  new) and `error` and `live` also wash the row at `--tint-faint` (6%), the only washes allowed in a table; `off` draws
  no rail and no wash, it steps the row's text down the ramp (see "On/off state"); `live` is
  not drawn when a Status column already shows the live step (Experiments, cv5 M4; the runs list, 17 Nov R6). Numeric/ID columns add mono and `tabular-nums` per column type, scalar numbers are centred, header and values, in every
  table (C236: the default for numeric column types in `ui/DataTable/model.ts`; `align` overrides it); a column
  whose primary content is a score bar aligns its header to the bar's left edge. Column groups render a
  `--table-group-height` band above the header unless the table passes `groupBand={false}` (the runs, run Items,
  Charts, dataset Items and dataset Runs tables: one header line, the groups still label the Columns menu; C253). Trace
  and system column titles start with the `zap` Icon (12px, header colour); no typed glyph in any label. Sort glyph, header menu and resize divider show on hover/focus only;
  pinned columns (start/end) are opaque. The boundary has **no line** (round 9): while content is scrolled under a
  frozen edge, the pinned cells on that edge (the last start cell and the first end cell of the header, the group band
  and every body row) darken toward it with an 8px `--pin-shade` gradient inside their own box, in the cell padding.
  The start edge shades once the scroller leaves its start, the end edge while columns remain past the end; at rest, at
  the end, or with no overflow there is nothing. The sides swap under `dir="rtl"`. **A table's boundary is drawn by its
  own cells: nothing is painted over scrolling content or over a row that is not in the columns** (no overlay element,
  no shade outside the pinned cell), so a row without a pinned cell (the passes strip, an expanded item) has no shade and
  a glyph is never covered (round 7, owner rule).
  **Column widths fit the content** (`fit="content"`, the default for tables whose rows are not windowed): while the
  columns fit the scroller, each column is as wide as its widest cell or header (one measuring pass when the rows or
  the column set change, `FIT_MAX_WIDTH` 480px at most before sharing) and the spare width is shared in proportion to
  those widths, the way an auto table layout spreads it, so no single flex column takes all of it; a flex column may give
  width back down to its minimum so the others still fit; a cell that fills its column (score, delta) counts its
  declared width; a width the user dragged always wins; when even that does not fit, every column keeps its content
  width and the table scrolls (round 10: a declared width narrower than its content cut it with an ellipsis).
  `fit="declared"` keeps the declared widths. The widths are measured once per column set and density and kept
  through sort, page and poll, so the columns do not move while the user reads. **A filter measures them again**
  (feedback 22 Nov): a table whose filters change its rows passes `refitKey` (the filters of the rows on screen, not of
  a request in flight; the runs list does), and a new key reads the content widths afresh, so a column also becomes
  narrower. An empty result keeps the last widths.
  **A list keeps its view (feedback 22 Nov):** the runs list remembers its filters, sort and page per project and tab
  (`useRunsView({ remember })`, `sessionStorage`). Opened without a view in its URL (the sidebar link) it starts from
  the last one, from the first render; a URL that carries a view always wins; clearing every filter clears the memory.
  **What may pin (feedback 17 Nov D3):** only an identity column pins, at the start (the run name, the status of a
  wide runs table, a dataset item ID); the `#` column, a position or combo number and an actions column with a body
  (row actions, the run Items Trace tile) never pin by default: they scroll with the row. The one exception is a
  `Column.menuColumn` (the runs Actions menu, the trash Restore menu): it pins at the end, because it is see-through
  (one 20px handle on the hovered row, no line, no shade) and the row's menu must be in reach at every scroll
  position, not only at the end of the row. A reader may still pin any column from its header menu, and the fold
  rules below then apply.
  **Fold column** (`Column.foldLabel`, round 8): a pinned-end actions column is not a frozen
  block. While the scroller has columns past its end edge, a row shows one borderless 20px handle (`chevron-left`, named
  "Actions for <row>") at the inline end while it is hovered or focused (every row on a touch screen; round 10: a handle
  on every row covered the scores under it); the rest of the cell is see-through, draws no line and lets clicks pass.
  The handle opens that row's cell in place (the usual opaque cell, focus on its first action; Escape, the handle
  or a press outside folds it). Scrolled to the end, or with no overflow, the column renders as usual, with its
  title (`Actions`, end-aligned; the title is hidden while folded). A fold
  column never shows a boundary line or shade, in any state. A row with nothing to act on has no handle. The
  `rowActions` column of every `DataTable` is a fold column while it is pinned at the end (by default it is not
  pinned, so it renders as a normal last column): no pinned shade, one handle on the hovered row while
  columns remain past the end (Q37 A). **cv4 X8:** the column folds only while the columns past the end are at least as
  wide as the column itself (with less, it stays open: a see-through cell would show its own empty slot as a dark
  strip); the row paints its tone under a folded cell; one handle shows at a time (the focused row's only while no row
  is hovered). The run Items Trace column is a normal last column that scrolls with the row (D3). **Row
  actions** (owner decision, Nov 1: "all action buttons inside >"): the runs Actions column is a `Column.menuColumn`
  (a fold column with no body) whose cell is one `RowMenu`: a borderless 20px handle (`chevron-right`, named
  "Actions for <row>", `--bg-elevated`) on the hovered or focused row (every row on a touch screen) that opens one
  menu with every row action. Each item leads with its action tile (`ActionTile`: the tone's `--tint-soft` 20px square,
  12px glyph), so the menu keeps the row's iconography: Open auto-analysis (sparkle, `meta` purple tile and label),
  Submit (`send`, accent; never a check, which reads as a status), the review items (Approve `check`, Reject `close`
  danger, Unapprove and Unreject `retry`, Transfer ownership on the review menu's `file` tile), then Delete (`trash`,
  danger) after a separator. No tile sits in the row itself. Pass rows carry the same handle and menu (Open
  auto-analysis, Open pass, Delete pass). `DataTable` draws `rowActions` as tiles (see "Icon action"). Every action
  menu item starts with its `ActionTile`; export items show the file-type glyph (`sheet` CSV, `xgrid` Excel, `braces`
  JSON, `braces-lines` JSON Lines, `picture` SVG, `html-file` HTML) (Q01 A). A menu item shows the `external` Icon
  only when it opens a new tab. No open action beside a name or a row that already opens the same page (Q07 B).
  **Keyboard** (`singleTabStop`, the runs table, C089): the rows are one Tab stop (the grid pattern): arrows and j/k
  move between rows, Enter opens, F2 moves focus into the focused row's links and buttons (Tab walks them) and Escape
  returns to the row. A focused row draws one closed 2px accent ring inside its edge. The first Tab into the table shows a `Skip to pagination` button at its top start (hidden until
  focused). A cell keeps `--space-xs` of block room inside its clip, so a control's full 2px focus ring shows (C090). Wide
  tables expose only the persistent mirrored horizontal scrollbar rail (never both native and mirror), which is the
  overflow cue. Below 640px tables that declare
  column `priority` become stacked cards. Chrome parts (`DataTable.Toolbar`, `DataTable.Footer`, selection bar, Columns
  and Density menus) sit inside the card on `--bg-surface`. `ScoreBar` takes `size='lg'` (14 to 16px track, value inside the bar), `series` and `index`; `DeltaCell emphasis`
  renders the pill outside the noise band. Cell kit (`ScoreBar`, `DeltaCell`, `TwoLine`, `IdCell`,
  `RelativeTime`, `TagsCell`, `UserCell`, `ProgressCell`, `StatusCell`, `NumberCell`) lives in `ui/DataTable/cells`.
  Pages never restyle table cells; they supply columns.
  **Child rows** (`childRows`, round 4): the children of an open row are rows of the same table, rendered by the same
  column model (so reorder, freeze, hide and resize apply to them at once); they sit on `--bg-void` with the open parent and
  the full-width block that follows them carrying one 3px `--accent-primary` rail (`--rail-width`), no wash, no opacity, no
  zebra, one density height, `aria-level` 2 with `aria-posinset` / `aria-setsize`. Card mode draws them as lines inside the
  parent's card (`cardChildColumns` names the second-line columns).
  **Column layout** (`reorderable`, `storageScope`, `maxPinShare`, `Column.lockOrder`): the Columns menu lists every column in
  display order, one row each: drag handle (pointer, touch, or keyboard: Space lifts, arrows move, Space drops, Esc
  cancels), visibility checkbox, muted group tag and a freeze toggle (`aria-pressed`, "Freeze Status"); the line between
  the frozen block and the scrolling columns can be dragged across. A menu header names the frozen count and any column
  suspended by the cap (the frozen block never takes more than `maxPinShare` = 50% of the scroller; the first frozen
  column always stays, and a frozen flex column is capped at that share too: a sticky cell stays inside its row, so a
  frozen column wider than the scroller would scroll away with the content). The header menu has Freeze / Unfreeze, Move left / right / to start, Hide, and
  `Alt+Shift+Arrow` moves the focused header. Layout (order, pins, widths, hidden, density) is one object saved under
  `qym:data-table:v2:<storageKey>:<userId>`; an unscoped layout is adopted once. Handles and freeze toggles hide under 640px.
  **Cells.** Progress is `ProgressCell`: bar, done/total, a red count tag for failures (not on a Failed row). A
  live run in the runs list shows the same 40px bar and mono done/total after its status; a repeat run counts passes
  ("pass 2/3": the pass now running, out of the passes; the bar fills by item passes done) and each running pass row
  counts its items ("items 10/24"). The unit word is sans, before the numbers; a single-pass run has none (17 Nov R3).
  A per-row setting shows as a Tag with a pencil tile that turns it into an inline `Select` (Members role, Access level);
  no `SegmentedControl` in a table row.

- **Grouped table and table toolbar** (cv4 B5, C2-1, C2-8): a grouped table draws each group as an ordinary row, with
  the stripe and hover of every row; a click anywhere on the group row, or Enter, opens or closes it, and the chevron
  stays as the keyboard toggle; group rows have no fill of their own. A table toolbar is one row in this order: the
  search box, the toggles and selects (each select with its label inside, `triggerVariant="bar"`), and Export at the
  right end. The count shows in the footer range only (C152).

- **Report tables**: a raw table or div grid inside a report section (Trace statistics, Categories Compare, Scores,
  Step latency, sweep tables, experiment View as table, run Step timings) uses the `DataTable` header recipe and the
  report stripe; numbers are centred; no row lines. A short list of choices (launch environments) uses the table stripe
  on every second row and no row lines.

- **Show more**: one neutral sm `Button`, centred under the list, "Show N more" / "Show fewer"; tags in a row use the
  "+N more" count tag (Q02 C, Q49 C).

- **Filter bar** (`features/runs-list/FilterBar`, `MultiSelect triggerVariant="bar"`, toolbar `rows` slot): row 1 is search,
  Time and Origin; row 2 one 24px trigger per facet (96 to 168px, label then `· value`, the dot its own flex item with the same gap on both sides (cv5 Y13), accent tint when active),
  `More filters` for versioning keys and facets that do not fit (priority Status, Model, Task, Dataset, User, Version)
  and, right after them, one `× Clear n` in the danger tone, the count on its own red disc. There is no chip line (round 8: each trigger already names
  its value, and the status-bar sentence lists every filter). The table controls (Select, Columns, Density) centre on
  both rows. Facet lists are `emptyMeansAll` (every box ticked = no filter) and always searchable. `Range` (no
  ellipsis) expands From – To `DateTimeField`s (typed date and 24-hour time segments, a qym calendar with a Time field;
  a day picked alone covers the whole day: From 00:00, To 23:59; the URL carries `YYYY-MM-DDTHH:mm`, a plain day still
  reads), Apply and a red Cancel in place after the Time control, never a dialog; they stay open while a custom range
  is applied. A list applies on each click, no Done button. Under 600px the bar is search plus `Filters n` (and
  `× Clear n`), opening every facet in a drawer. In select mode the selection is a full-width line above the filter
  rows (round 10): the count (or Cohort A, locked, and Cohort B, green once it balances A), then Compare, Cohort,
  Submit, Delete and Clear, each a visible button with its icon, the ready action green, then `Done selecting` and the
  guidance. The score columns are the metrics of the filtered runs, so a filter drops the scores none of them has.
  The red `× Clear n` is `ui/ClearFiltersButton`; a single-value filter is `Select triggerVariant="bar"`; a checkbox
  never filters a list. Every list filter bar (runs, experiments, queue, feedback, trash, admin runs, dataset items,
  live turns, worker problems, reviews) follows the two-row recipe; Live turns uses the same facet triggers. A filter
  with its own fields (Metric bounds, Service status) expands them in place in a row under its trigger, applied on
  change; no popover and no Done button. A day picker expands in place after its trigger, as the runs Range does; no
  popover. Who made an item (Mine, "Created by") and item state are filters, never a switch (Q56 A); a switch stays
  only for a time range or a source. A two-state scope (item state) is a filter button with every value ticked by
  default, counts centred in boxes; no segmented switch.

- **Project dashboard** (`features/runs-list/OverviewPage`, round 10): the KPI band, the Trend card, then two panels of
  parts with one hairline between them: Live runs over Recent runs, and Pending reviews beside Approved runs. A run is
  one table line (Run, Task, Model, User, Status, Items, Date; Approved runs keep Run, User, Date), never a tag line
  under the name. An empty part says so on its title line ("No live runs").

- **Passes panel** (`features/runs-list/passes`): one surface and a 2px accent rail, sticky at the scroller start
  (`--dt-scroller-width`); one line, left to right: title, metric Select, the threshold as one inline `Slider`
  (`layout="inline"`: "Pass if ≥", a 220px track, the value once; it refetches on release; no chip, popover, number
  field or presets), the five statistics right after it (Pass@k, Pass^k, Avg@k, Consistency, Reliability) and one help
  marker; issues are one glyph plus count per pass (`!` danger, `~` warning, retry info).

### 3.5 Charts and distributions

- **Chart kit** (`ui/Chart`, `styles/marks.css`): every data mark is a `Mark` inside a `ChartTooltipHost`. A mark
  carries `data-mark`; with `onPick` it is interactive (a `button`, or an SVG element with `role="button"`, Enter and
  Space) and answers with `filter: brightness(var(--hover-brightness))` while its siblings dim to `--dim-opacity`
  (`:has`, graceful where unsupported); selected draws a 2px `--text-primary` outline (stroke on SVG) and dims the rest;
  focus is the 2px accent outline. Colour, outline and opacity only: no transform, scale or glow. `tip` opens a
  `role="tooltip"` (markup allowed) on hover and keyboard focus, pinned by a touch tap, closed by Escape; it replaces the
  native `<title>`. `SeriesHighlightRoot` + `useSeriesHighlight(n)` (compare) sets `data-series-active=n` so every
  `[data-mark][data-series]` of another series dims. Encodings: scores take bands (`bucketTone`), outcomes pass = band 5,
  fail = band 1, task error = an open `--error` ring on the axis, latency bulk is `--bg-active` and only the tail is
  `--score-3` (p90) and `--score-2` (p95), series come from `--chart-1..8`. A scatter shows two faint quadrant washes
  (fast and passing, slow and failing) and a legend with the same swatches. Hit areas are at least 24px. No native SVG
  `<title>` for a value; every chart hover box is `TipBody` (title, label/value rows, optional hint). An empty chart
  card keeps the plot height and centres an `EmptyState` title and one sentence (no layout jump). A latency bar is one
  flat colour; the percentile strip is blocks, never a blend. A heatmap cell with no value is empty with a muted dash;
  "no data" is never the loudest cell.

- **Chart card and bar recipe** (`run-detail/components/charts`, round 3 P1): every chart on the run page lives in one
  `ChartCard` (a `Card fill` that opens with a `CardTitle`: title left, then meta, legend and the card's own controls
  right; a plot slot of at least 146px that grows with a stretched grid row). **Card header (cv4 C2-3, X1, X16):** the
  title, its caption directly below; the controls at the end of the title row, a legend at the end of the caption row;
  no rule under a chart card header (the title row is the first line of the card body). A legend sits in the card header at the end, before the
  card controls; a date window sits muted after the title. Bars use one column recipe (`BarColumns`, round 5 R1 "well and foot"): each bucket is a
  two-row grid, the well (flex column `[spacer][count][bar]`, the spacer taking `1 - p` and the bar `p` of the free
  height, `--p` = count / max) and a foot of one constant height per plot (`--foot` = 4px + 14px per line: axis label,
  optional note and sub line). The well's bottom border (1px `--border-default`, bridged across the 4px gaps) is the drawn
  x axis and every bar bottom stands on it; a thinned axis label is a blank line (U+00A0), never a missing one, so no
  column can end higher than its neighbour. The count sits on the bar's top edge (a 16px line, 2px above it) and is visible
  at rest, never hover-only (the tooltip only adds the longer sentence). Bars are at most 44px wide with a 4px gap and a
  3px minimum when the count is above 0; an empty score bucket draws no count, pass/fail bars and "Passes passed"
  draw `0` in `--text-muted`. Axis labels follow one rule for every plot: every k-th label with
  `k = ceil(labelWidth / pitch)` (`pitch` = column + gap, `labelWidth` = characters x 7 + 6), column 0 always; the full list
  stays in the `aria-label`. When counts are wider than the pitch the plot is `data-dense`: each count takes the lowest of three 18px tiers whose box clears
  the earlier counts it overlaps (`countTiers`; no layout change). Boolean metrics are the same plot (Pass, Fail, Error columns, percentage under the label), not a
  horizontal split bar. Bars rise and counts fade in together on mount; nothing animates under
  `prefers-reduced-motion` (`animation: none`). Overview cards fill their rows (see **Overview cards**, RD12).

- **Box plot** (`run-detail/components/charts/BoxPlot.tsx`, round 3 P7, round 5 R2): the one glyph set for a distribution: box p25 to p75, a
  median line across the box (2.5px stroke in `--tone`, as on main; round 2 RD3), whiskers p5 to p95 with caps, a hollow mean diamond, a filled 90th-percentile
  triangle pointing down at p90 just above the box (RD5), dots outside the whiskers (at most 40 per side, min and max
  always kept). **One tone per plot** (`data-band` of the median for a score with a direction, so a failing pass is red; `data-series="1"`,
  `--chart-1`, for latency, tokens, cost, undirected numerics and step rows; the slow latency tail keeps `--score-2`); stroke, box fill
  (`--tint-strong` over the surface), whiskers, median and mean all take `--tone`. **No number row** and no median label (RD5):
  the data minimum and maximum under a 1px baseline at the ends of the data (one merged "a to b" label when they would collide), and all the
  numbers (with p90) plus the IQR are in the box tooltip and the `aria-label` (which ends with "band n of 5" for a band tone). No total
  is shown (round 2 RD3: the number row's caption is the item count only). The key is a `HelpMarker` "How to read the box plot" in the header; cards that stack rows (per pass, Steps) keep
  one muted key line. The picture is one `role="img"` named by a sentence; the clickable marks (box, whiskers, min, max) are a transparent
  overlay in tab order. Rows (`BoxTrack`) draw the same glyph per pass and per step. Box plot cards flow in their own grid rows under the
  histograms (`slot="box"`: 74px plot, no 146px minimum). `BoxGlyph` draws one mark (mean, median, interval, p90) at
  12px as the key in front of a KPI, so the KPI and the plot share a symbol. The latency distribution draws the strip
  box plot (`variant="strip"`) under its histogram on the same x scale (RD8); the strip's diamond is the one mean mark
  there, the histogram axis draws no second one (round 2 RD8; the axis diamond shows only when there is no strip, under
  two items). The `BoxGlyph` median is a short vertical line, the same mark as the plot (round 2 RD3).

- **Categories** (run detail, round 10, cv4 C2-4 to C2-6, Y4): a control row (a `SegmentedControl` Cards | Compare,
  stored in `?category_view=`, Cards by default; in Cards the key checkboxes, each key's value count a `CountTile`, then
  the "Overall average" tick key directly after them); both views list values best first; no sort button and no
  "overall N%" text. **Cards** shows up to three keys at first (the widest spread first), turned on and off with
  checkboxes (never pills); each key is a title and a grid of value cards: the value name in its band colour, Average,
  Items and Latency, and a 6px bar with the overall-average tick; a card toggles the item filter (accent outline when
  on). **Compare** ranks one key, chosen with a `SegmentedControl` "Category" (up to 5 keys that fit the column,
  else a searchable `Select`; stored in `?category=`), in one `Card`: header with the key, the value count and the
  "Overall average" tick legend; no insight sentence; rows `[value][bar + %][items][pass][latency]` as buttons that toggle the
  item filter (`aria-pressed`, `--bg-selected` and an accent bar, never a band fill). The bar follows the value name (value column at
  most 220px), is a 12px track in the average's band (neutral without a direction) with a 2 x 18px `--text-primary` tick at the
  overall average. Six rows show first, then "Show all N values". Under 640px a row is two lines (name, items, pass / full-width bar).

### 3.6 Run detail page

Recipes that exist only on the run report. They compose the primitives above and follow the same rules.

- **Run header** (round 3 P6, round 10, review group R4): three bands, nothing behind a chevron. Band 1 identity (name,
  passes tag, Copy run id, the status mark beside them, then a neutral "History N" button that opens the review log in
  a popover, C027; there is no Review history card and no Reviews nav link) and actions ("Compare with reference" in
  accent when the run has a reference, C034; one neutral "Actions" menu that holds the review action for the viewer's
  role first, Export HTML, Transfer ownership and Delete in red, each item with its `ActionTile`; the pager; all 24px).
  The same neutral "Actions" menu is the header menu of every page and bar (dataset, auto-analysis rail, launch
  wizard). The experiment header follows the run header: the main action and Actions sit at the end of the title row.
  A stop reason, or a rejected run's reject comment (C047), is one muted line under it. Band 2
  seven labelled facts (`dl`, 7 / 4 / 2 columns by column width), every value at the tag height and 600 so plain values sit
  level with tagged ones; the model tag carries the model recipe (series dot and tint). Each fact column is as wide as
  its content; when the row is too narrow a value wraps inside its column, never cut. Band 3 `KeyValueTag` chips (24px
  passive key / value; the key is capped at 20 characters and the full value wraps inside the chip, never cut, C-25) in the groups Versioning, Config, Metadata. Closed,
  the band shows the first row of chips; hidden setting tags show a "+N more" count tag (`MoreTag`) with
  `chevron-down` that opens the grid in place (Q02 C; `qym:run-hero-more`). Open, it is one grid: the group labels in
  the first column and, beside each, a dense 4-column `KeyValueGrid`, every group's values at the same x; a neutral
  "Show less" button with `chevron-up` ends the band. The card is the first qym's: a 2px
  accent gradient along the top edge (accent, secondary, tertiary, fading out) and a faint accent wash from the top-left
  corner; no status rail. Empty values (`{}`, `[]`, blank text, null) are left out of the bands and a group with none
  is not shown; 0 and false stay (RD2).

- **Experiment box** (official runs, RD1): the title row (Experiment, the Official run flag, its links) ends with a
  neutral sm "Show details" / "Hide details" button (`chevron-down` / `chevron-up`, `aria-expanded`). The fields start
  collapsed; the reader's choice is stored (`qym:run-experiment-open`) and wins. Empty values hide as in the header.

- **Run page filters**: the run page has one clear control, the red `× Clear n` (`Clear`, then the
  count on its red disc) in the sticky nav; tags and notices below it have no clear of their own. The one exception is
  the Items bar (RD11): each active filter is a selected `Chip` with its own × (`onRemove`, "Remove filter: …"); a
  field filter names its field in `--text-muted`, then its value clamped to one line with an ellipsis (40ch at most),
  the full filter in the hover text and the accessible name.

- **Overview cards** (the metric cards of the run page's Scores section, formerly "Overview"; cv4 C1-3, C1-4, Y9; the
  first qym's card): one anatomy for every card. Title row: the metric name
  as the `CardTitle` (it wraps and is never cut), the count Tag ("N scored"; a plain number has its count in the number
  row instead) and, for a box plot, the help
  marker at the end. Number row: a score's 40px ring and mean at `--font-stat` in its band colour (plain green or red
  against a pass threshold) with the plot's hatch key ("Errored items") at the row's end; a plain number's mean at
  `--font-stat` in the box plot's tone (`--chart-1`) with the key "◇ mean per item" and, at the row's end, a quiet caption "N items" (`--font-sm`, `--text-muted`,
  tabular figures; no total, round 2 RD3). Then the plot: a histogram, or a strip of three equal
  KPI columns, each led by its `BoxGlyph` (Median, 50% interval "p25 – p75", 90th percentile; no Min or Max, RD4, RD5)
  with hairlines, over the box plot. Foot: a hairline, then the error
  note; when one card of a grid has a note, every card of that grid keeps the foot line, so the plots stay level. When
  every score card has the same note, the note and the hatch key show once, in one line under the grid, and the cards
  have no foot (cv4 Y9). Task-errored items count as 0, as declared. No header band, no side rail. Cost per item is not
  shown.
  **Grid (RD12): the cards fill every row.** A card is at least 330px, so the section width gives the most cards a row
  holds (1 to 6; 3 at 1600px with the sidebar). The cards split into the fewest rows, as even as possible, fuller rows
  first (at 3 per row: 4 = 2 + 2, 5 = 3 + 2, 7 = 3 + 2 + 2), and the cards of a row share its full width: no empty
  column, no lone card beside empty space; one card takes the full width. The score cards and the box plot cards keep
  their own grids (score cards first), so each balances its own rows. `lib/metricGrid.ts` sets the tracks and spans per
  column count; container queries pick the column count. A row's cards share one height. Bars stay at most 44px wide.

- **Consistency** (the run page section of a repeat run, formerly "Repeat run analysis"; round 10, cv4 C1-5 to C1-7,
  Y13): the stat tiles, the By pass table, then the "Repeat
  performance" subsection: Performance across attempts (Compare / Pass@k / Pass^k / Average, Chart | Table; a
  line-sample legend with "95% CI" under the head; every point labelled when the plot is at least 640px; "Attempts
  allowed") beside "Passes correct per item" (`PassCountCard`, round 25: the one card the compare Consistency section's
  "Runs correct per item" also uses: one caption, a column per count, click to filter). No metric or "Pass if" readout under the title (the sticky nav holds both). The
  y axis fits the shown series and their band (`curveAxis`: 15% margin, 1/2/5 steps, clamped to 0 to 100%; fifths of 0
  to 100% when the curves cover 60% of the range or more), so a narrow band does not look flat. **By pass** is a
  full `DataTable` with `hoverEdge` (every head sorts, a number column from the highest first and a missing value last; every column resizes; the head menu sorts, pins and hides; the layout is saved per user): Pass (the pass name, sans 12/600, a link, no dot; round 25: the compare Step timings names are the same), every metric (the page metric
  first) centred, Avg latency, Median latency (`zap` Icon), Errors (red above 0), Items. Every value is a plain `ScoreValue` in its
  score-band colour. The best and the worst pass of each metric are a subtle highlight behind the value: a
  `--control-radius` pill of `--success` (best) or `--error` (worst) at `--tint-soft`, no word, no glyph, no border,
  with a title ("Best pass for quality") and a hidden word; the number keeps its band colour. Every value has the same
  padding, so a highlighted value does not move. Passes compare on the shown, rounded value, so every tie is marked
  (cv4 Y13); no highlight for a metric with no direction or when every pass shows the same value. The table ends after the last pass (no summary rows). The Pass column is pinned at the start. The Table view of Performance across attempts follows "Report
  tables" (RD7): a `DataTable`, k centred as a number, every value a plain `ScoreValue` in its band colour (Pass@k and
  Pass^k as percentages; Average in the metric's type and direction), "—" for a missing value. The per-pass score spread lives in Deep analysis, "Across passes".

- **Deep analysis** (round 10; C221, C167 Nov 1): "Between metrics", the correlation matrix beside the relationship
  scatter from 1000px of column; the scatter's X and Y pickers and r sit in its head, its legend on its own row under the
  head. The matrix is a heatmap of strength only: one `--chart-1` ramp by |r| on a fixed 0 to 1 scale (strength is
  neither good nor bad, and teal and purple are not data), the sign in the number (+0.20, −0.15), a blank diagonal, and
  a small "|r| 0 to 1" key under it. The scatter fits both axes to the data with 5% padding (a threshold line, when the
  chart draws one, stays inside). For a repeat run, "Across passes": the page metric's box per pass, on an axis fitted
  to the passes' whiskers with `curveAxis` (margin, clean steps; the full 0 to 100% only when they cover 90% of it, cv4
  Y7), so the boxes do not sit in one half of the plot. Both Deep cards follow the card header recipe.

- **Quality vs latency** (RD9): a boolean page metric has no threshold line and no "Pass" legend entry (the zones and
  dot colours say pass and fail); its y axis reads false / true, and a repeat run's per-item share of true passes keeps
  0 to 100%.

- **Errors** (round 10, cv4 C2-7, X1): one group per kind (Task, Metric, Trace, Analysis): a 24px icon tile, then a
  `CardTitle` with the kind in its colour (`--error`, `--metric-error`, `--warning`, `--accent-tertiary`) and its
  total, and the meaning for the numbers as its caption; then message cards in a grid (no table, no sideways scroll):
  the message and its detail, one line each with an ellipsis, as compact as on main (round 2 RD10); only when the text
  is cut (measured, `scrollWidth > clientWidth`) a quiet text control "Show more" / "Show less" with a 12px chevron
  (`--font-sm`, `--text-muted`, no fill or border; `aria-expanded`, `aria-controls`) sits under the card text and opens
  the full text in place; it does not toggle the card's filter, the count in `--font-xl` mono in the kind's colour (no "errors · N items" subtext; the
  item count is in the hover text), and a 4px bar of its share of the kind. A card
  toggles the item filter (`aria-pressed`); the active card has an outline in the kind's colour, a `--tint-faint` wash
  of it and a "✓ Filtering items" line, so it does not rest on colour alone (RD11).

- **Items table columns** (review group R2): #, Status (the item result as a `StateTag`), Input, one 120px centred score
  column per metric (page metric first), Latency, then the open-trace action: a green action tile (`IconButton tile`) with
  the `trace` glyph and the tooltip "Open trace", in a normal last column that scrolls with the table (not pinned, C230).
  There is no Reason column (C017). The `list` glyph is for filters only; the item pane's Open trace tile uses
  the `trace` glyph too. A row opens its item in the item pane (see "Item pane"); the table has no chevron column.

- **Item pane** (owner 2026-11-14, "Version 10"; `features/run-detail/components/items/pane/`, on the compare page
  `features/compare/components/items/pane/`). An item never opens in place. A row of the items list opens the item in
  a pane at the side of the list; the same pane serves the run page, the compare page and the Sweep table. It replaces
  the inline item view (`ItemCard`, `ItemBar`, `OutputRegion`, `MetricMatrix`, the compare `ItemDetail` and
  `OutputCard`), which no longer exists.
  **The row.** The row says "opens the item": pointer cursor, the hover step of the row ladder (`--row-hover`), the
  focus frame, and the row's primary text (the `#` number) in the accent while the row is hovered or holds keyboard
  focus (cv4 F4). No chevron and no `aria-expanded`: nothing expands. Enter and Space open the item; a click on the
  open row, or Escape, closes it and the focus returns to the row. The item in the pane is the list's current row
  (cv4 X7): `DataTable activeKey` on the run page, `aria-current` and the same tone on the compare list. The compare
  row shows the item's prompt (`promptPreview`), as the run page's Input column, never the braces of a JSON input.
  **The frame** (`PaneShell`). The `Drawer` surface with no scrim (`--bg-surface`, a 1px `--border-default` start edge,
  `--shadow-dialog`), fixed from the lower edge of the page's sticky section nav down, so the page's Metric and
  Pass-if controls stay in reach. A splitter at its start edge has the `SplitPane` look (a 3px accent line on hover,
  drag and focus; `role="separator"`, Left / Right 16px, Home / End, double click = the default width). The default
  width leaves 240px of the list in view; the width is the person's (`localStorage qym:item-pane:*`). The run item
  pane grows by itself to the width its metrics table needs (I16, owner: "dynamically expand the drawer (must leave
  25% of the runslist shown, so maximum 75%)"): never past 75% of the page area (the viewport minus the sidebar), its
  default inside the same cap, never below the person's width, never stored; it gives the growth back when fewer
  passes are in view. A drag or an arrow key at a layout keeps the person's width for it. Full width is not capped.
  `width.ts` holds the rule; the compare pane does not grow.
  Header, one row: the item number (mono, `--font-md` 650), the verdict as a `StateTag`, the item id (mono, muted,
  never cut); then the actions at the row's end. Every icon action is the plain icon action ("Icon action", §3.1: no tile, the glyph turns green on hover) with the shared `Tooltip`
  (`Act`): Open trace, Copy link, Full width, then the pager, then Close (the close glyph, as the close of a Drawer and a Dialog: red on hover, G3). The one tile of the pane is the score edit at the end of a metric row, because it is a row action of a table. The pager
  is the run pager's recipe (`RunPager.module.css`: arrows around "N of M"; the neighbour shows on hover and keyboard
  focus). Under the row: the item's prompt as the title (`--font-lg` 600, two lines at most). J / K step through the
  list in its own order, across its pages. Escape closes the pane from anywhere on the page, also on the same press
  that closes a tooltip; a text field, a menu or a dialog keeps its own Escape. There is no "Open in Langfuse" link.
  **Order of the body**: Input on a row of its own, then Expected beside the output (the default: Expected is the
  first column, the outputs follow; a narrow pane wraps them), then the `Subsection`s Metrics, Execution, Metadata
  and Root cause. The icon action in the head of Expected ("Stack Expected and Output" / "Show Expected beside
  Output", `LayoutAct`) puts Expected on a full-width row of its own over the outputs, or back; the choice is one
  setting for the run page and the compare page, kept in the browser (`useTextsLayout`). With Expected in it, the
  Output row is titled "Expected and output" and takes no result tone. Root cause is a `PaneSection` as the other
  three (same head, no line over it; closed at first), not the `Disclosure` of the cards.
  **The whole head opens the part.** A click anywhere on the head row of a block, of the Output row or of a section
  opens or closes it, not the title alone: the title button's `::after` covers the row and the row's controls stay
  over it; the hover fill (`--row-hover`) covers the whole row.
  The Output row (`OutputRow`, shared with the compare pane) has one head on the pane ground: the "Output"
  `Eyebrow` once (lined up with the block titles), then the row's controls; under it the outputs side by side
  (`minmax(min(100%, 280px), 1fr)`, one output takes the full width). A feature sets no title size: a section head is the
  `Subsection size="compact"` head (`--font-md` / 650, a step under the `--font-lg` prompt title; G1).
  **Block** (`Block`): an inset fill (`--bg-elevated`, `--radius-md`) with the meaning of the part on a 3px start rail
  (`--rail-width`, `data-tone`): Input `info`, Expected `gold`, Output `success` only when it passed and `danger` when
  it failed or the task failed, else neutral (no rail). Green never marks Expected. The block title is the `Eyebrow`
  in the tone's text colour; a title that is a name (the run of an output) is shown as written. The Input, Expected
  and Output titles are **never muted** (feedback round 3), in every state (a plain title or the button that folds the
  part, open or folded, hover, focus): a neutral part (an output with no result) shows its title in `--text-primary`.
  The "Output" title of the Output row takes the tone of the one output in view (`OutputRow tone`); with several
  passes or runs in view no single result applies, so it is `--text-primary`. The fold arrow stays `--text-muted`, as
  the arrow of a JSON key. The block's actions
  are icon actions at the end of its head. The raw JSON switch (`braces`, `aria-pressed`) changes its own block only.
  **Controls on a block.** The pane body sets the inset-card control tokens of a `ReportSection` body
  (`--control-fill`, `--button-fill` and their hover and pressed steps, translucent), so a well is one step and a
  button two steps over the pane ground or a block. No pane rule sets the fill, edge, height or font of a control.
  **Values** (`Value`, `FieldList`). Plain text is prose: sans `--font-md`, line 1.6, as wide as its text up to
  `--field-measure`; right-to-left text takes the line and starts at its right edge. A JSON value shows its fields:
  each key above its value; short values share a line, a long text, a table or code takes the line. **JSON colours
  are the one token set `--json-*` (cv5 H3), in the fields view and in the raw view:** key `--json-key` (blue), string
  `--json-string` (green), number `--json-number`, true / false `--json-boolean`, null `--json-null`, punctuation
  `--json-punct`. A key is mono, as written, and wraps. A value that is one sentence or more is reading text and keeps
  the text colour; a short string value (an id, a label) is mono in the string colour, never plain white. A nested
  object is a tile under its key, one step lighter than what it is in (the text colour at 4%), at any depth. A list of
  like objects, `{columns, rows}` or a list of lists is an embedded `DataTable` (compact, report stripe, sortable,
  numbers centred, "Show N more" in the centre of the table footer). A query or code string is a `pre` on
  `--bg-surface`; a one-line SQL query is laid out by clause (white space only changes) and its keywords take the key
  colour. **Fold:** a text or code value longer than 40 lines (or 2400 characters) shows its first 40 lines and the
  `ClampedText` control, a neutral "Show more" / "Show less" button; a shorter value shows in full, because the reader
  opened the item to read it. Nothing fades over the text.
  **Difference marks.** The words that differ between Expected and Output get one quiet wash, the same on both sides:
  `--warning` at `--tint-strong`. Not green and red: those two colours say passed and failed in this pane. The `diff`
  tile (run page) or the `SegmentedControl` Expected | Baseline | Off (compare page) switches them.
  **Passes in view** (feedback 17 Nov I1, I7, I8; round 2). A multi-pass item picks its passes with `ToggleChips
  variant="plain"` (`min={1}`, labelled "Passes in view", they wrap) in the head of the Output row. At most three
  passes are in view (`OPEN_PASSES`): a pick past three replaces the pass picked earliest (`pickPass`; the chip's hint
  says "Show pass N in place of pass M"), and the muted `--font-sm` hint "Up to 3 at a time" follows the chips when
  the item has more than three passes. Then one neutral shortcut at the end of the line: "Not passed only" (the passes
  that did not pass), or "First 3 not passed" when more than three did not pass. There is no "All passes". It opens
  with three passes in view from the first pass that did not pass (`defaultOpenPasses`). Each pass in view gets one
  Output column (head: "Pass N", its verdict `StateTag`, the latency, then the actions; the row says "Output" once, so
  a column head does not), one score column in the Metrics table (then Mean) and one "Root cause, pass N" column.
  Expected marks the words the first pass in view does not have and says "Marks against pass N". A pass has no
  colour: the glyph after its name is its verdict.
  **Blocks fold and scroll** (I2, I3; round 2: "instead of show full height i prefer scrollable containers"). Input,
  Expected, the Output row and the sections open and close from their title (an arrow first, kept for the session).
  A long body is capped and scrolls inside its block: Input `max(160px, 25vh)`, Expected `max(160px, 30vh)`, an
  Output `max(240px, 45vh)` (`CAPS`), so on a laptop screen the whole box, its bottom edge and its scrollbar are on
  screen. No button lifts the cap and no fade covers the text; the scrollbar of a capped body is the platform's
  classic one (base.css, the `--scrollbar-*` tokens), always shown. A body that scrolls is a named region
  ("Output of pass 2, scrolls") that takes the keyboard focus. No splitter and no full-width action: the columns share the width
  evenly (beside the outputs, Expected takes the height cap of an output), and the pane itself resizes.
  **Large JSON** (I4). A value of more than 40 parts with groups in groups opens its first level only; each group or
  list of objects folds from its key line (arrow, key, "N fields" / "N items") under a toolbar with the
  "Expand all" / "Collapse all" icon actions (`FoldButton`, G4), their glyphs in line with the key arrows.
  **Closing** (I10). A click outside the pane closes it (no focus move); a click on a row of the list opens that row's
  item instead, and a text selection drag, a menu, a dialog or a toast keeps it open.
  **Metrics table.** One table in a neutral block: the column titles in the type of a `DataTable` header (`--font-sm`
  650, 0.05em, upper case, muted); a metric name mono, as written, the page metric in the accent; the score a
  `ScoreValue`, centred; "Pass if" mono muted; the reason sans `--font-md`. The only wash is `--error` at
  `--tint-faint` on a metric below its threshold; the row in edit and the open row take `--row-selected`. A count
  of failed metrics is a count `Tag` (danger) after the section title; a task error is a `StateTag`. An edited score
  shows the `Tag kind="accent" tone="warning"` "edited". The score edit is the platform's `ScoreEditor` (field, Save
  primary, Cancel neutral, Reset) with one muted hint line. What a scorer recorded beside the reason is closed until
  the reader opens it (a chevron at the start of each metric row, `chevron-right` closed and `chevron-down` open; a
  click anywhere on the row does the same; the neutral "Expand all" / "Collapse all" button at the end of the Metrics
  head for all; an open row takes `--row-selected` and a 2px accent start bar; with several passes in view the details
  show one column per pass): one `--bg-surface` tile under the row, short
  facts first, then text, tables, groups. **One line per metric at every width** (I16): the arrow, the name, the
  scores, Mean, Pass if, the reason and the edit tile share one line; there is no stacked narrow layout. Each track has
  a smallest width (`metricColumns`: name 148px or the measured width of the longest name, up to 360px; score 68px,
  Pass if 64px, reason 200px), the pane grows to their sum,
  and past the cap the table scrolls sideways in its own block, the header with it. The arrow and the name are pinned
  (sticky) on an opaque fill of the row state (block fill, then the row's own: default, hover, open, failing); when
  scrolled, the name shows a 1px `--border-default` edge. Open details and the score edit line stay pinned and as wide
  as the block in view. A name stays on one line; only a name longer than 360px wraps in its cell (never cut).
  **Compare page.** A run is named by its `RunTag` mark and its name as a `data-link="name"` link to the item in that
  run. The baseline is the blue star `Flag` "Baseline". The head of the Output row holds the controls of the
  outputs: with four runs or more the outputs in view are picked with `ToggleChips variant="plain"` (`min={1}`,
  "Outputs in view"), then the neutral buttons All and "Only the ones that differ from the baseline"; at the end of
  the line "Mark the differences from" Expected | Baseline | Off. Input, Expected and each output scroll as on the
  run page. Metrics:
  up to four runs a row per metric and a column per run (score, change against the baseline, reason); five runs or
  more a row per run and a column per metric. Both stay on one line at every width (I16): a run column is 160px at
  least, a metric column 84px; past that the table scrolls sideways in its own block with the arrow and the metric
  (or run) name pinned, and open details stay pinned at the width of the block. Execution is a `DataTable` (a row per fact and a column per run, or the
  reverse for five runs or more), numbers centred, the change against the baseline in `--success` or `--error-text`.
  Root cause: one inset tile per run, the run's name, the neutral "Add issue" button, each issue a data `Tag`.
  **Execution (run page)** is the compact `StatStrip`, each fact with its glyph (`withFactIcons`, shared with the
  trace drawer's strip). **Metadata** is the fields recipe in a neutral block, closed at first.
  **States.** Loading: `PaneSkeleton` draws the pane's own blocks, the Metrics head and one row per metric with
  `Skeleton` shapes (§7 "A loading frame is the loaded layout"). A failed load is the compact `ErrorState` with Retry.
  A task error is a line in `--error-text` with the `warning` glyph and the error text as code in the red Output
  block; the Metrics table then says once that there are no scores.
  Enforced in `design-language-v3.test.ts` ("item pane").

- **Items toolbar and correlation matrix** (round 5 R4): the toolbar row aligns its controls to one bottom edge, so a control with a
  label above (analysis metric, threshold, sort) and one without share a vertical centre; the metric correlation grid is as wide as its
  card body and its cells are as wide as their column (at least 20px, scrolling inside the card beyond that). A trace opens on its
  content tab (messages, response, input / output, documents), never on Metrics, Scores or Raw; only a content pick is remembered.

- **Trace drawer** (round 3 T1 / T2, owner: "the trace drawer to be expandable as well, stretched", "the pre react trace
  viewer (right panel) for message historire and spans was 1000x better"; `features/run-detail/components/traces/`).
  **Width.** The drawer takes its width controls from the item pane (`items/pane/resize.tsx`): the head `WidthAct`
  ("Use the full page width" / "Give the page its room back", `aria-pressed`) next to Copy trace id, and a
  `ResizeHandle` on the start edge (the WAI-ARIA window splitter: Arrow keys 16px, Home the full width, End the
  narrowest 720px, double click the default; the width is kept in `qym:trace-drawer-width`). The tree / detail split
  opens at 45%; on a drawer wider than its default the tree stops at 720px (`SplitPane maxStartPx`) and the details
  take the room. Below 900px the drawer is the full width and has neither control.
  **The details read a span as the pre-React viewer did, in its look** (round 3 T2 second pass, owner: "the old
  version's style and css looks better"; `SpanDetail`, `Thread`, `JsonCode`, `lib/spanMessages.ts`). The head is the
  kind glyph in the kind's tone (its name is the glyph's label), the span name at `--font-md` 600, and **one quiet
  meta line** at `--font-sm` `--text-secondary` with tabular figures: model (mono) · duration · tokens with a muted
  "in / out" split · reasoning · cost; the status tag and Copy span id sit at the end. There is no stat strip in the
  details. **Flat rows, no rails:** a message, a tool call and a panel (Input, Output, Error, Usage …) is a row with a
  faint wash of its tone (`color-mix(var(--tone) var(--tint-faint))`; a neutral row a `--stripe-step` of
  `--text-primary`), `--control-radius`, a small uppercase label in `--tone-text`, and icon actions at the end. An LLM
  span opens on **Messages**: an Input section (info) then an Output section (success, or danger when the call failed),
  each label with a muted count, Copy and Expand. System is neutral, User info, Assistant success, a tool result
  `warning` (danger when it failed). A tool call is a row in the Tool kind's tone inside the message that made it:
  its name (mono, in the tone), a `CALL` tag, the call id (mono, muted), then Open span, the { } switch, Copy and
  Expand. A tool result reads the same way with a `RESULT` tag. **A tool's values open as JSON** (the arguments, the
  result message, and the Input / Output of a tool span): `JsonCode` is a code block on `--bg-void` with a hairline
  edge, line numbers in a gutter, a fold arrow per group (`aria-expanded`, named by its key) and the `--json-*`
  colours. The { } switch (`JsonToggle`, `aria-pressed` = JSON shown) turns it to the fields view; other spans keep
  the fields first. **The JSON view is the JSON and nothing else** (owner: "we only shall render sql or tables when
  its NOT a JSON view"): a query is its string and a list of records is its lines; every group opens. The fields view
  is where a query is the formatted `Code` block and a list of records is the table. A text that is not JSON has no
  JSON view (a query text is the formatted query). "Open span" (an icon action
  with a tooltip, the `trace` glyph) opens the span that ran a call (tree selects and scrolls to it, the focus goes to the detail heading); a tool span says "Called by"
  with a link back. Thinking is a closed `Disclosure`. A long message scrolls inside its box (at most 45vh) as a named,
  focusable region, and a long table pages there too ("Show N more", then "Show fewer"). **Response** holds the
  Usage grid, Model, Settings, Tools offered and the raw request / response. A retriever opens on **Documents**:
  "Retrieved Documents" with an "N retrieved" tag, the Query in a `--bg-base` box with the same quiet edge and radius, then one compact card per
  document (`--bg-base`, a `--border-subtle` edge, `--dropdown-radius`, `--control-edge` hairlines inside: the softness
  of a dropdown): the retriever glyph, the title, "Document N · score", Copy and Expand,
  the text, and the metadata as chips (the key in small capitals, the value mono; SOURCE, TITLE, ID). An agent with no
  conversation of its own borrows the thread of its last model call, with a link to it. An error is a danger panel in
  a `role=alert` (the type in bold mono, the message as text, a Stack trace disclosure, Expand to a dialog); a failed
  step with no message of its own names the failing child and links to it. The parser reads OpenAI, Anthropic,
  LangChain, the OpenInference flat attributes and plain strings (LLM spans only); any other shape is shown as the
  value it is, never dropped.

### 3.7 Loading, empty and failed states

**Confirm dialogs (C146).** One rule by risk: type the name for a permanent loss (delete a project) and for a whole
dataset (the one restorable exception, Q57 A); one click for a change that can be undone (a deleted run goes to Deleted
runs; a draft item; a version an admin can restore); a named confirm for a change that others use ("Delete the
environment “prod”?"). Every `ConfirmDialog` has a question title. A dialog that asks for a decision (reject, publish,
backfill, save as preset) also has a question title; a form dialog that creates or edits keeps its action name.
Unsaved changes: one dialog everywhere, "Discard unsaved changes?", buttons "Keep editing" and "Discard changes".
There is no Undo toast (the owner rejected it for runs, C099).

**One pattern per state (C018, C156, C059, C182, C181).** A failure names its cause (`ErrorState` shows the cause for
every kind). A missing thing reads "<Thing> not found" (`notFoundTitle`), one sentence of cause and one link to its
parent list (`parent`), with no HTTP line and no Retry; a not-found shows a dim icon above the title and a grey
back-arrow link to its parent list, never a code or request line. A load failure is titled "Couldn’t load <thing>"; a
`DataTable` with an error always names the thing (`errorTitle`). Error titles
use "Couldn’t", never "Could not", "Unable to" or "Failed to". A table never shows its empty state while its query is
pending (`tableLoading`), and an unknown count is not zero: no tab count, '–' in a line. An empty state or a settings card
with a docs page carries a "Read the guide" link (`guide`); the link of an `EmptyState` ends with the `chevron-right`
Icon (Q43 A). A failed write is one plain sentence
(`actionErrorMessage`, `errorSentence`: "Couldn’t save the rules. The server had a problem. Try again."), never the
browser or server text as is, and a 422 lands on its field (`fieldErrorsOf`; `FormDialog` does it).

- **Loading frames** (`Bone`, `SkeletonFrame`, `RouteSkeleton`): every route and every pending region has a skeleton,
  and the skeleton is the loaded page with bones in place of data.
  - **Reuse, do not redraw.** A skeleton renders the page's real components and CSS module classes (`PageHeader`,
    `Section`, `KeyValueGrid`, `DataTable` via `TableSkeleton`, `Tabs` via `SkeletonTabs`, `DocsNav`,
    …). Static text (titles, labels, column headers, descriptions, tab names) is the real text; only
    data becomes a `Bone`. Controls render for real and sit under `inert` (`INERT` from `skeletons/parts.tsx`), so the
    frame cannot be used before the data arrives.
  - **`Bone`** sizes itself to its context: inline, it is 0.72em high inside a real line box (so the line keeps the
    loaded line-height); `block`, `control`, `round` and `card` match those boxes. Never set a pixel height on a text
    bone. Bones are `aria-hidden`; `SkeletonFrame` carries `role="status"`, `aria-busy` and a label that names what loads
    ("Loading runs").
  - **One reveal clock.** Bones fade in 300 ms after the first bone of a loading episode mounted (`BONE_WAIT_MS`), and
    every later bone takes the remaining delay, so the hand-off from `RouteSkeleton` (lazy chunk) to the page's own
    skeleton (pending query) never blinks. Under 300 ms the user sees the empty frame, never a flash.
  - **`RouteSkeleton`** picks the page skeleton from the path (`ROOT_SKELETONS`, `PAGE_SKELETONS` in
    `skeletons/pages.tsx`) and draws the app shell around it. A page and its route skeleton share one component (the page
    imports the skeleton or both import the same column and label constants), so they cannot drift.
  - **`lastShape`** (`qym:last-shape`) remembers what the shell showed last (project count, admin): the shell frame
    during sign-in draws the same sidebar the loaded shell will draw.
  - **Tabs.** A tab body skeleton goes inside `SkeletonTabs` as children; it renders in a real `TabPanel`, so it gets
    the panel's padding.
  - **Tables.** `SkeletonColumn` carries the real column's `width`, `type`, `priority` and `cardTitle`, so a skeleton
    table switches to phone cards at the same width as the real one, and the card loading state draws the same "Sort
    by" row as the loaded cards. Toolbar `filters` and menus match the loaded toolbar at each width.
  - **Remembered size.** Where the row count is not known before load, the page stores the loaded height for the
    viewport width (e.g. `qym:feedback-list-frame:<width>`) and the skeleton reserves it.
  - **Check.** Capture each route at the held, shell-loaded and loaded stages at 1440 and 390 px; the frames must align
    to 0 +- 1 px except where the data itself changes the size (an empty state, a two-line value).
  Inside a loaded page, a region's skeleton appears only after the pending delay (`useDelayedPending`, 300 ms) and
  respects `prefers-reduced-motion`.

- **Empty** (`EmptyState`): `EmptyState` is for a successful empty result only:
  glyph icon in `--text-dim`, low opacity, title `--font-xl` / 650 / primary,
  body `--font-md` / muted, line-height 1.5 or more. Action buttons sit in one centred row with `--space-sm` between
  them. A table, card, run section or Live tab with nothing is a compact `EmptyState` title (no icon) centred in its
  body. An empty title never ends with a full stop. Filtered to nothing: "No <things> match these filters"; searched
  to nothing: "No <things> match “query”". A filtered empty list shows one title and no action: no button in the
  table, the red `Clear n` in the filter bar is the one clear. Auto-refreshing lists show the muted toolbar note
  "Updates automatically"; the runs list footer is the one exception and reads "Last updated <formatAgo>". The
  experiment Job history card has no toolbar: it keeps the note in its card head (CR-C41).

- **Failed requests** (`ErrorState`, `StaleBanner`): a failed load is never an
  empty or "not found" state. `ErrorState` names the cause (session ended, no
  access, not found only for a real 404, server error, network) and offers Retry;
  it never shows a create action. A refresh that fails after data was shown
  keeps the rows dimmed under a `StaleBanner` that says how old they are and
  whether the latest filter change is applied.

- **Inline notice** (`InlineNotice`, owner note on RF2, Nov 1): one subtle line
  under a page title that says what happened to the object on the page, such as
  a failed or stopped run. A 3px rail and a glyph in the tone (`danger` failed,
  `warning` stopped, `info` (blue) a fact about the current view, `neutral` (grey) a hint), a `--tint-faint` wash, the lead words (`Failed.`,
  `Stopped:`) in `--tone-text` / 600, the rest in `--text-secondary` at
  `--font-sm`. A link to the details (See Errors) ends the line in the tone's
  text colour. No border box, no title, never a banner or a toast. A filter has one Clear: the red `Clear n` of the
  bar or sticky nav. A stale Live source is one `danger` InlineNotice above the neutral status card (lead `Stale.`),
  never a red card; the status card then shows no Stale tag (the notice says it with its detail, cv5 Y17). Compare notes are InlineNotice lines (warning, danger, info); no bordered note boxes. `Callout`
  uses the same recipe (rail, glyph, wash, lead in tone text); there is no bordered callout box. The dataset Note is
  one line: tone-coloured title, then the reason.

### 3.8 Colour as information

One colour, one meaning per page. A hue appears as data only in its own encoding; teal (`--accent-primary`) is
interaction (selected, primary action, link, focus, sort), never data. Teal never colours a data value or a version
number. Colour is never the only cue: bands keep the
number and the `Band n of 5` title, deltas keep the arrow and sign, severities keep their glyph (task warning, metric
cross, trace clock, analysis sparkle), series keep their letter or name.

| Encoding | Meaning | Tokens | Applied through | Rule |
|---|---|---|---|---|
| Band | quality of a value | `--score-1..5` | `ScoreValue` (text, pill), `ScoreBar`, `RateBar`, histogram buckets, `Card band`, stat values | direction-aware (`lib/metrics.ts`); a metric with no direction or a raw number stays neutral; an errored value shows Error in `--error` / `--metric-error`, never a band |
| Status | step of a run, job, review, version | `--accent-secondary` working now, `--warning` a person is involved (waits: hourglass; stopped or cancelled: pause; draft: dot), neutral not started (ring) or paused by the system (pause), `--success` ended well, `--error` ended badly | `StatusMark` (`RunStatusBadge`) | the pixel figure's shape is the non-colour cue; running is the orbit figure |
| State | condition now or result of a check | `--accent-secondary` active now (Running, Live, Checking), `--success` good, `--warning` needs a look, `--error` bad, neutral unknown or none | `StateTag` | tinted Tag, no figure; a boolean score is the Pass (success) or Fail (danger) `StateTag`, never coloured True/False words |
| Delta | change vs a baseline | good `--score-5`, bad `--score-1`, flat `--text-muted` | `DeltaCell`, `StatStrip trend` | colour only beyond the noise band; sign and arrow always; lower-is-better inverts; a delta in a table is a sign and an arrow in text, never a pill; item counts in the compare Scores cell use chevron Icons in the verdict colour (`--success` / `--error-text`), not typed arrows; the change in that cell leads with its noise mark (r26): ▲ / ▼ in the verdict colour beyond the 95% band, a `--text-muted` ≈ within it, then the band (±N) in `--text-muted` (wording "beyond noise" / "within noise (±N)", `noiseWord` in compare `lib/noise.ts`); relative latency is words, 12% slower / 8% faster; in Per-run averages it carries the same noise mark (r27): ▲ slower / ▼ faster in the verdict colour beyond its band (lower is better), a muted ≈ within it, the band as a share of the reference latency (±4%) |
| Severity / kind | what failed | task `--error`, metric `--metric-error`, trace `--warning`, analysis `--info` (`--info` is the same blue as `--accent-secondary`: one blue) | 3px rail, glyph, title colour | rail and glyph, never a filled card; severity is a status mark in a table cell and a glyph before an inline tag; a category is never tinted by severity |
| Kind (span) | which kind of step, in the trace and the Latency tab | one map, `KIND_TONE` in `traces/spanKinds.ts` (with `KIND_ICON`): LLM amber (`--chart-4`), Tool indigo (`--chart-5`), Agent sky (`--chart-1`), Chain blue (`--info`), Evaluator orange (`--chart-3`), Retriever pink (`--chart-2`), Guardrail green (`--score-4`), Embedding and plain spans quiet grey (`--text-muted`) | trace drawer glyphs and bars; Latency tab budget bar, its legend, the kind cards, Step timings glyphs and plots, the Agent / Eval brackets | the Latency tab has no colour table of its own: it reads `KIND_TONE` (budget families and brackets through `FAMILY_KIND` / `PHASE_TONE`); the budget's Other and eval part stay grey; never teal or the purple `--accent-tertiary` |
| Verdict (Live diagnosis) | how a Live answer was judged | Agent OK `--success`, Agent problem `--error` (text `--error-text`), Agent suboptimal `--warning`, Manifest problem `--chart-1`, System problem `--chart-5`, Inconclusive `--text-muted`, Needs review `--chart-2`, Not verified `--chart-3`, Not judged `--chart-6` | diagnosis marks, state tags, filter marks, card rails and charts | Owner-approved 24 Nov 2026: all nine worker labels have unique existing colours, only Inconclusive is gray. `features/live/lib/diagnosis.ts` is the shared map; category series override semantic tone for rendering, never for counting. Custom vocabularies retain their spec fallback; hatch = worker gap only |
| Priority | how urgent a request is | Low neutral, Medium `--warning` (orange), High and Critical danger | Level tag | one priority scale |
| Series | which run, model, category group | `--chart-1..8` | marker dot and letter, `Card series`, chart marks, `Chip series`, `Tag kind=model` | never good or bad; always paired with letter or name; A is the baseline; series 1 is sky blue (teal is reserved for selection, links and the primary action), never relied on alone |
| Definition metadata | what was run | `--accent-tertiary` (purple) | `Tag kind=task|version|config`, `KeyValueGrid kind` | purple is only this, and the auto-analysis entry points (Analyze, N causes, Open auto-analysis), which keep their purple (owner decision, Nov 1) |

Palette rules from the design pass (`docs/internal/ui-migration/redesign2/colour-review.md`): the score ramp is
red `#ef4444`, orange `#f97316`, yellow `#facc15`, light green `#4ade80`, green `#10b981`; adjacent bands stay at
least dE 21 apart under protanopia and deuteranopia (the old yellow/lime pair was dE 4 to 10). The eight series
are sky, pink, orange, amber, indigo, lime, cyan, slate: no teal, purple or red, every one at least 4.5:1 on
`--bg-surface` and `--bg-elevated`; series colours live in `tokens.css` only (no second palette file).
Hairlines are `--border-subtle/default/strong` at 1.25 / 1.59 / 2.3 : 1 on `--bg-surface`.

**Tint recipe.** `tones.css` maps `data-tone` (success, info, warning, danger, accent, meta, neutral), `data-band` (1 to 5)
and `data-series` (1 to 8) to `--tone` and `--tone-text` (the AA-safe text variant: `--error-text` for danger and band 1,
`--accent-tertiary-soft` for meta). A primitive then writes one rule:
`background: color-mix(in srgb, var(--tone) var(--tint-soft), transparent); color: var(--tone-text);`. The tint steps are
`--tint-faint` 6% (row or card wash for danger and live only, and the inline notice), `--tint-soft` 12% (Badge, Tag, Chip selected, pill, icon
tile), `--tint-strong` 20% (hover or pressed on a tinted fill, selected pill). `--tint-gold` (17%, under
`--role-admin`) is the one admin exception: the admin role Tag only. No raw `rgba()` outside `tokens.css`
(scrims and scrollbars are tokens). At most one tint fill per row-height region (row action tiles excepted: each action is its own tile); never zebra-tint; a card inside a card
is not allowed.

- **Series 1 to 8** (`--chart-1..8`, defined once in `tokens.css`): sky, pink, orange, amber, indigo, lime, cyan, slate
  (the design pass order; cyan sits outside the first five because it is close to sky), so no run colour in the
  first five repeats another's hue under any colour-vision simulation.

- **Noise mark** (r27, compare `lib/noise.ts`): one method for every noise band of the compare page. Per-run
  averages and Sweep pair the two sides item by item (`pairedChange`: the mean of the per-item differences, 95%
  Student-t band, p-value), so the same two runs show the same band in both. A band whose full width (2 × the ±
  value) is the scale or more is no band: a grey ≈ and "too few items" in its place (`bandOverScale`). The scale is 0–100 for a score, a pass rate or a
  percentage, and the spread (max − min) of the compared item values for a numeric measure; a numeric measure with no
  spread keeps its band. With fewer than 2 paired items there is no mark. The latency change uses the same mark.
  In a cohort compare the side of the baseline is always side A; the side rows and their runs carry the count
  buttons, which filter the items against side A (a run: against the side A average). In the Scores table a measure
  column (metrics, Avg and Median latency) is start-aligned, head and cells, at every width: each row's value sits in
  one fixed slot (7ch, 5ch for a latency) at the column's start, the change starts at one x after it, the counts follow,
  and a shorter row leaves its space at the end. Errors and Items stay centred. When the single-line table is wider
  than its scroller, the table turns compact (`data-density="compact"`, `lib/averagesDensity.ts`): a measure cell is
  two lines, the value and the count buttons, then the change starting under the value; a cell with no change stays
  one line. Every row takes one taller height (`--row-compact` + `--space-md`), and the columns ask only for the wider
  of the two lines. Sideways scroll, with the Run column pinned, is the last fallback.

- **Scroll cue** (`useScrollCue` and `scrollCue`): a region that scrolls sideways fades the edge that still has content
  (overrides tables in the wizard, the compare section tabs on a phone). It is for chip rows and tab strips only; a data table never fades over its content (rule 16, section 7).

### 3.9 Motion

- **Motion** (`ui/motion`, tokens `--motion-fill` 360ms, `--ease-out`, `--motion-stagger` 24ms, `--motion-flash` 700ms):
  M1 colour changes use `--transition-fast`; M2 data marks (bar fills, histogram bars, rings, scatter dots) grow in once
  per mount (`data-enter` from `useEntrance`, which a container turns off for rows that scroll in later) with a stagger of
  `--motion-stagger` per mark capped at 10; M3 a changed value morphs with the same transition and never replays the
  entrance; M4 a lazy `ReportSection` body fades up once (`--arrive-fade`, 6px); M5 a live value flashes a
  `--tint-soft` info tint (`data-changed`, `live`); M6 and M7 are unchanged. Never: a hover transform, glow, gradient, or
  an infinite animation other than the skeleton shimmer. `base.css` zeroes every duration and
  delay under `prefers-reduced-motion`.

---

## 4. Page anatomy

Every page presents, in order: **page title -> description -> meta line ->
tabs (if any) -> content**, via `PageHeader`. A page with tabs may show one compact (`compact-header`) `StatStrip` of
page-wide totals between the hero and the tabs; it is the same on every tab, so switching tabs never moves the tabs
(admin; tab-specific numbers belong in that tab's content). Constrained pages (settings,
admin, projects, overview, models) use the `constrained` container, capped at
`--page-max-w` (1480px: the 1233px the report pages fill at 1440, plus 10% at each side for a wide screen, owner
2026-12-08), from
`@/features/shell/layout`. Every page uses one frame: 20px top and side padding. Constrained pages are capped at
`--page-max-w` and centred in the content area (cv4 F1, owner 2026-11-12, reverses E-42 "start at the left edge"): on a
screen wider than the cap the free space is equal at both sides. A feature does not set its own `margin` on a
constrained page. Profile is a constrained page, and so are the datasets catalog and Deleted datasets (feedback 17 Nov
D6). Data-dense pages (runs, charts, a dataset's detail page, compare) use
`fullWidth` with their own layout. Auto-analysis with a run open, viewport ≥ 1500 px, is one stable workspace with a
side pane (cv5 K3, Z11): `fullWidth`, two columns on every tab, the tab content at `minmax(0,1fr)` and the prompt pane
at 36% up to 760px, with a `--space-lg` gap. A splitter in the gap (cv5 Q3, owner: "a size slider between it and the
main section") sets the pane width: `role="separator"`, pointer drag, Left / Right 16px (Shift 64px), Home / End to the
limits, double click or Enter back to the default; the `ui/SplitPane` look (an accent line on hover, drag and focus),
with a short `--border-strong` grip at rest, sticky with the pane and as tall as it. The pane keeps at least 440px and
the tab content 600px (the grid clamps a remembered width). The width is the person's (`localStorage
qym:analyzer-pane-width`) and one value for the four tabs; the shell owns it, so a tab change never moves the pane. The pane column belongs to the page shell, so a tab change never
moves, remounts or scrolls the pane, and the header and the tabs never move. Categories, rules and documents are part
of the prompt: a save on a guidance tab reloads the pane, which marks the change. On the Rules tab a draft adds one
quiet line under the pane's target ("The prompt uses the production rules (vN). A draft changes it when you
publish."), not a banner. Before the run loads, the pane column holds a placeholder pane, so the columns do not move.
No run open (the project guidance page) or a narrower screen: centred page, no pane, prompt preview in the drawer. `e2e/visual-language/page-width.spec.ts` checks the widths agree.

- **Title and path.** The page title is the page name that the last crumb shows (Dashboard). Project settings is the
  one sanctioned exception: it shows the project name (30-05b). Tabs of one page share one crumb parent: Experiments,
  Queue and Environments all read Project › Experiments › <tab>. An item or turn page ends its path with the object id
  that its title shows; the parent before it is a link. A turn page title is "Turn <id>"; the user question is the
  description line.
- **Actions.** An object page puts its actions at the end of the title row (run, experiment). A page action shows
  once, in the page header; a card does not repeat it. Compare page: the export action sits at the end of the title
  row; page controls (Compare | Sweep, Baseline) sit in one toolbar row under the meta line. Editor pages and the empty
  Compare page keep one back control: a neutral `LinkButton` with the `prev` Icon (Q28 A, see "Back button"). Other
  pages use the breadcrumb.
- **List pages** put search and sort in a toolbar row above a table. A card grid page puts its search in the
  `PageHeader` actions, immediately before the primary action (cv4 F15 replaces 25-03 / Q65 A for card grids).
- **Spacing.** A page that stacks blocks with a flex gap sets the `PageHeader` margin to 0, so one gap separates the
  header from the content.

Styles live in the page or component's CSS Module next to its `.tsx`, built from
tokens and primitives. Class names are local (CSS Modules), so no prefixing is
needed. Set the document title with `useDocumentTitle`.

---

## 5. Sanctioned exceptions

- **Docs pages** (`frontend/src/features/docs/`): prose reading pages keep a
  larger independent heading/body scale (28/20/16/15/13px) and a brighter
  `--docs-body`. They still use the shared color ramp for labels and the
  tokenized `--code-*` syntax palette. The scale is carried by the
  `--docs-font-*` tokens in `src/styles/tokens.css` (never px literals) and only
  `features/docs` may reference them.
- **Offline export templates**
  (`packages/platform/qym_platform/export_templates/run/`): the frozen,
  self-contained run page behind `GET /api/runs/{id}/export-html` and
  `/api/compare/export-html`. It must work from a single `.html` file with no
  server, so it keeps its own inlined stylesheet and is not subject to the token
  and lint rules. It is not restyled with the app; do not import app code into it.
- **SDK-local viewer** (`frontend/src/sdk-viewer/`, built to
  `packages/sdk/qym/_static/ui/`): shares the primitives and tokens; the same
  rules apply.
- **`tmp/mockups/` (gitignored)**: design scratch files and mocks live here,
  outside the shipped packages, and are exempt from all rules. Do not add
  scratch mocks under `packages/*/_static/`: they get served and shipped. In-app
  design variants use dev-only mock routes (`/__mock/<area>/<variant>`, see
  `frontend/README.md`).

---

## 6. Design and review standards for feedback rounds

Learned in the October 2026 redesign rounds (`docs/internal/ui-migration/POSTMORTEM.md`). These rules decide
how a product complaint becomes a spec and how a reviewer judges the result; the recipes in section 3 are what
they produced; section 7 lists the design choices that failed on the way and the rules that replaced them.

- **Numbers before code.** A complaint ("too cluttered", "not clear", "refer to the old design") is turned into
  numbered acceptance criteria before anything is built. Each criterion names the element it measures (an id or a
  component, never "the panel"), the width, and the value: heights, counts, gaps, what is visible without a click,
  URL state, keyboard path, axe result. Mocks are drawn in the real column widths of the report pages (1193,
  1033, 777, 521 and 279 px for 1440 to 390), never in a convenient width.
- **Density, never disclosure, for default information.** A block that is too tall is made denser (chips, columns,
  clamps with an exact "+ N more", compact rows) and never fixed by moving default-visible facts behind a chevron,
  tab or hover. "Reachable" is not "visible". Criteria about information say "visible without interaction".
- **Legacy is the usability baseline, not the design.** When the owner says "refer to the old design", the legacy
  page defines what the user must be able to see and do in one glance (one metric from a dropdown, every
  statistic in its own box, the inputs next to their labels); its faults (sideways scrolling chip rows, nested
  boxes) are fixed, not copied. Every spec point carries a legacy screenshot and says what it keeps and what it
  does differently.
- **One idea per row, one control per choice.** A report section is a stack of full-width rows, each one visual
  or one table; two visuals share a row only from 1100 px and only when they explain each other. A choice among
  more than five values is a `Select` (URL-backed), not a chip row. Statistics are separate, equal, centred tiles;
  groups and nested frames are not a way to organise them.
- **Hue budget.** Eight series colours (`--chart-1..8`) is the limit, verified pairwise at CIE76 dE >= 20. Anything
  with more identities than that (passes, steps, categories) is identified by text; colour on it means a state
  (score band, verdict, kind), never "which one". Counts and values are drawn at rest, never hover-only.
- **Distributions.** A quantity that used to print min / avg / max shows the box plot recipe (section 3): median, minimum,
  maximum and p90 visible on the plot, all the numbers in the tooltip; the card's caption is the item count, with no total (round 2 RD3).
- **Bidirectional text.** The layout of an item is one left-anchored grid; `dir` is set on value text only. Arabic
  content never moves labels, keys or controls to the other side of the page.
- **Reviewer method.** The reviewer measures every criterion in the browser (DOM geometry, computed styles,
  counts, screenshots at 1440 and 390) and records the number next to met / not met, then judges each feedback
  point as the owner would, against the mock and the legacy screenshot. "All features present" and "better than
  before" are not verdicts.
- **Amendments.** A criterion's number may change only with the measured value and a one-line reason in the
  spec, and the e2e test must assert the amended number on the same element. Spec and product never disagree.
- **Performance is a number too.** "Laggy" and "slow" become counts that do not depend on the machine (React commits,
  forced layouts, requests and bytes, layout shift) asserted exactly in `frontend/e2e/perf/`, and times with a CI margin
  (the strict local target runs under `QYM_PERF_STRICT=1`); each is the median of three passes
  (`docs/internal/ui-migration/perf6/perf.md`).
- **A fix changes a measurement.** If a commit does not move the measured value or the screenshot (for example a
  rendering property that does not alter the raster), it is recorded as a limitation, not accepted as a fix.

## 7. Design choices that failed, and the rules that replace them

Each rule below comes from a design choice that looked reasonable, shipped, and was then rejected by the product owner or
measured as a defect (October 2026, rounds 2 to 7; the evidence is in `docs/internal/ui-migration/`). They are written as
rules for any future surface, not for the pages that taught them.

- **Nothing is painted over content.** An affordance (a frozen-edge shadow, a scroll fade, a gradient cue) that lies on
  top of text reduces its contrast and, when it is as tall as a scroll host, crosses rows it does not belong to (a summary
  strip, an open detail, a toolbar). A boundary is drawn by the element that owns it: a pinned cell draws its own edge
  shade inside its box (round 9: no line), so the shade exists exactly where pinned cells exist and stops at any row that
  is not laid out in the columns. An overflow cue lives outside the content (the rail), never on it. Criterion: 0 px of
  any glyph under an element with a gradient or an opacity below 1 (the edge shade lies in the cell padding); a
  boundary's extent equals its owner's box.
- **A hover that turns text green adds no underline** (round 8). The colour step is the hover cue (run names, pass
  and chart row links, compare rows). Running-text links, which are green at rest, keep the hover underline (base.css).
  A name or id that opens a page uses `a[data-link="name"]`: white at rest, green on hover, no underline (Q35 A). No
  `--accent-secondary` (blue) link anywhere. A green link (View all) takes `--accent-primary-hover` on hover.

- **Nothing decorative where a glyph or a word will do** (round 8). A step is a `StatusMark` and a condition or result a `StateTag` (see "Which style shows a state"); a filter's
  value is written on its trigger, not repeated as a chip line; a score in a table is its number, not a bar; a project
  mark sits flush on its surface (the `Identicon` chip has no fill of its own); a three-dot menu glyph is drawn with
  4-unit dots so it is legible at 14px.

- **A name is never truncated.** Keys, identifiers, labels and column names wrap; they are never cut with an ellipsis,
  never clamped to a character count, never squeezed to a 0 px box, and a `title` tooltip does not count as visible.
  Long names break at their words (a soft break after `_`, `-` and `.` and before a camelCase capital), with
  `overflow-wrap: anywhere` only as the fallback for a single very long word. Data is shown as written: no
  `text-transform` on a key or value (uppercasing a camelCase key hides its word boundaries); eyebrow styling is for
  fixed UI labels only. A key shown to people goes through its label map or `humanizeKey`. A run setting value wraps
  inside its tag; it is never cut with an ellipsis. Criterion: `scrollWidth <= clientWidth`, computed `text-overflow` is not `ellipsis`, rendered text
  equals the source string.
- **Text does not give up width to controls.** In a row that holds a name and its actions, the name has a non-shrinking
  basis and the actions wrap under it when the row is narrow; `min-width: 0` goes only on the element that is meant to
  shrink. Every such row is measured at the narrowest real width (390 and the narrowest nested depth), where this fails
  first. Criterion: 0 px of overlap between the painted text of any two siblings; a value starts after its key's last line.
- **A loading frame is the loaded layout.** Placeholders render the same DOM as the loaded state with skeleton values, and
  their count follows the data (the number of rows that will arrive), not a cap. A frame that is "about the right height"
  shifts at some width or some count. A loading frame never shows invented values (FB-0000, —) or Loading words; it
  draws `Skeleton` shapes in the loaded layout. Criterion: the container's height at the placeholder frame equals its height at
  the loaded frame, 0 +- 1 px, at every width and at the largest realistic count. The run page and the compare page
  share one page frame (round 25, `StageSkeletons` `PageHeadSkeleton`): the hero card at 110px and the 44px section nav
  at their loaded places, then the section frames (`ReportSection` with the loaded title and description).
- **A request returns what its view renders.** A lightweight component never shares the request path of an expensive
  derived analysis; a `view=` parameter or a separate route serves the subset, the full computation stays on the surface
  that shows it, and a GET writes nothing. The server cost of every component's request is measured on the largest
  realistic data before it ships; a number nobody reads is never computed on a user's click. Criterion: endpoint time
  and statement count at the realistic size, equal statement counts at two sizes (no N+1), rows written = 0.
- **Load by default, in stages.** Everything a page will show is requested without a click or a scroll: the core first,
  then the rest in order, from an idle callback with bounded concurrency and a cap, off under `saveData`. "Lazy" means
  "after the core paints", never "when the user asks". A click on something still in flight joins the request instead of
  starting another. Prefetching is not a visible default and needs no owner approval; a changed page size, column set or
  density is, and does. Criterion: requests after the click = 0 when prefetched; click to painted <= the render cost alone.
- **Whatever stays fixed while the page scrolls is positioned by the compositor.** Native `position: sticky`, which means
  the element is placed outside any horizontal scroller when the component is first designed (a sticky element inside a
  scroller sticks to that scroller, not to the page, and cannot be fixed later). When a JS-written offset is unavoidable
  (a header that must stop above a detail), the write lands on the moving element only, never on a container whose
  descendants inherit a custom property, and the structural limitation is recorded in the spec with the frames it cannot
  prove. One sticky container, not one sticky layer per cell. Criterion: elements restyled per scroll event <= 150; pinned
  cells 0 px off their row in every frame; sticky elements = pinned cells.
- **Optional content never changes geometry.** Axis labels, count labels, badges and "+ N more" have fixed-height slots;
  an empty or thinned label keeps its line, so the plot, the bar bottom and the row height do not move with the data.
  Criterion: bar bottom = axis y at 0 px for 1 to 20 buckets; row height identical with and without the optional part.
- **Fill the container.** A visual inside a fluid card spans the card; fixed pixel widths and heights belong to tokens
  (row heights, bar heights), not to charts or grids. A row of controls uses one control height and aligns its items on
  the centre line. Buttons in a row are 8px apart. Criterion: chart width = card content width at every width from 1440 to 390; control spread = 0.
- **The default view is the primary content.** A tab set, a drawer or a detail opens on what the user came for (the
  content, not its metadata; the item, not its settings), and a remembered choice never promotes a secondary tab to the
  default. Criterion: the first painted tab after navigation is the content tab, regardless of stored state.
- **Ambiguous complaints are measured on every candidate.** When the owner's words fit more than one element ("the
  frozen input"), the designer measures each candidate, says which one the numbers point to, and records the open
  question once. When a defect cannot be reproduced in the test environment (a trackpad fling on a compositor thread in
  headless Chromium), the spec says so, fixes the structural cause anyway, and the reviewer verifies on the owner's
  device rather than closing the point on a measurement that could not fail.

- **A control the user needs on every step appears on every step.** Optional controls are disabled in place; a bar that gains
  buttons on some pages is read as a different page (owner QA 2026-10-28, point 3). Criterion: the part count of the bar is
  identical on every step. The step bar's primary slot changes its label, never its position: Continue on every step, the
  launch or publish on the last. A launch shortcut on earlier steps is not a control the user needs on every step (owner
  2026-11-03; round 10: Skip to review and Cancel at the far left, Back and the primary slot at the far right).
- **A step shows its own content only.** The summary and the launch decision live in the bar (run count, first problem) and on
  the Review step; a review card under an unrelated step is a layout workaround, not a design (owner QA 2026-10-28, point 4).
  Criterion: the review exists on the Review step only; the other steps use the full column width.
- **Facts in cells, not sentences.** A list of runs is a table with one fact per cell (`#`, environment, dataset, one column per
  swept setting, task, priority), and a column that carries one value for every run is not drawn. A swept setting's column is
  named as the form names it; a value is the value the user picked (a connection's name), never a platform abbreviation
  (round 10, owner 2026-11-03). Criterion: one row per run, 0 disclosures.

---

## 8. Self-check before you finish (any LLM session: run these)

```bash
cd frontend
npm run test:design      # this document, as a test
npm run check            # typecheck + eslint + stylelint + vitest + design test
cd .. && pytest tests/platform/test_design_language.py -q   # thin runner of the design test
```

Open `/__ui` on the Vite dev server (`npm run dev`) to see the primitives in
every state. If your change legitimately adds a decorative glyph size, add it
to `FROZEN_HARDCODED_SIZES` in `design-language.test.ts` **in the same commit**,
with the selector named in the diff so the reviewer can see what was exempted.

### Round 8 amendment: the compare page's legacy-parity recipes

The compare page (`features/compare`) reproduces the legacy page component by component (`docs/internal/ui-migration/redesign8/compare.md`).
Where a measured legacy recipe is not a shared primitive, the page keeps a local one and the design-language test
allow-lists it with this reason: raw `<table>` for the Averages and Error cards (aligned columns, pinned metric column),
page-local card classes for the run card, category card, error card and output card (3 px run / value rail, one button
each), and `--font-xs` for the 16x16 run letter badge (owner decision H1: swatch + letter badge + name identify a run).

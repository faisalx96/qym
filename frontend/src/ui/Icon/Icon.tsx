import type { SVGProps } from 'react';

/** Every glyph is 24x24 viewBox, stroke="currentColor" (DESIGN_LANGUAGE §3 copy glyph). */
export type IconName =
  | 'chevron-down'
  | 'chevron-right'
  | 'chevron-left'
  | 'chevron-up'
  | 'copy'
  | 'link'
  | 'check'
  | 'first'
  | 'prev'
  | 'next'
  | 'last'
  | 'close'
  | 'expand'
  | 'collapse'
  | 'external'
  | 'trash'
  | 'send'
  | 'file'
  | 'warning'
  | 'trace'
  | 'retry'
  | 'search'
  | 'plus'
  | 'minus'
  | 'more'
  | 'edit'
  | 'info'
  | 'menu'
  | 'sidebar'
  | 'logout'
  | 'user'
  | 'settings'
  | 'folder'
  | 'book'
  | 'home'
  | 'chart'
  | 'list'
  | 'flask'
  | 'sparkles'
  | 'review'
  | 'feedback'
  | 'database'
  | 'shield'
  | 'archive'
  | 'play'
  | 'stop'
  | 'ban'
  | 'diff'
  | 'star'
  | 'clock'
  | 'calendar'
  | 'split'
  | 'rows'
  | 'eye'
  | 'eye-off'
  | 'grid'
  | 'lock'
  | 'upload'
  | 'download'
  | 'swap'
  | 'wrench'
  | 'brain'
  | 'lightbulb'
  | 'bot'
  | 'target'
  | 'agent'
  | 'retriever'
  | 'llm'
  | 'tool'
  | 'chain'
  | 'guardrail'
  | 'embedding'
  | 'sheet'
  | 'xgrid'
  | 'braces'
  | 'braces-lines'
  | 'picture'
  | 'html-file'
  | 'zap'
  | 'diamond'
  | 'unfold'
  | 'fold'
  | 'bookmark'
  | 'factory'
  | 'pin'
  | 'pin-off'
  | 'sun'
  | 'moon';

const PATHS: Record<IconName, string> = {
  'chevron-down': 'M6 9l6 6 6-6',
  'chevron-right': 'M9 6l6 6-6 6',
  'chevron-left': 'M15 6l-6 6 6 6',
  'chevron-up': 'M6 15l6-6 6 6',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  check: 'M5 12l5 5L20 7',
  first: 'M18 6l-6 6 6 6M8 6v12',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  last: 'M6 6l6 6-6 6M16 6v12',
  close: 'M6 6l12 12M18 6L6 18',
  expand: 'M4 10V4h6M20 14v6h-6M4 4l6 6M20 20l-6-6',
  collapse: 'M10 4v6H4M14 20v-6h6M10 10L4 4M14 14l6 6',
  external: 'M14 4h6v6M20 4l-9 9M19 14v6H5V6h6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8',
  warning: 'M12 3L2 21h20L12 3zM12 10v5M12 18v.5',
  // a three-bar waterfall: the open-trace action (C230); the list glyph is for filters only
  trace: 'M3 6h8M7 12h9M12 18h9',
  retry: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  more: 'M5 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2zM19 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2z',
  edit: 'M4 20h4l10-10-4-4L4 16v4zM13 7l4 4',
  info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 11v5M12 8v.5',
  menu: 'M4 7h16M4 12h16M4 17h16',
  sidebar: 'M4 5h16v14H4zM9 5v14',
  logout: 'M10 5H5v14h5M14 8l4 4-4 4M18 12H9',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .3-1.5-1.5.3-2-3-1-1 2h-2l-1-2-3 1 .3 2L6.6 8.3l-2-.3-1 3 2 1v2l-2 1 1 3 2-.3 1.5 1.5-.3 2 3 1 1-2h2l1 2 3-1-.3-2 1.5-1.5 2 .3 1-3-2-1z',
  folder: 'M3 6h6l2 2h10v11H3z',
  book: 'M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z',
  home: 'M3 11l9-8 9 8M5 10v10h14V10',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  flask: 'M9 3h6M10 3v6l-6 10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2l-6-10V3',
  sparkles: 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM5 16l1 2 2 1-2 1-1 2-1-2-2-1 2-1z',
  review: 'M4 4h16v12H8l-4 4zM8 9h8M8 12h5',
  feedback: 'M4 4h16v12H8l-4 4zM12 8v5M9.500 10.500h5',
  database:
    'M12 3c5 0 8 1.3 8 3s-3 3-8 3-8-1.3-8-3 3-3 8-3zM4 6v12c0 1.7 3 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3 3 8 3s8-1.3 8-3',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  archive: 'M3 5h18v4H3zM5 9v11h14V9M10 13h4',
  play: 'M7 5v14l12-7z',
  stop: 'M6 6h12v12H6z',
  /* Revoke a key or token, disable a user: a circle with a slash ("no access"), not a bare square or a cross. */
  ban: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM5.6 5.6l12.8 12.8',
  /* A page with a plus over a minus: compare a draft with its default (round 11). */
  diff: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 10v5M9.5 12.5h5M9.5 17.5h5',
  star: 'M12 3l2.8 5.6 6.2.9-4.5 4.4 1.1 6.1L12 17.1 6.4 20l1.1-6.1L3 9.5l6.2-.9z',
  /* a ribbon bookmark: the run bookmarks (header button, Bookmarks nav) */
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  /* a plant with a sawtooth roof: the data factory (nav, Generate data) */
  factory: 'M3 21V9l6 4V9l6 4V9l6 4v8zM3 21h18M8 17h2M14 17h2',
  /* a push pin: a bookmark pinned to the top; pin-off strikes it through */
  pin: 'M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7',
  'pin-off': 'M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7M4 4l16 16',
  clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3 2',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  /* two cohorts side by side (A | B) */
  split: 'M3 5h7v14H3zM14 5h7v14h-7z',
  rows: 'M5 3h14v7H5zM5 14h14v7H5z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  'eye-off':
    'M3 3l18 18M10 6a10 10 0 0 1 12 6 13 13 0 0 1-3 4M6 8a13 13 0 0 0-4 4s4 7 10 7a9 9 0 0 0 4-1M10 10a3 3 0 0 0 4 4',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
  upload: 'M12 16V4M6 10l6-6 6 6M4 20h16',
  download: 'M12 4v12M6 10l6 6 6-6M4 20h16',
  swap: 'M4 7h14M14 3l4 4-4 4M20 17H6M10 13l-4 4 4 4',
  /* Trace kinds: tool, LLM, agent, evaluator. */
  wrench:
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z',
  brain:
    'M12 5a3 3 0 1 0-6 .1 4 4 0 0 0-2.5 5.8 4 4 0 0 0 .6 6.6A4 4 0 1 0 12 18zM12 5a3 3 0 1 1 6 .1 4 4 0 0 1 2.5 5.8 4 4 0 0 1-.6 6.6A4 4 0 1 1 12 18zM12 5v13',
  /* 17 Nov G2: the reasoning-model bulb (the pre-React dashboard mark): a round bulb on a flat neck, one base line. */
  lightbulb:
    'M12 2.5a6.5 6.5 0 0 0-3.9 11.7c.6.5.9 1.1.9 1.8V17h6v-1c0-.7.3-1.3.9-1.8A6.5 6.5 0 0 0 12 2.5zM10 21h4',
  bot: 'M12 8V4H8M5 8h14v12H5zM2 14h3M19 14h3M9 13v2M15 13v2',
  target:
    'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM12 11a1 1 0 1 1 0 2 1 1 0 0 1 0-2z',
  /* Span kinds (trace tree): outline glyphs, one per SpanKind. */
  agent: 'M12 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2',
  retriever: 'M14 3H6v18h6M14 3l4 4v3M17 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM21 22l-2-2',
  llm: 'M4 5h16v11H9l-5 4zM8.5 10h.01M12 10h.01M15.5 10h.01',
  tool: 'M14.5 4.5a4 4 0 0 0-4 5.5L4 16.5 7.5 20l6.500-6.500a4 4 0 0 0 5.500-4l-2.500 2.500-2.500-.5-.5-2.500z',
  chain: 'M5 4h6v6H5zM13 14h6v6h-6zM8 10v2a2 2 0 0 0 2 2h3',
  guardrail: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  embedding: 'M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4',
  /* Export file types (A-09, Q01 A). */
  sheet: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 12h8v6H8zM12 12v6M8 15h8',
  xgrid: 'M4 4h16v16H4zM4 9.5h16M4 14.5h16M9.5 4v16',
  braces:
    'M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2 2 2 0 0 0-2 2v5a2 2 0 0 1-2 2h-1',
  'braces-lines':
    'M7 3H6a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1M17 3h1a2 2 0 0 1 2 2v5a2 2 0 0 0 2 2 2 2 0 0 0-2 2v5a2 2 0 0 1-2 2h-1M9 8h6M9 12h6M9 16h6',
  picture: 'M4 4h16v16H4zM9 7.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM20 15l-5-5L4 20',
  'html-file':
    'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M10 12l-2.5 2.5L10 17M14 12l2.5 2.5L14 17',
  /* C-23: the zap glyph; E-30: the diamond (stroke only). */
  zap: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z',
  diamond: 'M12 3l9 9-9 9-9-9z',
  /* G4 (owner: "expand all and collapse all shall be subtle icons"): chevrons apart = open every level (Expand all),
     chevrons together = close every level (Collapse all); not `expand` / `collapse`, the pane's widen / narrow. */
  unfold: 'M6 9l6-6 6 6M6 15l6 6 6-6',
  fold: 'M6 3l6 6 6-6M6 21l6-6 6 6',
  /* Theme toggle (shell topbar): the sun means "switch to light", the moon "switch to dark". */
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
};

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: 12 | 14 | 16 | 18 | 20;
  /** Decorative by default; pass a title for standalone meaning. */
  title?: string;
}

export function Icon({ name, size = 14, title, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      focusable="false"
      data-icon={name}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <path d={PATHS[name]} />
    </svg>
  );
}

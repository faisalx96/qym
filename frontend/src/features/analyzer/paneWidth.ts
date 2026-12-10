/** The remembered prompt-pane width (a leaf module: the route skeleton reads it without the resizer). */

/** The narrowest prompt pane (its head line: title, count, status, actions) and the narrowest settings column. */
export const PANE_MIN = 440;
export const MAIN_MIN = 600;
const KEY = 'qym:analyzer-pane-width';

export function readPaneWidth(): number | null {
  try {
    const v = Number(window.localStorage.getItem(KEY));
    return Number.isFinite(v) && v >= PANE_MIN ? v : null;
  } catch {
    return null;
  }
}

export function writePaneWidth(px: number | null) {
  try {
    if (px == null) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, String(Math.round(px)));
  } catch {
    /* storage can be blocked: the width lasts for this page only */
  }
}

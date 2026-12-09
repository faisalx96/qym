/**
 * The mark (bar, dot, segment) variant of a colour token: `var(--chart-3)` → `var(--chart-3-fill)`. In dark the two
 * are the same; in light the plain token is a darker AA text hue and the -fill is the vivid one, so a bar painted with
 * the text hue reads as a muddy slab. Any other expression is returned as it is.
 */
const HAS_FILL = /^var\(--(chart-\d|score-\d|success|warning|error|metric-error|accent-primary)\)$/;

export function toneFill(tone: string): string {
  return tone.replace(HAS_FILL, 'var(--$1-fill)');
}

/** Keep grid coordinates and labels in the same units. A flat or empty series still has a finite domain. */
export function axisScale(values: readonly (number | null)[], limit = 0, integer = false) {
  const peak = values.reduce<number>((high, value) => Math.max(high, value ?? 0), limit);
  const max = peak > 0 ? peak * 1.15 : 1;
  // Leave the headroom of a user chart clear for the labels above its holds.
  const gridMax = integer && peak > 0 ? peak : max;
  // Four intervals leave room for a label between adjacent grid lines even in the small plan preview.
  const minStep = gridMax / (integer ? 4 : 5);
  const magnitude = 10 ** Math.floor(Math.log10(gridMax / 4));
  const step =
    [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
      .map((factor) => factor * magnitude)
      .find((size) => size >= minStep && (!integer || Number.isInteger(size))) ?? 1;
  // Remove floating-point noise before positioning the tick, never round just its label.
  const ticks = Array.from({ length: Math.floor(gridMax / step + 1e-10) + 1 }, (_, i) =>
    Number((step * i).toPrecision(10)),
  );
  return { max, ticks };
}

/** Thin crowded labels without moving their points. Outer labels face into the plot. */
export function labelIndices(labels: string[], width: number) {
  const last = labels.length - 1;
  const visible = new Set([0]);
  if (last < 1) return visible;
  const size = (i: number) => labels[i]!.length * 7;
  let right = size(0);
  const end = width - size(last);
  if (right + 8 > end) return visible;
  visible.add(last);
  for (let i = 1; i < last; i++) {
    const x = (i / last) * width;
    const half = size(i) / 2;
    if (x - half < right + 8 || x + half > end - 8) continue;
    visible.add(i);
    right = x + half;
  }
  return visible;
}

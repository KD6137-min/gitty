// Align the midpoint of the small timeline gap with the actual pane boundary.
// Brand, picker and view controls consume space only on their respective sides;
// the two remaining tracks must not be split into equal fractions.
export function timelineColumns({ boundary, start, end, gap, minimum = 16 }) {
  const usable = Math.max(0, end - start - gap);
  const min = Math.min(minimum, usable / 2);
  const ideal = boundary - start - gap / 2;
  const left = Math.max(min, Math.min(usable - min, ideal));
  return { left, right: usable - left, aligned: Math.abs(left - ideal) < .1 };
}

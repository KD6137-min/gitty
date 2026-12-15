import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineColumns } from '../public/workspace-layout.mjs';
test('timeline gap follows the repository boundary, not the midpoint of leftover space', () => {
  const s = timelineColumns({ boundary: 1280, start: 450, end: 2300, gap: 20 });
  assert.equal(s.left, 820); assert.equal(s.right, 1010);
  assert.equal(450 + s.left + 10, 1280); assert.equal(s.aligned, true);
  assert.ok(s.left < s.right, 'Left timeline is shorter because it follows the brand and controls');
});
test('timeline alignment tracks unequal pane ratios and fractional DPI coordinates', () => {
  for (const ratio of [.28, .35, .45, .5, .65, .72]) {
    const boundary = 2560.6667 * ratio;
    const s = timelineColumns({ boundary, start: 450.3333, end: 2300.3333, gap: 20 });
    assert.ok(Math.abs(450.3333 + s.left + 10 - boundary) < 1e-9);
    assert.equal(s.aligned, true);
  }
});
test('extremely narrow headers keep both timelines usable without negative widths', () => {
  const s = timelineColumns({ boundary: 270, start: 310, end: 450, gap: 6 });
  assert.equal(s.left, 16); assert.equal(s.aligned, false); assert.equal(s.left + s.right, 134);
  const tiny = timelineColumns({ boundary: 270, start: 310, end: 300, gap: 6 });
  assert.equal(tiny.left, 0); assert.equal(tiny.right, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { timelineState, seekPosition } from '../public/pane-timeline.mjs';
test('pane timeline centers the shared diamond using the real scroll range', () => {
  const s = timelineState({ total: 2000, view: 400, position: 800 });
  assert.deepEqual([s.max, s.center], [1600, .5]);
  assert.equal(seekPosition(s, .5), 800);
  assert.equal(seekPosition(s, 0), 0); assert.equal(seekPosition(s, 1), 1600);
  const tagged = timelineState({ total: 2000, view: 400, marks: [{ r: .5, color: 'red' }] });
  assert.equal(seekPosition(tagged, .52), 800, 'Release/tag snapping matches the single timeline');
});
test('timeline clamps empty, fitting, resized and malformed extents safely', () => {
  for (const raw of [{}, { total: 300, view: 600, position: 999 }, { total: NaN, view: Infinity, position: -100 }]) {
    const s = timelineState(raw); assert.equal(s.max, 0); assert.equal(s.position, 0);
    assert.equal(s.center, .5); assert.equal(seekPosition(s, .5), 0);
  }
  const s = timelineState({ total: 1000, view: 500, position: 999 });
  assert.equal(s.position, 500); assert.equal(s.center, .75);
});
test('each pane owns its geometry and supports vertical history without changing header alignment', () => {
  const left = timelineState({ total: 2000, view: 200, position: 300, axis: 'v', marks: [{ r: .2, color: 'red' }, { r: 2 }] });
  const right = timelineState({ total: 3000, view: 600, position: 2400 });
  assert.equal(left.axis, 'v'); assert.equal(right.axis, 'h'); assert.equal(left.marks.length, 1);
  assert.equal(seekPosition(left, .5), 900); assert.equal(right.position, 2400);
});

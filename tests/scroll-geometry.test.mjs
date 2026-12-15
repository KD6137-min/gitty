import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollGeometry } from '../public/scroll-geometry.mjs';
test('reachable range accounts for stable/overlay gutters, restores position and caches measurement', () => {
  let x = 350, writes = 0;
  const el = { scrollWidth: 1981, scrollHeight: 200, clientWidth: 792, clientHeight: 200, offsetWidth: 800, offsetHeight: 200,
    get scrollLeft() { return x; }, set scrollLeft(value) { writes++; x = Math.max(0, Math.min(1181, value)); } };
  assert.deepEqual(scrollGeometry(el), { total: 1981, view: 800, max: 1181 });
  assert.equal(x, 350); assert.equal(writes, 2);
  scrollGeometry(el); assert.equal(writes, 2, 'Scrolling does not repeatedly probe the DOM');
  el.offsetHeight = 240; scrollGeometry(el); assert.equal(writes, 4); assert.equal(x, 350);
});
test('vertical geometry probes the primary axis without touching horizontal position', () => {
  let y = 200;
  const el = { scrollWidth: 300, scrollHeight: 1800, clientWidth: 300, clientHeight: 400, offsetWidth: 300, offsetHeight: 400,
    scrollLeft: 45, get scrollTop() { return y; }, set scrollTop(value) { y = Math.max(0, Math.min(1400, value)); } };
  assert.deepEqual(scrollGeometry(el, false), { total: 1800, view: 400, max: 1400 });
  assert.equal(y, 200); assert.equal(el.scrollLeft, 45);
});

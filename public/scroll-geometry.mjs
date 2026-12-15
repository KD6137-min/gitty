// WebView2 can reserve a stable scrollbar gutter in clientWidth without
// subtracting it from the reachable scroll range. Measure once per geometry,
// restoring the position synchronously (before paint), instead of guessing.
const cache = new WeakMap();
export function scrollGeometry(element, horizontal = true) {
  const key = [horizontal, element.scrollWidth, element.scrollHeight, element.clientWidth,
    element.clientHeight, element.offsetWidth, element.offsetHeight].join(':');
  const previous = cache.get(element);
  if (previous?.key === key) return previous.geometry;
  const property = horizontal ? 'scrollLeft' : 'scrollTop';
  const total = horizontal ? element.scrollWidth : element.scrollHeight;
  const saved = element[property];
  element[property] = 1e9;
  const max = element[property];
  element[property] = saved;
  const geometry = { total, view: Math.max(0, total - max), max };
  cache.set(element, { key, geometry });
  return geometry;
}

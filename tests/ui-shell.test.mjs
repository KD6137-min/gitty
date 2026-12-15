import test from 'node:test';
import assert from 'node:assert/strict';
import { mountHeader, applyTheme, paintMode, timelineMarkup, viewControls } from '../public/ui-shell.mjs';
function globals(values, run) {
  const previous = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
    run();
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  }
}
test('one header component renders the same brand for single and dual mode without removed tools', () => {
  const header = { innerHTML: '' };
  globals({ document: { querySelector: () => header } }, () => {
    mountHeader(false); const single = header.innerHTML;
    mountHeader(true); const dual = header.innerHTML;
    const brand = html => html.match(/<div class="brand">.*?<\/div>/s)?.[0];
    assert.ok(brand(single)?.includes('brand-mark'));
    assert.equal(brand(single), brand(dual));
    for (const html of [single, dual]) {
      assert.doesNotMatch(html, /id="(?:fetch|auto|style|style-toggle|graph-key|orient|orient-toggle)"/);
      assert.doesNotMatch(html, /class="shortcuts"/);
      assert.doesNotMatch(html, /tl-window/);
      const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
      assert.equal(ids.length, new Set(ids).size, 'No duplicate control IDs');
    }
    assert.ok(single.includes('id="mode-toggle"'));
    assert.ok(dual.includes('id="mode-left"') && dual.includes('id="mode-right"'));
  });
});
test('shared theme application swaps the same complete stylesheets and honors persistence', () => {
  const sheets = { 'theme-default': {}, 'theme-bauhaus': {} }, dataset = {}, saved = new Map();
  globals({ document: { documentElement: { dataset }, getElementById: id => sheets[id] }, localStorage: { setItem: (key, value) => saved.set(key, value) } }, () => {
    assert.equal(applyTheme('bauhaus'), 'bauhaus');
    assert.equal(dataset.style, 'bauhaus');
    assert.equal(sheets['theme-default'].media, 'not all'); assert.equal(sheets['theme-bauhaus'].media, 'all');
    assert.equal(saved.get('gitty-style'), 'bauhaus');
    applyTheme('default', false);
    assert.equal(sheets['theme-default'].media, 'all'); assert.equal(sheets['theme-bauhaus'].media, 'not all');
    assert.equal(saved.get('gitty-style'), 'bauhaus');
  });
});
test('shared local/remote toggle painting preserves independent state and accessible pressed values', () => {
  const make = () => {
    const buttons = ['local','remote'].map(mode => ({ dataset: { mode }, classList: { toggle: (_, on) => { buttons.find(b => b.dataset.mode === mode).on = on; } }, setAttribute: (_, value) => { buttons.find(b => b.dataset.mode === mode).pressed = value; } }));
    return { dataset: {}, buttons, querySelectorAll: () => buttons };
  };
  const left = make(), right = make(); paintMode(left, 'remote'); paintMode(right, 'local');
  assert.equal(left.dataset.active, 'remote'); assert.equal(right.dataset.active, 'local');
  assert.deepEqual(left.buttons.map(b => [b.on,b.pressed]), [[false,'false'],[true,'true']]);
  assert.deepEqual(right.buttons.map(b => [b.on,b.pressed]), [[true,'true'],[false,'false']]);
});

test('dual navigation reuses single timeline markup with independent accessible scrollbars', () => {
  const header = { innerHTML: '' };
  globals({ document: { querySelector: () => header } }, () => {
    mountHeader(true);
    for (const pane of ['left', 'right']) {
      assert.ok(header.innerHTML.includes(timelineMarkup(`timeline-${pane}`, `${pane === 'left' ? '左仓' : '右仓'}历史滚动条`, pane)));
      assert.match(timelineMarkup(`timeline-${pane}`, '历史', pane), new RegExp(`aria-controls="${pane}"`));
    }
    const leftMode = header.innerHTML.indexOf('id="mode-left"'), rightMode = header.innerHTML.indexOf('id="mode-right"');
    assert.ok(leftMode < header.innerHTML.indexOf('id="timeline-left"'));
    assert.ok(header.innerHTML.indexOf('id="timeline-right"') < rightMode);
    assert.match(timelineMarkup(), /id="tl-marks"/);
  });
});

test('single and dual shells reuse one mode/status group and the same right header slot', () => {
  const header = { innerHTML: '' };
  globals({ document: { querySelector: () => header } }, () => {
    mountHeader(false); const single = header.innerHTML;
    mountHeader(true); const dual = header.innerHTML;
    assert.ok(single.includes(viewControls()));
    assert.ok(dual.includes(viewControls('left')));
    assert.ok(dual.includes(`<div class="h-right">${viewControls('right')}`));
    for (const group of [viewControls(), viewControls('left'), viewControls('right')]) {
      assert.ok(group.indexOf('mode-toggle') < group.indexOf('class="status"'));
      assert.match(group, /^<div class="view-controls/);
    }
  });
});

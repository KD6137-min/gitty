import assert from 'node:assert/strict';
export const headerGeometry = page => page.evaluate(() => {
  const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
  return { radar: box('.radar'), header: box('header'), brand: box('.brand'), workspace: box('.workspace-toggle'), mode: box('#mode-right, #mode-toggle'), status: box('#status-right, #status') };
});
export const timelineAppearance = page => page.evaluate(() => {
  const timeline = document.querySelector('.timeline');
  const props = (selector, keys) => { const css = getComputedStyle(timeline.querySelector(selector)); return Object.fromEntries(keys.map(key => [key, css[key]])); };
  return { rule: props('.tl-rule line', ['stroke', 'strokeWidth', 'strokeDasharray']), cursor: props('.tl-view', ['width', 'height', 'borderWidth', 'borderColor', 'borderRadius', 'boxShadow']) };
});
export async function checkPaneTimelines(page, hold = false) {
  await page.waitForTimeout(350); // Child graph reflows are debounced by 80ms after pane resizing.
  const bars = ['left', 'right'].map(p => page.locator(`#timeline-${p}`));
  const scrolls = ['left', 'right'].map(p => page.frameLocator(`#${p}`).locator('#scroll'));
  const pos = i => scrolls[i].evaluate(el => el.scrollLeft);
  async function synced(i) {
    const actual = await pos(i);
    await page.waitForFunction(({ id, actual }) => Math.abs(Number(document.getElementById(id).getAttribute('aria-valuenow')) - actual) <= 1,
      { id: `timeline-${i ? 'right' : 'left'}`, actual });
  }
  for (let i = 0; i < 2; i++) {
    await bars[i].waitFor();
    await page.waitForFunction(id => Number(document.getElementById(id).getAttribute('aria-valuemax')) > 0, `timeline-${i ? 'right' : 'left'}`);
    const actualMax = await scrolls[i].evaluate(el => { const saved = el.scrollLeft; el.scrollLeft = 1e9; const max = el.scrollLeft; el.scrollLeft = saved; return max; });
    assert.ok(Math.abs(Number(await bars[i].getAttribute('aria-valuemax')) - actualMax) <= 1, JSON.stringify({pane:i,max:await bars[i].getAttribute('aria-valuemax'),actualMax}));
  }
  const rightBefore = await pos(1);
  await bars[0].focus(); await page.keyboard.press('Home');
  await scrolls[0].evaluate(el => new Promise(resolve => requestAnimationFrame(() => resolve(el.scrollLeft))));
  await synced(0); assert.ok(await pos(0) < 1); assert.ok(Math.abs(await pos(1) - rightBefore) < 1);
  if (hold) { await page.waitForTimeout(7200); assert.ok(await pos(0) < 1, 'Background polling must not pull history back to newest'); }
  await bars[0].focus(); await page.keyboard.press('End');
  await page.waitForTimeout(80); await synced(0);
  assert.ok(Math.abs(await pos(0) - Number(await bars[0].getAttribute('aria-valuemax'))) <= 1, JSON.stringify({ pos: await pos(0), max: await bars[0].getAttribute('aria-valuemax'), state: await bars[0].getAttribute('aria-valuenow') }));
  await page.keyboard.press('PageUp'); await page.waitForTimeout(80); await synced(0);
  assert.ok(await pos(0) < Number(await bars[0].getAttribute('aria-valuemax')));
  const leftBefore = await pos(0);
  await bars[1].focus(); await page.keyboard.press('Home'); await page.waitForTimeout(80); await synced(1);
  assert.ok(await pos(1) < 1); assert.ok(Math.abs(await pos(0) - leftBefore) < 1);
  // Real pointer capture drag, not just an IPC or keyboard-only test.
  const track = await bars[1].boundingBox();
  await page.mouse.move(track.x + 2, track.y + track.height / 2); await page.mouse.down();
  await page.mouse.move(track.x + track.width * .7, track.y + track.height / 2, { steps: 10 }); await page.mouse.up();
  await page.waitForTimeout(120); await synced(1); assert.ok(await pos(1) > 0);
  // Scroll inside the graph: its parent thumb must follow, without touching the other graph.
  const rightAfter = await pos(1);
  await scrolls[0].evaluate(el => { el.scrollLeft = (el.scrollWidth - el.clientWidth) * .37; });
  await page.waitForTimeout(100); await synced(0); assert.ok(Math.abs(await pos(1) - rightAfter) < 1);
}
export async function checkSplitHeader(page) {
  await page.waitForFunction(() => {
    if (document.documentElement.dataset.orient !== 'h') return true;
    const a = document.querySelector('#timeline-left').getBoundingClientRect();
    const b = document.querySelector('#timeline-right').getBoundingClientRect();
    const nav = document.querySelector('.split-navigation').getBoundingClientRect();
    const boundary = document.querySelector('#right').getBoundingClientRect().left;
    const gap = b.left - a.right;
    const fits = boundary >= a.left + gap / 2 + 16 && boundary <= nav.right - gap / 2 - 16;
    return !fits || Math.abs((a.right + b.left) / 2 - boundary) < .1;
  }, undefined, { timeout: 5000 });
  const g = await page.evaluate(() => {
    const b = s => document.querySelector(s).getBoundingClientRect().toJSON();
    return { views: [b('[data-view-pane=left]'), b('[data-view-pane=right]')], nav: b('.split-navigation'), workspace: b('.workspace-toggle'), right: b('.h-right'), bars: [b('#timeline-left'), b('#timeline-right')], gap: b('#right').x - b('#left').right, boundary: b('#right').left, orientation: document.documentElement.dataset.orient, header: b('header') };
  });
  assert.ok(Math.abs(g.views[0].left - g.nav.left) < 1);
  assert.ok(Math.abs(g.views[1].left - g.right.left) < 1);
  assert.ok(Math.abs(g.workspace.left - g.views[1].right - 14) < .05);
  assert.ok(g.views[0].right < g.bars[0].left && g.bars[0].right < g.bars[1].left && g.bars[1].right < g.views[1].left);
  for (const box of [...g.views, ...g.bars]) assert.ok(box.top >= g.header.top && box.bottom <= g.header.bottom);
  assert.equal(await page.locator('.tl-window').count(), 0, 'No extra viewport bars in either timeline');
  const gaps = await page.locator('.view-controls').evaluateAll(groups => groups.map(group => group.querySelector('.status').getBoundingClientRect().left - group.querySelector('.mode-toggle').getBoundingClientRect().right));
  assert.ok(gaps.every(gap => Math.abs(gap - 14) < .05), `Shared mode/dot gap: ${gaps}`);
  assert.ok(g.bars.every(b => b.width > 12), 'Both scrollbars retain usable space');
  if (g.orientation === 'h') {
    const gap = g.bars[1].left - g.bars[0].right;
    const fits = g.boundary >= g.bars[0].left + gap / 2 + 16 && g.boundary <= g.nav.right - gap / 2 - 16;
    if (fits) assert.ok(Math.abs((g.bars[0].right + g.bars[1].left) / 2 - g.boundary) < .1,
      `Timeline gap must align with panes: ${JSON.stringify({ bars: g.bars, boundary: g.boundary })}`);
  }
  return g;
}

export async function checkTimelineBoundaryRatios(page, pointer = false) {
  const original = Number(await page.locator('#divider').getAttribute('aria-valuenow'));
  for (const target of [30, 50, 70, original]) {
    await page.locator('#divider').evaluate((element, target) => {
      for (let i = 0; i < 20 && Number(element.getAttribute('aria-valuenow')) !== target; i++) {
        const current = Number(element.getAttribute('aria-valuenow'));
        element.dispatchEvent(new KeyboardEvent('keydown', { key: current < target ? 'ArrowRight' : 'ArrowLeft', bubbles: true }));
      }
    }, target);
    const geometry = await checkSplitHeader(page);
    assert.ok(Math.abs((geometry.bars[0].right + geometry.bars[1].left) / 2 - geometry.boundary) < .1);
  }
  if (pointer) {
    for (const target of [.35, .65, original / 100]) {
      const divider = await page.locator('#divider').boundingBox(), area = await page.locator('#panes').boundingBox();
      await page.mouse.move(divider.x + divider.width / 2, area.y + area.height / 2);
      await page.mouse.down(); await page.mouse.move(area.x + area.width * target, area.y + area.height / 2, { steps: 8 }); await page.mouse.up();
      const geometry = await checkSplitHeader(page);
      assert.ok(Math.abs((geometry.bars[0].right + geometry.bars[1].left) / 2 - geometry.boundary) < .1);
    }
  }
}

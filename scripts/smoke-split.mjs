import { checkPaneTimelines, checkSplitHeader, headerGeometry, timelineAppearance, checkTimelineBoundaryRatios } from './check-pane-timelines.mjs';
// Browser regression for one shared shell, two graph views and background remote checks.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from '../.tools/browser/node_modules/playwright/index.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)), demo = resolve(root, 'demo/showcase');
const scratch = mkdtempSync(join(tmpdir(), 'gitty-split-ui-'));
const server = spawn(process.execPath, [join(root, 'server.mjs'), `--repo=${root}`], {
  cwd: root, windowsHide: true, env: { ...process.env, PORT: '0', GITTY_DATA_DIR: scratch },
});
let browser;
try {
  const url = await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error('Server startup timeout')), 10000);
    server.stdout.on('data', data => { const m = String(data).match(/http:\/\/127\.0\.0\.1:\d+/); if (m) { clearTimeout(timer); ok(m[0]); } });
    server.once('error', fail);
  });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 315 } });
  const errors = [], fetched = [];
  page.on('pageerror', err => errors.push(String(err)));
  await page.addInitScript(() => {
    localStorage.setItem('gitty-auto-fetch', '0');
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('tauri', 'tauri-windows'));
  });
  await page.route('**/api/fetch?pane=*', route => {
    fetched.push(new URL(route.request().url()).searchParams.get('pane'));
    return route.fulfill({ json: { ok: true, repo: demo, remotes: [] } });
  });
  await page.goto(url + '/split.html');
  const left = page.frameLocator('#left'), right = page.frameLocator('#right');
  await left.locator('#graph').waitFor({ state: 'visible', timeout: 15000 });
  await right.locator('#graph').waitFor({ state: 'visible', timeout: 15000 });
  const dir = resolve(root, 'artifacts/smoke'); mkdirSync(dir, { recursive: true });
  const clean = async scope => assert.equal(await scope.locator('#fetch, #auto, #graph-key, .shortcuts, #style, #style-toggle, #orient, #orient-toggle').count(), 0);
  await clean(page); await clean(left); await clean(right);
  assert.equal(await page.locator('.brand-mark').count(), 1);
  assert.equal(await left.locator('header').isVisible(), false);
  assert.equal(await right.locator('header').isVisible(), false);
  const transparent = await page.evaluate(() => [...document.querySelectorAll('iframe')].map(frame => {
    const doc = frame.contentDocument;
    return [doc.documentElement, doc.body, doc.querySelector('.radar')].map(el => frame.contentWindow.getComputedStyle(el).backgroundColor);
  }));
  assert.ok(transparent.flat().every(color => color === 'rgba(0, 0, 0, 0)'), JSON.stringify(transparent));
  const shellAppearance = () => page.evaluate(() => {
    const props = (selector, keys) => { const s = getComputedStyle(document.querySelector(selector)); return Object.fromEntries(keys.map(k => [k, s[k]])); };
    return { material: props('.radar', ['backgroundColor','backdropFilter']), brand: props('.brand', ['fontFamily','fontSize','fontWeight','color','gap']), mark: props('.brand-mark', ['width','height','backgroundColor','transform']), header: props('header', ['borderBottomColor','borderBottomWidth','backgroundColor']), mode: props('.mode-toggle', ['width','height','fontFamily']) };
  });
  const dualAppearance = await shellAppearance();
  assert.equal(dualAppearance.material.backgroundColor, 'rgba(18, 18, 16, 0.22)');
  const defaultGeometry = await headerGeometry(page);
  const defaultTimeline = await timelineAppearance(page);
  let g = await checkSplitHeader(page); assert.equal(g.gap, 0);
  await page.locator('#divider').focus(); await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.querySelector('#divider').getAttribute('aria-valuenow') === '45');
  g = await checkSplitHeader(page); assert.equal(g.gap, 0);
  await page.locator('#divider').focus(); await page.keyboard.press('ArrowRight');
  await checkTimelineBoundaryRatios(page, true);
  await page.locator('#repo').click(); await page.locator('[data-pane=right]').click();
  await page.locator('#repo-path').fill(demo); await page.locator('#repo-path').press('Enter');
  await page.waitForFunction(() => document.querySelector('#repo-label').textContent === 'showcase');
  assert.match(await left.locator('#repo-label').textContent(), /Gitty/i);
  assert.equal(await right.locator('#repo').isVisible(), false);
  await checkPaneTimelines(page, true);
  await page.locator('#mode-left [data-mode=remote]').click();
  await left.locator('html[data-mode=remote]').waitFor({ state: 'attached' });
  assert.equal(await right.locator('html').getAttribute('data-mode'), 'local');
  await page.locator('#mode-right [data-mode=remote]').click();
  await right.locator('html[data-mode=remote]').waitFor({ state: 'attached' });
  await right.locator('#graph').click({ position: { x: 20, y: 50 } }); await page.keyboard.press('t');
  await page.locator('#mode-right[data-active=local]').waitFor();
  await page.locator('#mode-left [data-mode=local]').click();
  await page.screenshot({ path: join(dir, 'split-shared-acrylic.png') });
  await page.evaluate(() => window.__gittySetStyle('bauhaus'));
  await left.locator('html[data-style=bauhaus]').waitFor({ state: 'attached' });
  await right.locator('html[data-style=bauhaus]').waitFor({ state: 'attached' });
  const bauhausAppearance = await shellAppearance();
  const bauhausGeometry = await headerGeometry(page);
  const bauhausTimeline = await timelineAppearance(page);
  await checkSplitHeader(page);
  assert.equal(bauhausAppearance.material.backgroundColor, 'rgb(242, 238, 227)');
  await page.screenshot({ path: join(dir, 'split-shared-bauhaus.png') });
  await page.evaluate(() => window.__gittySetStyle('default'));
  // Removing remote buttons must not disable either pane's initial/periodic checks.
  fetched.length = 0; await page.evaluate(() => window.__gittySetAuto(true));
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].every(f => f.contentDocument.documentElement.dataset.autoFetch === 'on'));
  for (let i = 0; i < 60 && fetched.length < 2; i++) await page.waitForTimeout(50);
  assert.deepEqual(fetched.sort(), ['left','right']);
  await page.evaluate(() => window.__gittySetAuto(false));
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].every(f => f.contentDocument.documentElement.dataset.autoFetch === 'off'));
  // Fetch also awaits graph/provenance refresh. Wait for completion instead of
  // racing a fixed 150ms sleep against Git processes on a busy Windows machine.
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].every(f => f.contentDocument.querySelector('#status').dataset.remote !== 'checking'));
  fetched.length = 0;
  await left.locator('#graph').click({ position: { x: 20, y: 50 } }); await page.keyboard.press('r');
  for (let i = 0; i < 60 && !fetched.length; i++) await page.waitForTimeout(50);
  assert.deepEqual(fetched, ['left']);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.evaluate(() => window.__gittySetOrientation('v'));
  await right.locator('html[data-orient=v]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#divider').getAttribute('aria-orientation'), 'horizontal');
  assert.equal(await left.locator('header').isVisible(), false);
  await checkSplitHeader(page);
  const verticalGeometry = await headerGeometry(page);
  await page.locator('#single').click(); await page.locator('#mode-toggle').waitFor(); await page.locator('#graph').waitFor();
  assert.deepEqual(await headerGeometry(page), verticalGeometry, 'Vertical right-side mode and status must also retain their positions');
  await page.locator('#split-toggle').click(); await page.locator('#mode-right').waitFor();
  await page.evaluate(() => window.__gittySetOrientation('h'));
  await page.setViewportSize({ width: 1600, height: 315 });
  await page.locator('#single').click(); await page.locator('#graph').waitFor(); await clean(page);
  assert.deepEqual(await timelineAppearance(page), defaultTimeline, 'Single/split timelines must have identical styling');
  assert.equal(await page.locator('.tl-window').count(), 0);
  assert.deepEqual(await headerGeometry(page), defaultGeometry, 'Single/split edges and control centers must not jump');
  assert.deepEqual(await shellAppearance(), dualAppearance, 'Single and dual modes must use identical material, brand, header and controls');
  await page.evaluate(() => window.__gittySetStyle('bauhaus'));
  assert.deepEqual(await shellAppearance(), bauhausAppearance);
  assert.deepEqual(await headerGeometry(page), bauhausGeometry);
  assert.deepEqual(await timelineAppearance(page), bauhausTimeline);
  await page.evaluate(() => window.__gittySetStyle('default'));
  await page.screenshot({ path: join(dir, 'single-shared-acrylic.png') });
  await page.locator('#split-toggle').click(); await page.locator('#mode-left').waitFor();
  await page.setViewportSize({ width: 540, height: 900 });
  await page.waitForTimeout(200);
  await checkSplitHeader(page);
  assert.equal(await page.locator('header').evaluate(el => el.getBoundingClientRect().height), 48);
  await page.screenshot({ path: join(dir, 'split-compact-shared-header.png') });
  assert.deepEqual(errors, []);
  console.log('Split shared-shell UI OK: acrylic transparency, identical themes/brand/controls, stable header edges, outward aligned modes and independent timelines, no duplicate headers/removed tools, background checks, keyboard refresh, resize and navigation');
} finally {
  await browser?.close(); server.kill();
  if (resolve(scratch).startsWith(resolve(tmpdir()) + '\\')) rmSync(scratch, { recursive: true, force: true });
}

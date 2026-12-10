// End-to-end check of the extracted Windows bundle, including cross-origin WebView2 frames.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { chromium } from '../.tools/browser/node_modules/playwright/index.mjs';
const root = resolve('.');
const exe = resolve(process.env.GITTY_SMOKE_EXE || 'artifacts/install-smoke-1.2.12/PFiles/Gitty/gitty.exe');
const profile = mkdtempSync(join(tmpdir(), 'gitty-native-split-'));
writeFileSync(join(profile, '.recent-repos.json'), JSON.stringify([root]));
const port = await new Promise(done => {
  const server = createServer(); server.listen(0, '127.0.0.1', () => {
    const chosen = server.address().port; server.close(() => done(chosen));
  });
});
const app = spawn(exe, [], { cwd: resolve(exe, '..'), windowsHide: true, stdio: 'ignore',
  env: { ...process.env, GITTY_DATA_DIR: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` } });
let browser, page;
try {
  for (let i = 0; i < 140; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch {}
    if (app.exitCode !== null) throw Error(`Native app exited with ${app.exitCode}`);
    await delay(100);
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  page = browser.contexts()[0].pages()[0];
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !!window.__TAURI__?.core?.invoke, { timeout: 15000 });
  assert.match(page.url(), /split\.html/);
  const left = page.frameLocator('#left'), right = page.frameLocator('#right');
  await left.locator('#graph').waitFor({ state: 'visible', timeout: 25000 });
  await right.locator('#graph').waitFor({ state: 'visible', timeout: 25000 });
  const connection = await page.evaluate(() => window.__TAURI__.core.invoke('get_server_connection'));
  assert.ok(connection.url && connection.token && !connection.error);
  assert.equal((await fetch(connection.url + '/api/repos')).status, 401);
  const header = { 'Content-Type': 'application/json', 'X-Gitty-Token': connection.token };
  const demo = resolve('demo/showcase');
  await left.locator('#repo-label').filter({ hasText: /Gitty/i }).waitFor({ timeout: 15000 });
  await right.locator('#repo').click();
  await right.locator('#repo-path').fill(demo);
  await right.locator('#repo-path').press('Enter');
  await right.locator('#repo-label').filter({ hasText: /showcase/ }).waitFor({ timeout: 15000 });
  assert.match(await left.locator('#repo-label').innerText(), /Gitty/i);
  const [repoL, repoR] = await Promise.all(['left','right'].map(async pane =>
    (await (await fetch(connection.url + `/api/repos?pane=${pane}`, { headers: header })).json()).current));
  assert.equal(resolve(repoL), root); assert.equal(resolve(repoR), demo);
  // Capture both fetch requests without contacting a real remote in the smoke run.
  const fetched = [];
  await page.route('**/api/fetch?pane=*', route => {
    fetched.push(new URL(route.request().url()).searchParams.get('pane'));
    route.fulfill({ json: { ok: true, repo: demo, remotes: [] } });
  });
  await page.locator('#auto').click();
  await page.locator('header #fetch').click();
  await page.waitForFunction(() => !document.querySelector('#fetch').classList.contains('busy'));
  assert.deepEqual(fetched.sort(), ['left', 'right']);
  await page.locator('#style').click();
  await right.locator('html[data-style=bauhaus]').waitFor();
  await left.locator('html[data-style=bauhaus]').waitFor();
  await page.locator('#style').click();
  await page.locator('#orientation button[data-orient=v]').click();
  await right.locator('html[data-orient=v]').waitFor();
  await left.locator('html[data-orient=v]').waitFor();
  assert.equal(await page.locator('#divider').getAttribute('aria-orientation'), 'horizontal');
  const output = resolve('artifacts/smoke'); mkdirSync(output, { recursive: true });
  await page.screenshot({ path: join(output,'native-split-vertical.png') });
  await page.locator('#orientation button[data-orient=h]').click();
  await right.locator('html[data-orient=h]').waitFor();
  await left.locator('#canvas circle').first().waitFor({ state: 'attached' });
  await right.locator('#canvas circle').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(800);
  assert.match(await left.locator('#repo-label').innerText(), /Gitty/i);
  await page.locator('#divider').evaluate(node => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  const ratio = await page.evaluate(() => localStorage.getItem('gitty-split-ratio'));
  assert.equal(ratio, '45');
  await page.screenshot({ path: join(output,'native-split.png') });
  await page.locator('#single').click();
  await page.locator('#split-toggle').waitFor({ state: 'visible' });
  await page.locator('#split-toggle').click();
  await page.locator('#divider').waitFor({ state: 'visible' });
  assert.deepEqual(errors, []);
  console.log(`Native dual pane OK; independent repos, authenticated frames, fetch, resize, modes; ${repoL} / ${repoR}`);
} finally {
  await browser?.close().catch(() => {});
  if (app.exitCode === null) { app.kill(); await delay(1000); }
}

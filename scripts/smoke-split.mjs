// Optional dual-pane browser regression (uses installed Edge and Playwright).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(new URL('../.tools/browser/node_modules/playwright/index.mjs', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const demo = resolve(root, 'demo/showcase');
const scratch = mkdtempSync(join(tmpdir(), 'gitty-split-ui-'));
const server = spawn(process.execPath, [join(root, 'server.mjs'), `--repo=${root}`], {
  cwd: root, windowsHide: true, env: { ...process.env, PORT: '0', GITTY_DATA_DIR: scratch },
});
let browser;
try {
  const url = await new Promise((ok, fail) => {
    const timeout = setTimeout(() => fail(Error('Server startup timeout')), 10000);
    server.stdout.on('data', data => { const found = String(data).match(/http:\/\/127\.0\.0\.1:\d+/); if (found) { clearTimeout(timeout); ok(found[0]); } });
    server.once('error', fail);
  });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 315 } });
  const errors = [];page.on('pageerror', err => errors.push(String(err)));
  await page.addInitScript(() => localStorage.setItem('gitty-auto-fetch', '0'));
  await page.goto(url + '/split.html');
  const left = page.frameLocator('#left'), right = page.frameLocator('#right');
  await left.locator('#graph').waitFor({ state: 'visible', timeout: 15000 });
  await right.locator('#graph').waitFor({ state: 'visible', timeout: 15000 });
  await right.locator('#repo').click();
  await right.locator('#repo-path').fill(demo);
  await right.locator('#repo-path').press('Enter');
  await right.locator('#repo-label').filter({ hasText: /showcase/ }).waitFor({ timeout: 12000 });
  assert.match(await left.locator('#repo-label').innerText(), /Gitty/i);
  assert.ok(await left.locator('#canvas circle').count());
  assert.ok(await right.locator('#canvas circle').count());
  const dimensions = await page.evaluate(() => [document.querySelector('#left').clientWidth, document.querySelector('#right').clientWidth]);
  assert.ok(dimensions.every(w => w >= 750), dimensions.join(','));
  const dir = resolve(root, 'artifacts/smoke'); mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, 'split.png') });
  assert.deepEqual(errors, []);
  console.log('Split UI smoke OK: independent repositories, graph and screenshot',dimensions);
} finally {
  if (browser) await browser.close();
  server.kill();
  if (resolve(scratch).startsWith(resolve(tmpdir()) + '\\')) rmSync(scratch, { recursive: true, force: true });
}

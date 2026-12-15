// Optional UI integration: npm install --prefix .tools/browser playwright
// Run with Node 24; uses the installed Microsoft Edge, no browser download needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(new URL('../.tools/browser/node_modules/playwright/index.mjs', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'gitty-ui-test-'));
const output = resolve(root, 'artifacts/smoke'); mkdirSync(output, { recursive: true });
const server = spawn(process.execPath, [join(root, 'server.mjs'), `--repo=${process.env.GITTY_SMOKE_REPO || root}`], {
  cwd: root, windowsHide: true, env: { ...process.env, PORT: '0', GITTY_DATA_DIR: scratch, GITTY_READY_FILE: '', GITTY_PARENT_PID: String(process.pid) },
});
let browser;
try {
  const url = await new Promise((resolveURL, reject) => {
    const timeout = setTimeout(() => reject(Error('Service startup timed out')), 10000);
    server.stdout.on('data', data => { const match = String(data).match(/http:\/\/127\.0\.0\.1:\d+/); if (match) { clearTimeout(timeout); resolveURL(match[0]); } });
    server.once('error', reject);
  });
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 315 }, deviceScaleFactor: 1 });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.route('**/app.js', route => route.fulfill({ contentType: 'text/javascript', body:
    readFileSync(join(root, 'public/app.js'), 'utf8') + '\nwindow.__smoke = { layout, topoSort, refresh, render, data: () => lastData, rendered: () => lastLayout };' }));
  await page.addInitScript(() => {
    localStorage.setItem('gitty-auto-fetch', '0');
    document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('tauri', 'tauri-windows'));
  });
  await page.goto(url); await page.waitForFunction(() => window.__smoke?.data()?.ok && !document.querySelector('#graph').hidden);
  assert.ok(await page.locator('#canvas circle').count());
  const measured = () => page.evaluate(() => {
    const L = window.__smoke.rendered(), scroll = document.querySelector('#scroll');
    return { actual: [scroll.clientWidth, scroll.clientHeight], measured: [L.viewportW, L.viewportH],
      laneSize: L.laneSize, lanes: Math.max(...L.laneOfChain.values()) + 1, svgH: L.svgH };
  });
  let size = await measured();
  assert.deepEqual(size.measured, size.actual, 'first visible frame must measure the real graph, not the hidden 200px fallback');
  if (size.lanes > 1) assert.ok(size.laneSize >= 24, 'horizontal lanes must remain readable');
  // A header-only size change does not emit a window resize. Polling must still
  // invalidate the graph cache on dimensions, while unchanged frames stay put.
  await page.locator('header').evaluate(el => el.style.height = '68px');
  await page.evaluate(() => window.__smoke.refresh());
  size = await measured(); assert.deepEqual(size.measured, size.actual);
  await page.locator('header').evaluate(el => el.style.removeProperty('height'));
  await page.evaluate(() => window.__smoke.refresh());
  // Switching from an empty repository must not reintroduce hidden measurement.
  const original = await page.evaluate(() => structuredClone(window.__smoke.data()));
  let graphFixture = { ...original, commits: [], refs: [], tags: [], graphKey: 'empty-layout-test' };
  await page.route('**/api/graph?*', route => route.fulfill({ json: graphFixture }));
  await page.evaluate(() => window.__smoke.refresh());
  assert.equal(await page.locator('#graph').isVisible(), false);
  graphFixture = original;
  await page.evaluate(() => window.__smoke.refresh());
  size = await measured(); assert.deepEqual(size.measured, size.actual);
  await page.unroute('**/api/graph?*');
  const dense = await page.evaluate(() => {
    const commits = [{ hash: 'base', parents: [], time: 0, subject: 'base' }];
    const refs = [{ name: 'main', hash: 'base', kind: 'local', current: true }];
    for (let i = 1; i <= 32; i++) {
      commits.push({ hash: 'commit' + i, parents: ['base'], time: i, subject: 'branch' + i });
      refs.push({ name: 'feature/' + i, hash: 'commit' + i, kind: 'local' });
    }
    const L = window.__smoke.layout({ commits, refs, tags: [] }, 1600, 266, false);
    const lanes = Math.max(...L.laneOfChain.values()) + 1;
    const compactHeight = 88 + (lanes - 1) * 25;
    const compact = window.__smoke.layout({ commits, refs, tags: [] }, 1600, compactHeight, false);
    return { laneSize: L.laneSize, lanes, height: L.svgH, compactHeight, compactSvgH: compact.svgH, compactLaneSize: compact.laneSize };
  });
  assert.ok(dense.lanes > 8); assert.ok(dense.laneSize >= 24); assert.ok(dense.height > 266);
  assert.ok(Math.abs(dense.compactSvgH - dense.compactHeight) < .1, 'lanes that fit at 25px must not scroll vertically');
  assert.ok(Math.abs(dense.compactLaneSize - 25) < .1, 'compact layout should use the available row spacing');

  await page.screenshot({ path: join(output, 'windows-horizontal-dark.png') });
  // Identical polling must preserve the SVG node identity (no periodic flicker).
  await page.evaluate(() => window.__oldNode = document.querySelector('#canvas circle'));
  await page.evaluate(() => window.__smoke.refresh());
  assert.equal(await page.evaluate(() => window.__oldNode === document.querySelector('#canvas circle')), true);
  await page.locator('#mode-toggle [data-mode="remote"]').click();
  assert.equal(await page.locator('html').getAttribute('data-mode'), 'remote');
  await page.screenshot({ path: join(output, 'windows-horizontal-remote.png') });
  await page.evaluate(() => window.__gittySetStyle(document.documentElement.dataset.style === 'bauhaus' ? 'default' : 'bauhaus'));
  assert.equal(await page.locator('html').getAttribute('data-style'), 'bauhaus');
  await page.screenshot({ path: join(output, 'windows-horizontal-bauhaus.png') });
  await page.reload(); await page.waitForFunction(() => window.__smoke?.data()?.ok);
  assert.equal(await page.locator('html').getAttribute('data-style'), 'bauhaus');
  await page.locator('#repo').click();
  const browse = await page.locator('#repo-browse').boundingBox();
  assert.ok(browse && browse.y >= 0 && browse.y + browse.height <= 315, 'folder picker must fit inside the short window');
  await page.locator('#repo').click();
  await page.setViewportSize({ width: 640, height: 900 });
  await page.evaluate(() => window.__gittySetOrientation('v'));
  await page.waitForTimeout(150);
  assert.equal(await page.locator('html').getAttribute('data-orient'), 'v');
  const width = await page.locator('.radar').evaluate(el => el.getBoundingClientRect().width);
  assert.equal(width, 640, 'desktop vertical canvas fills the resizable native window');
  assert.equal(await page.locator('#resize-e').isVisible(), true, 'Bauhaus must retain native resize handle');
  await page.screenshot({ path: join(output, 'windows-vertical-bauhaus.png') });
  await page.evaluate(() => window.__gittySetStyle(document.documentElement.dataset.style === 'bauhaus' ? 'default' : 'bauhaus'));
  await page.screenshot({ path: join(output, 'windows-vertical-dark.png') });
  // Exercise graph semantics against small deterministic DAGs in the actual browser.
  const semantics = await page.evaluate(() => {
    window.__gittySetOrientation('h');
    const c = (hash, parents, time) => ({ hash, parents, time, authorTime: time, author: 'Test', email: 't@x', subject: hash });
    const commits = [c('merge',['local','remote'],4),c('local',['base'],3),c('remote',['base'],2),c('base',[],1)];
    const refs = [{ name:'main',hash:'merge',kind:'local',current:true,upstream:'origin/main' },{name:'origin/main',hash:'remote',kind:'remote',upstream:''}];
    const l = window.__smoke.layout({ commits, refs, tags: [] },1600,240,true);
    const sorted = window.__smoke.topoSort([c('child',['parent'],1),c('parent',[],9)]);
    return { mergedRemoteKept: l.commits.some(c => c.hash === 'remote'), finite: l.nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y)), childBeforeParent: sorted[0].hash === 'child' };
  });
  assert.deepEqual(semantics, { mergedRemoteKept: true, finite: true, childBeforeParent: true });
  // Test user-visible fallback status without depending on external networking.
  await page.route('**/api/fetch?*', route => route.fulfill({ json: { ok: true, repo: 'test-repo', remotes: [
    { remote: 'origin', ok: true, fallback: true, transport: 'https' }
  ] } }));
  await page.evaluate(() => window.__gittyFetch());
  await page.waitForFunction(() => document.querySelector('#status').dataset.transport === 'https-fallback');
  assert.match(await page.locator('#notice').textContent(), /SSH 失败.*HTTPS/);
  assert.match(await page.locator('#status').getAttribute('title'), /远程地址未修改/);
  await page.unroute('**/api/fetch?*');
  await page.route('**/api/fetch?*', route => route.fulfill({ json: { ok: false, error: 'SSH：Permission denied (publickey)\nHTTPS：Authentication failed', remotes: [] } }));
  await page.evaluate(() => window.__gittyFetch());
  await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('Authentication failed'));
  assert.match(await page.locator('#status').getAttribute('title'), /SSH：[\s\S]*HTTPS：/);
  assert.equal(await page.locator('#fetch, #auto, #graph-key, .shortcuts').count(), 0);
  const remoteSemantics = await page.evaluate(() => {
    const c=(hash,parents,time)=>({hash,parents,time,authorTime:1,author:'Test',email:'t@x',subject:hash});
    const commits=[c('tip',['merge'],6),c('merge',['r2','local'],5),c('r2',['r1'],4),c('r1',['base'],3),c('local',['base'],2),c('unpushed',['base'],2),c('base',[],1)];
    const refs=[{name:'topic',kind:'local',hash:'local',upstream:'origin/topic',ahead:0,behind:4},
      {name:'alias',kind:'local',hash:'local',upstream:'',current:true},
      {name:'work',kind:'local',hash:'unpushed',upstream:''},
      {name:'origin/topic',kind:'remote',hash:'tip'}];
    const results=[];
    for(const orient of ['h','v']) {
      window.__gittySetOrientation(orient);
      for(const fold of [true,false]) {
        const L=window.__smoke.layout({commits,refs,tags:[]},1600,266,fold);
        const state=L.stats.find(s=>s.head.name==='topic');
        results.push({orient,fold,ring:L.remoteRings.some(r=>r.hash==='local'),
          unpushedRing:L.remoteRings.some(r=>r.hash==='unpushed'),remoteTipKept:L.commits.some(c=>c.hash==='tip'),
          remoteOnlyIsSolid:L.nodes.some(n=>n.hash==='r1'||n.hash==='tip'),ahead:state.ahead,behind:state.behind});
      }
    }
    window.__gittySetOrientation('h');return results;
  });
  for(const result of remoteSemantics) {
    assert.equal(result.ring,true,JSON.stringify(result));assert.equal(result.unpushedRing,false);
    assert.equal(result.remoteTipKept,true);assert.equal(result.remoteOnlyIsSolid,false);
    assert.equal(result.ahead,0);assert.equal(result.behind,4);
  }
  const anchors = await page.evaluate(() => {
    const commits=[{hash:'base',parents:[],time:1,subject:'base'}, {hash:'local',parents:['base'],time:2,subject:'local'},
      {hash:'remote1',parents:['local'],time:3,subject:'remote1'},{hash:'remote2',parents:['remote1'],time:4,subject:'remote2'}];
    const refs=[{name:'topic',hash:'local',kind:'local',upstream:'origin/topic',ahead:0,behind:2},
      {name:'other',hash:'base',kind:'local',upstream:'origin/other',ahead:0,behind:2},
      {name:'origin/topic',hash:'remote2',kind:'remote'}, {name:'origin/other',hash:'remote1',kind:'remote'}];
    window.__smoke.render({ok:true,repo:'anchors',commits,refs,tags:[],status:{}});
    return {local:[...document.querySelectorAll('#chips .chip-local')].map(x=>({hash:x.dataset.hash,text:x.textContent})),
      remote:[...document.querySelectorAll('#chips .chip-remote')].map(x=>({hash:x.dataset.hash,text:x.textContent}))};
  });
  assert.ok(anchors.local.some(x=>x.hash==='local'&&x.text.includes('topic')));
  assert.ok(anchors.remote.some(x=>x.hash==='remote2'&&x.text.includes('origin/topic')));
  assert.ok(anchors.remote.some(x=>x.hash==='remote1'&&x.text.includes('origin/other')));
  // EasyGrade regression: metadata-equivalent cherry-picks are not merge
  // parents. An unnamed copy later merged into main used to trigger fake rebase
  // links; keep the real two-parent merge while removing ALL copy annotations.
  const copyRelations = await page.evaluate(() => {
    const same = { authorTime: 10, author: 'T', email: 't@x', subject: 'same change' };
    const c = (hash, parents, time, subject = hash) => ({ hash, parents, time, subject });
    const data = { ok: true, repo: 'copy-relations', commits: [
      c('base', [], 1), { ...same, hash: '805d832', parents: ['base'], time: 2 },
      { ...same, hash: 'copy', parents: ['base'], time: 3 }, c('work', ['base'], 4),
      c('d9be4ab', ['work', 'copy'], 5), { ...same, hash: '720728a', parents: ['d9be4ab'], time: 6 },
    ], refs: [{ name: 'source', hash: '805d832', kind: 'local', upstream: '' },
      { name: 'main', hash: '720728a', kind: 'local', upstream: '', current: true }], tags: [], status: {} };
    const byHash = new Map(data.commits.map(c => [c.hash, c]));
    const results = [];
    for (const style of ['default', 'bauhaus']) for (const orient of ['h', 'v'])
      for (const fold of [false, true]) for (const mode of ['local', 'remote']) {
        window.__gittySetStyle(style); window.__gittySetOrientation(orient);
        window.__gittySetFold(fold); document.documentElement.dataset.mode = mode;
        window.__smoke.render(data);
        const edges = [...document.querySelectorAll('#frontEdges [data-child][data-parent]')];
        results.push({ style, orient, fold, mode, ref: data.refs[0].hash,
          annotations: document.querySelectorAll('#rebaseLinks, .rebase-link, .rebase-label, .rebase-links').length,
          allEdgesReal: edges.every(e => byHash.get(e.dataset.child)?.parents.includes(e.dataset.parent)),
          pickedParents: edges.filter(e => e.dataset.child === '720728a').map(e => e.dataset.parent),
          mergeParents: edges.filter(e => e.dataset.child === 'd9be4ab').map(e => e.dataset.parent).sort(),
          pickedMergeShape: document.querySelectorAll('#frontDots .merge-node[data-hash="720728a"]').length,
          realMergeShape: document.querySelectorAll('#frontDots .merge-node[data-hash="d9be4ab"]').length,
          sourceKept: !!document.querySelector('#frontDots [data-hash="805d832"]'),
        });
      }
    window.__gittySetStyle('default'); window.__gittySetOrientation('h');
    return results;
  });
  for (const result of copyRelations) {
    assert.equal(result.ref, '805d832'); assert.equal(result.annotations, 0, JSON.stringify(result));
    assert.equal(result.allEdgesReal, true); assert.equal(result.sourceKept, true);
    assert.deepEqual(result.pickedParents, ['d9be4ab']); assert.deepEqual(result.mergeParents, ['copy', 'work']);
    assert.equal(result.pickedMergeShape, 0); assert.equal(result.realMergeShape, 1);
  }
  // Fresh storage defaults to AUTO and checks immediately; network is mocked.
  const autoPage=await browser.newPage({viewport:{width:1600,height:315}});
  let autoCalls=0;
  await autoPage.route('**/api/fetch?*',route=>{autoCalls++;return route.fulfill({json:{ok:true,remotes:[]}});});
  await autoPage.goto(url);
  await autoPage.waitForFunction(()=>document.documentElement.dataset.autoFetch === 'on');
  for(let i=0;i<100&&autoCalls===0;i++)await autoPage.waitForTimeout(50);
  assert.equal(autoCalls,1,'AUTO checks the initial repository immediately');
  await autoPage.evaluate(() => window.__gittySetAuto(false));
  assert.equal(await autoPage.evaluate(()=>localStorage.getItem('gitty-auto-fetch')),'0');
  await autoPage.close();
  assert.deepEqual(errors, []);
  console.log('UI smoke passed: first-frame geometry, empty-to-populated layout, size-cache invalidation, dense-lane spacing, render, no-flicker polling, remote view, themes, persistence, short-window picker, vertical mode, DAG semantics.');
  console.log('Screenshots: ' + output);
} finally {
  await browser?.close();
  if (server.exitCode === null) { const exited = new Promise(r => server.once('exit', r)); server.kill(); await exited; }
  assert.equal(dirname(resolve(scratch)), resolve(tmpdir())); assert.ok(basename(scratch).startsWith('gitty-ui-test-'));
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}

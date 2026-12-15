// Windows installed-image smoke test. Extract the MSI with msiexec /a first.
// Sends tray events only to the test process; refuses to run alongside an existing Gitty.
﻿import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { chromium } from '../.tools/browser/node_modules/playwright/index.mjs';
const root=resolve('.'), exe=resolve(process.env.GITTY_SMOKE_EXE || 'artifacts/install-smoke/PFiles/Gitty/gitty.exe');
try {
  execFileSync('powershell.exe', ['-NoProfile','-Command', 'if (Get-Process gitty -ErrorAction SilentlyContinue) { exit 1 }'], { windowsHide:true,stdio:'ignore' });
} catch { throw Error('Exit any running Gitty before the isolated native smoke test.'); }
const profile=mkdtempSync(resolve('artifacts/native-smoke-profile-'));
const outputs=resolve('artifacts/smoke');
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const app=spawn(exe,[],{cwd:dirname(exe),windowsHide:true,stdio:'ignore',env:{...process.env,
  PATH:process.env.SystemRoot+'\\System32;'+process.env.SystemRoot,
  GITTY_DATA_DIR:profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}` }});
const native=(action='inspect',id=0)=>{
  const raw=execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',resolve('scripts/smoke-native-window.ps1'),'-AppPid',String(app.pid),'-Action',action,'-CommandId',String(id)],{windowsHide:true,encoding:'utf8'}).trim();
  return raw ? JSON.parse(raw) : null;
};
const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
let browser, connection;
const results={appPid:app.pid,executable:exe};
try {
  for(let i=0;i<150;i++) {
    try { const response=await fetch(`http://127.0.0.1:${port}/json/version`);if(response.ok)break; }catch{}
    if(app.exitCode!==null)throw Error('App exited: '+app.exitCode);
    await delay(100);
  }
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page=browser.contexts()[0].pages()[0];
  await page.waitForFunction(()=>window.__TAURI__?.core?.invoke);
  connection=await page.evaluate(()=>window.__TAURI__.core.invoke('get_server_connection'));
  assert.equal(connection.error,null,JSON.stringify(connection));
  assert.equal((await fetch(connection.url+'/api/graph')).status,401);
  const log=readFileSync(join(profile,'server.log'),'utf8');
  assert.ok(log.includes(dirname(exe)), 'server must run from extracted installation, not source checkout');
  assert.ok(log.includes('Git\\cmd\\git.exe'),'Git discovery must work without Git on PATH');
  results.bundledService=true; results.gitWithoutPath=true;
  const api=(path,options={})=>fetch(connection.url+path,{...options,headers:{'X-Gitty-Token':connection.token,...options.headers}});
  const changed=await (await api('/api/repo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:root})})).json();
  assert.equal(changed.ok,true);
  // Windows starts in split mode; this suite verifies the single-pane tray controls.
  await page.goto(new URL('/index.html', page.url()).href);
  await page.waitForFunction(()=>!document.querySelector('#graph').hidden,{},{timeout:15000});
  const state=native(); results.horizontal=state; console.log("Native geometry: "+JSON.stringify(state));
  assert.ok(state.tray,'native tray created');
  assert.equal(state.rect.Bottom,state.work.Bottom);
  assert.equal(state.rect.Right-state.rect.Left,state.work.Right-state.work.Left);
  assert.ok(Math.abs(state.rect.Bottom-state.rect.Top-315*state.dpi/96)<=1);
  await page.screenshot({path:join(outputs,'native-windows-horizontal.png')});
  const second=spawn(exe,[],{cwd:dirname(exe),windowsHide:true,stdio:'ignore',env:{...process.env,GITTY_DATA_DIR:profile}});
  await Promise.race([new Promise(r=>second.once('exit',r)),delay(7000).then(()=>{throw Error('Second instance did not exit');})]);
  assert.equal(app.exitCode,null);results.singleInstance=true;
  const menu=native('menu');results.trayMenu=menu.map(item=>item.text).filter(Boolean);
  const command=text=>{const item=menu.find(x=>x.text.replaceAll('&','')===text);assert.ok(item,text);native('command',item.id);};
  native('click');await delay(250);assert.equal(native().visible,false);
  native('click');await delay(250);assert.equal(native().visible,true);results.trayToggle=true;
  command('竖版');await page.waitForFunction(()=>document.documentElement.dataset.orient==='v');await delay(700);
  const vertical=native();results.vertical=vertical;
  assert.equal(vertical.rect.Bottom,vertical.work.Bottom); assert.equal(vertical.rect.Top,vertical.work.Top);
  assert.ok(Math.abs(vertical.rect.Right-vertical.rect.Left-(vertical.work.Right-vertical.work.Left)/2)<=1);
  command('包豪斯风格');await page.waitForFunction(()=>document.documentElement.dataset.style==='bauhaus');await delay(200);
  assert.equal(await page.locator('#resize-e').isVisible(),true);
  await page.screenshot({path:join(outputs,'native-windows-vertical-bauhaus.png')});
  assert.equal(JSON.parse(readFileSync(join(profile,'windows-dock.json'),'utf8')).vertical,true);
  command('重置窗口位置');await page.waitForFunction(()=>document.documentElement.dataset.orient==='h');await delay(400);
  assert.equal(JSON.parse(readFileSync(join(profile,'windows-dock.json'),'utf8')).vertical,false);
  command('隐藏已删除分支');await delay(200);
  assert.equal(await page.evaluate(()=>window.__TAURI__.core.invoke('get_fold')),false);
  if (process.env.GITTY_SMOKE_FETCH_REPO) {
    const repo = resolve(process.env.GITTY_SMOKE_FETCH_REPO);
    const git = (...args) => execFileSync('C:/Program Files/Git/cmd/git.exe', ['-C', repo, ...args], { windowsHide: true, encoding: 'utf8' }).trim();
    const configPath = resolve(repo, git('rev-parse', '--git-path', 'config'));
    const before = { config: readFileSync(configPath), branch: git('symbolic-ref', '--short', 'HEAD'), status: git('status', '--porcelain=v1') };
    assert.equal((await (await api('/api/repo', { method: 'POST', body: JSON.stringify({ path: repo }) })).json()).ok, true);
    // Click the installed WebView UI, not a source-only mock/API implementation.
    const response = page.waitForResponse(r => r.url().endsWith('/api/fetch'), { timeout: 190000 });
    await page.evaluate(() => window.__gittyFetch());
    const result = await (await response).json();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.remotes.find(r => r.remote === 'origin').fallback, process.env.GITTY_SMOKE_EXPECT_FALLBACK === '1');
    await page.waitForFunction(() => document.querySelector('#status').dataset.remote !== 'checking');
    if (process.env.GITTY_SMOKE_EXPECT_FALLBACK === '1') assert.match(await page.locator('#notice').textContent(), /SSH 失败.*HTTPS/);
    assert.deepEqual(readFileSync(configPath), before.config);
    assert.equal(git('symbolic-ref', '--short', 'HEAD'), before.branch);
    assert.equal(git('status', '--porcelain=v1'), before.status);
    results.liveFetch = { ...result, configUnchanged: true, branchUnchanged: true, worktreeUnchanged: true };
  }
  command('退出 Gitty');
  for(let i=0;i<50 && app.exitCode===null;i++)await delay(100);
  assert.notEqual(app.exitCode,null,'tray Quit must terminate app');
  for(let i=0;i<40 && alive(connection.pid);i++)await delay(100);
  assert.equal(alive(connection.pid),false,'normal Quit must clean up bundled Node');
  results.normalQuitCleanup=true;
  writeFileSync(join(outputs,'native-smoke-results.json'),JSON.stringify(results,null,2));
  console.log('Native installed-image smoke PASSED: bundled service, PATH-less Git, work-area/DPI docking, single instance, tray toggles/menu, orientation, theme resize handles, fold persistence, reset and normal exit cleanup.');
}finally{
  await browser?.close().catch(()=>{});
  if(app.exitCode===null){app.kill();await delay(3500);}
}

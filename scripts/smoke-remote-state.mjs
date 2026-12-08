// Real installed-WebView verification. Explicit repo required; performs AUTO fetch.
// GITTY_SMOKE_USER_PROFILE=1 enables AUTO in the user's existing profile.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '../.tools/browser/node_modules/playwright/index.mjs';
import { findGit } from '../server-runtime.mjs';
const input=process.argv.find(x=>x.startsWith('--repo='))?.slice(7);
if(!input)throw Error('Explicit --repo=PATH required: this test fetches from configured remotes.');
const repo=resolve(input),branch=process.argv.find(x=>x.startsWith('--branch='))?.slice(9)||'测试/合并阅卷';
execFileSync('powershell.exe',['-NoProfile','-Command','if (Get-Process gitty -ErrorAction SilentlyContinue) { exit 1 }'],{windowsHide:true,stdio:'ignore'});
const git=(...args)=>execFileSync(findGit(),['-C',repo,...args],{windowsHide:true,encoding:'utf8'}).trim();
const config=resolve(repo,git('rev-parse','--git-path','config'));
const before={config:readFileSync(config),branch:git('symbolic-ref','--short','HEAD'),status:git('status','--porcelain=v1')};
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const profile=process.env.GITTY_SMOKE_USER_PROFILE==='1'?null:mkdtempSync(resolve('artifacts/native-remote-state-'));
const out=resolve('artifacts/windows-1.2.3');mkdirSync(out,{recursive:true});
const started=Date.now();
const app=spawn(process.env.GITTY_SMOKE_EXE||join(process.env.LOCALAPPDATA,'Gitty/gitty.exe'),[],{windowsHide:true,stdio:'ignore',env:{...process.env,...(profile?{GITTY_DATA_DIR:profile}:{}),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`}});
let browser;
try{
 for(let i=0;i<150;i++){try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok)break;}catch{}await delay(100);}
 browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
 const page=browser.contexts()[0].pages()[0],errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.waitForFunction(()=>window.__TAURI__?.core?.invoke);
 const connection=await page.evaluate(()=>window.__TAURI__.core.invoke('get_server_connection'));
 assert.equal(connection.error,null);
 const api=(path,options={})=>fetch(connection.url+path,{...options,headers:{'X-Gitty-Token':connection.token,...options.headers}});
 let graph=await(await api('/api/graph')).json();
 if(graph.repo!==repo)assert.equal((await(await api('/api/repo',{method:'POST',body:JSON.stringify({path:repo})})).json()).ok,true);
 await page.waitForFunction(()=>document.querySelector('#canvas .node'));
 if(!await page.locator('#auto').evaluate(el=>el.classList.contains('on')))await page.locator('#auto').click();
 for(let i=0;i<380;i++){
   graph=await(await api('/api/graph')).json();
   if(graph.remoteSync?.checkedAt>=started&&graph.remoteSync.ok)break;
   if(graph.remoteSync?.checkedAt>=started&&!graph.remoteSync.ok)throw Error(graph.remoteSync.error);
   await delay(500);
 }
 assert.equal(graph.remoteSync?.ok,true,'AUTO must complete a real fetch');
 const local=graph.refs.find(r=>r.kind==='local'&&r.name===branch);assert.ok(local);
 const remote=graph.refs.find(r=>r.name===local.upstream);assert.ok(remote);
 const [ahead,behind]=git('rev-list','--left-right','--count',`${local.hash}...${remote.hash}`).split(/\s+/).map(Number);
 assert.equal(local.ahead,ahead);assert.equal(local.behind,behind);
 const published=graph.commits.find(c=>c.hash===local.hash);assert.equal(published.remote,true,'test branch must be published');
 await page.waitForFunction(hash=>!!document.querySelector(`#rings .remote-ring[data-hash="${hash}"]`),local.hash);
 await page.waitForFunction(()=>document.querySelector('#remote-status').dataset.state==='ok');
 await page.locator('#mode-toggle [data-mode="local"]').click();
 const label=page.locator(`#chips .chip-local[data-hash="${local.hash}"]`);
 assert.match(await label.textContent(),new RegExp(behind?'↓'+behind:'已同步'));
 await page.screenshot({path:join(out,'installed-published-local.png')});
 await page.locator('#mode-toggle [data-mode="remote"]').click();
 const remoteLabel=page.locator(`#chips .chip-remote[data-hash="${remote.hash}"]`);
 assert.ok((await remoteLabel.textContent()).includes(local.upstream));
 await page.screenshot({path:join(out,'installed-published-remote.png')});
 await page.locator('#mode-toggle [data-mode="local"]').click();
 assert.equal(await page.evaluate(()=>localStorage.getItem('gitty-auto-fetch')),'1');
 assert.deepEqual(readFileSync(config),before.config);assert.equal(git('symbolic-ref','--short','HEAD'),before.branch);assert.equal(git('status','--porcelain=v1'),before.status);
 assert.deepEqual(errors,[]);
 const result={branch,local:local.hash,remote:remote.hash,ahead,behind,localRing:true,remoteLabelAtActualTip:true,autoEnabled:true,remoteSync:graph.remoteSync,configUnchanged:true,worktreeUnchanged:true,currentBranchUnchanged:true};
 writeFileSync(join(out,'native-remote-state-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await browser?.close().catch(()=>{});if(app.exitCode===null){app.kill();await delay(3500);}}

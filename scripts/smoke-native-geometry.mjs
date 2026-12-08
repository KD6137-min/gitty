// Installed WebView2 regression; no source interception. Close Gitty before running.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from '../.tools/browser/node_modules/playwright/index.mjs';
import {findGit} from '../server-runtime.mjs';
const repo=process.argv.find(a=>a.startsWith('--repo='))?.slice(7);if(!repo)throw Error('--repo required');
const git=(...a)=>execFileSync(findGit(),['-C',repo,...a],{windowsHide:true,encoding:'utf8'}).trim();
const config=resolve(repo,git('rev-parse','--git-path','config'));
const before={config:readFileSync(config),status:git('status','--porcelain=v1'),head:git('symbolic-ref','HEAD')};
execFileSync('powershell.exe',['-NoProfile','-Command','if (Get-Process gitty -ErrorAction SilentlyContinue) { exit 1 }'],{windowsHide:true,stdio:'ignore'});
const out=resolve('artifacts/windows-1.2.5');mkdirSync(out,{recursive:true});
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const app=spawn(join(process.env.LOCALAPPDATA,'Gitty/gitty.exe'),[],{windowsHide:true,stdio:'ignore',env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port}`}});
let browser;
try{
 for(let i=0;i<150;i++){try{if((await fetch(`http://127.0.0.1:${port}/json/version`)).ok)break;}catch{}await delay(100);}
 browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
 const page=browser.contexts()[0].pages()[0],errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.waitForFunction(()=>window.__TAURI__?.core?.invoke);
 const conn=await page.evaluate(()=>window.__TAURI__.core.invoke('get_server_connection'));assert.equal(conn.error,null);
 const graph=await(await fetch(conn.url+'/api/graph',{headers:{'X-Gitty-Token':conn.token}})).json();
 assert.equal(resolve(graph.repo),resolve(repo));
 const local=graph.refs.find(r=>r.kind==='local'&&r.name==='dev'),remote=graph.refs.find(r=>r.name===local.upstream);
 assert.notEqual(local.hash,remote.hash);assert.equal(local.hash,git('rev-parse','dev'));assert.equal(remote.hash,git('rev-parse','origin/dev'));
 await page.waitForFunction(()=>document.querySelector('#chips text.chip[data-hash]'));
 const checks=[];
 for(const mode of ['local','remote']){
  await page.locator(`#mode-toggle [data-mode="${mode}"]`).click();await delay(650);
  const result=await page.evaluate(()=>{
   const errors=[],points=new Map([...document.querySelectorAll('#frontDots [data-hash],#rings [data-hash]')].map(el=>[el.dataset.hash,{x:+el.getAttribute('cx'),y:+el.getAttribute('cy')}]));
   for(const id of ['frontEdges','frontRemote']){
    const keys=new Set();
    for(const el of document.querySelectorAll(`#${id} [data-parent]`)){
     const key=el.dataset.parent+'>'+el.dataset.child;if(keys.has(key))errors.push('duplicate '+key);keys.add(key);
     const a=points.get(el.dataset.parent),b=points.get(el.dataset.child),p=el.getPointAtLength(0),q=el.getPointAtLength(el.getTotalLength());
     if(!a||!b||Math.hypot(p.x-a.x,p.y-a.y)>.15||Math.hypot(q.x-b.x,q.y-b.y)>.15)errors.push('endpoint '+key);
    }
   }
   const labels=[...document.querySelectorAll('#chips text.chip[data-hash]')].filter(e=>e.getBoundingClientRect().width);
   for(const label of labels){
    const hash=label.dataset.hash;if(!hash)continue;
    const clone=label.cloneNode(true);clone.querySelectorAll('title').forEach(e=>e.remove());
    if(!label.querySelector('title')?.textContent.includes(hash))errors.push('missing tooltip hash '+hash);
    if(clone.querySelector('.ref-hash'))errors.push('visible hash '+hash);
   }
   if(document.querySelector('#chips .ref-anchor,#chips .ref-leader,#chips .ref-tip,#chips .ref-hash'))errors.push('unwanted label decoration');
   return {errors,edgeCount:document.querySelectorAll('#frontRemote [data-parent]').length,labels:labels.map(e=>({hash:e.dataset.hash,text:(()=>{const c=e.cloneNode(true);c.querySelectorAll('title').forEach(t=>t.remove());return c.textContent;})()}))};
  });
  assert.deepEqual(result.errors,[]);const ref=mode==='local'?local:remote;
  assert.ok(result.labels.some(l=>l.hash===ref.hash&&l.text.includes(ref.name)&&!l.text.includes(ref.hash.slice(0,7))));
  await page.screenshot({path:join(out,`installed-${mode}.png`)});checks.push({mode,...result});
 }
 const parent=git('rev-parse','583f4c1'),child=git('rev-parse','c68716a');
 assert.ok(git('show','-s','--format=%P',child).split(' ').includes(parent));
 assert.equal(await page.locator(`#frontRemote [data-parent="${parent}"][data-child="${child}"]`).count(),1);
 await page.locator('#mode-toggle [data-mode="local"]').click();
 assert.deepEqual(errors,[]);assert.deepEqual(readFileSync(config),before.config);assert.equal(git('status','--porcelain=v1'),before.status);assert.equal(git('symbolic-ref','HEAD'),before.head);
 writeFileSync(join(out,'native-geometry-results.json'),JSON.stringify({local:local.hash,remote:remote.hash,merge:{parent,child},checks,worktreeUnchanged:true,configUnchanged:true},null,2));
 console.log('Installed native geometry passed: dev tips distinct; 583f -> c687 merge retained exactly once; every edge ends at actual nodes; clean labels without hashes/leaders; repository untouched.');
}finally{await browser?.close().catch(()=>{});if(app.exitCode===null){app.kill();await delay(3500);}}
